import { randomLfoValue } from "./random-lfo";
import { controlMapping, modulatedValue, octaveLink } from "./control-mapping";

/** Runs exclusively on the audio rendering thread. Phase is in cycles at the next sample. */
class SoundLfo extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.state = options.processorOptions;
    this.shifts = this.state.shifts ?? [];
    this.phase = 0;
    this.origin = this.state.origin;
    this.held = false;
    this.clock = this.state.clock;
    this.faded = 0;
    this.retriggers = [];
    this.port.onmessage = ({data}) => {
      if (typeof data.retrigger === "number") { this.retriggers.push(data.retrigger); this.retriggers.sort((a, b) => a - b); return; }
      if (typeof data.cancelRetrigger === "number") { this.retriggers = this.retriggers.filter(at => at !== data.cancelRetrigger); return; }
      if (data.clock) this.clock = data.clock;
      if (typeof data.held === "boolean") this.held = data.held;
      else this.state = data;
    };
  }
  /** Output 0 is the outlet; output k > 0 is the same oscillator `shifts[k - 1]` turns ahead (an Assign route's phase,
   * #444). A random wave gives its current value on every output: a shift draws no extra value. */
  process(_inputs, outputs) {
    if (this.origin !== undefined) {
      this.phase = (currentFrame - this.origin) * this.state.rate / sampleRate;
      this.faded = currentFrame - this.origin;
      this.origin = undefined;
    }
    const shifts = this.shifts;
    const length = outputs[0][0].length;
    const { wave, rate, phase, amp, invert, offset } = this.state;
    const fadeFrames = (this.state.fade ?? 0) * sampleRate;
    for (let i = 0; i < length; i++) {
      // A retrigger (#440) lands on its exact frame: phase back to the authored one, fade from zero
      while (this.retriggers.length && this.retriggers[0] <= currentFrame + i) {
        this.retriggers.shift();
        if (this.held) continue;
        this.phase = 0;
        this.faded = 0;
        this.clock = { ...this.clock, anchor: currentFrame + i, cycles: 0 };
      }
      let random = 0;
      if (wave === "random") {
        const {seed, cycles, held, anchor} = this.clock;
        random = randomLfoValue(seed, cycles + phase + (held ? 0 : (currentFrame + i - anchor) * rate / sampleRate));
      }
      const fade = fadeFrames > 0 ? Math.min(1, this.faded / fadeFrames) : 1;
      for (let o = 0; o < outputs.length; o++) {
        const t = this.phase + phase + (o ? shifts[o - 1] : 0);
        const u = t - Math.floor(t);
        const value = wave === "random" ? random : wave === "square" ? (u < .5 ? 1 : -1) :
          wave === "saw" ? 2 * u - 1 : Math.sin(2 * Math.PI * u);
        outputs[o][0][i] = Math.max(-1, Math.min(1, value * amp * fade * (invert ? -1 : 1) + offset));
      }
      if (!this.held) { this.phase += rate / sampleRate; this.faded++; }
    }
    return true;
  }
}

class SoundInlet extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const { routes, target, base } = options.processorOptions;
    this.maps = routes.map(({link, source, bipolar}) => controlMapping(link, source, target, bipolar));
    this.octaves = routes.map(({link}) => octaveLink(link, target));
    this.target = target;
    this.base = base;
    this.port.onmessage = ({data}) => { this.base = data; };
  }
  process(inputs, [output]) {
    const samples = output[0];
    for (let i = 0; i < samples.length; i++) {
      let sum = 0, octaves = 0;
      for (let j = 0; j < this.maps.length; j++) {
        const value = this.maps[j](inputs[j][0]?.[i] ?? 0);
        if (this.octaves[j]) octaves += value; else sum += value;
      }
      samples[i] = modulatedValue(this.target, this.base, sum, octaves);
    }
    return true;
  }
}
registerProcessor("osct-sound-lfo", SoundLfo);
registerProcessor("osct-sound-inlet", SoundInlet);
