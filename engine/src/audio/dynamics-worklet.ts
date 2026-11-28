export const detectorSource = `
/** Render-thread gain detectors. Call once per audio frame, then apply the same gain to L and R. */
const coefficient = (rate, seconds) => -Math.expm1(-1 / (rate * seconds));

class CompressorDetector {
  reduction = 0;
  attack;
  release;

  constructor(rate, attackSeconds = .01, releaseSeconds = .1) {
    this.attack = coefficient(rate, attackSeconds);
    this.release = coefficient(rate, releaseSeconds);
  }

  gain(programmePeak, keyPeak, thresholdDb = -18, ratio = 4) {
    const peak = keyPeak ?? programmePeak;
    const excess = Math.max(0, 20 * Math.log10(peak) - thresholdDb);
    const target = excess * (1 - 1 / ratio);
    this.reduction += (target - this.reduction) * (target > this.reduction ? this.attack : this.release);
    return 10 ** (-this.reduction / 20);
  }
}

class GateDetector {
  open = false;
  level = 0;
  attack;
  release;

  constructor(rate, attackSeconds = .005, releaseSeconds = .05) {
    this.attack = coefficient(rate, attackSeconds);
    this.release = coefficient(rate, releaseSeconds);
  }

  gain(peak, thresholdDb = -36) {
    const db = 20 * Math.log10(peak);
    if (db >= thresholdDb) this.open = true;
    else if (db < thresholdDb - 3) this.open = false;
    this.level += (Number(this.open) - this.level) * (this.open ? this.attack : this.release);
    return this.level;
  }
}

class LimiterDetector {
  level = 1;
  release;
  peaks;
  frames;
  first = 0;
  count = 0;
  frame = 0;

  /** A trailing 10 ms maximum, zero lookahead. A monotone queue bounds storage per placement. */
  constructor(rate) {
    this.release = coefficient(rate, .05);
    this.peaks = new Float64Array(Math.max(1, Math.ceil(rate * .01)));
    this.frames = new Float64Array(this.peaks.length);
  }

  gain(peak, ceilingDb = -1) {
    const n = this.peaks.length;
    if (this.count && this.frames[this.first] <= this.frame - n) {
      this.first = (this.first + 1) % n;
      this.count--;
    }
    while (this.count && this.peaks[(this.first + this.count - 1) % n] <= peak) this.count--;
    const next = (this.first + this.count) % n;
    this.peaks[next] = peak;
    this.frames[next] = this.frame++;
    this.count++;
    const target = Math.min(1, 10 ** (ceilingDb / 20) / this.peaks[this.first]);
    this.level = target <= this.level ? target : this.level + (target - this.level) * this.release;
    return this.level;
  }
}
`;

export const processorSource = detectorSource + `
class DynamicsInsert extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.type = options.processorOptions.type;
    this.state = options.processorOptions.state;
    this.detector = this.type === "compressor" ? new CompressorDetector(sampleRate) :
      this.type === "gate" ? new GateDetector(sampleRate) : new LimiterDetector(sampleRate);
    this.configure(this.state);
    this.port.onmessage = event => {
      if (event.data === null) this.retired = true;
      else this.configure(event.data);
    };
  }
  configure(state) {
    this.state = state;
    if (state.attack !== undefined) this.detector.attack = coefficient(sampleRate, state.attack / 1000);
    this.detector.release = coefficient(sampleRate, state.release / 1000);
  }
  process(inputs, outputs) {
    if (this.retired) return false;
    const [programme, key] = inputs;
    const [left, right] = outputs[0];
    const state = this.state;
    for (let i = 0; i < left.length; i++) {
      const l = programme[0]?.[i] ?? 0, r = programme[1]?.[i] ?? l;
      const peak = Math.max(Math.abs(l), Math.abs(r));
      let gain;
      if (this.type === "compressor") {
        const keyPeak = state.keyed ? Math.max(Math.abs(key[0]?.[i] ?? 0), Math.abs(key[1]?.[i] ?? 0)) : undefined;
        gain = this.detector.gain(peak, keyPeak, state.threshold, state.ratio);
      } else if (this.type === "gate") gain = this.detector.gain(peak, state.threshold);
      else gain = this.detector.gain(peak, state.ceiling);
      left[i] = state.bypass ? l : l * gain;
      right[i] = state.bypass ? r : r * gain;
    }
    return true;
  }
}
registerProcessor("PROCESSOR_NAME", DynamicsInsert);
`;
