/** Render-thread gain detectors. Call once per audio frame, then apply the same gain to L and R. */
const coefficient = (rate: number, seconds: number) => -Math.expm1(-1 / (rate * seconds));

export class CompressorDetector {
  private reduction = 0;
  private readonly attack: number;
  private readonly release: number;

  constructor(rate: number, attackSeconds = .01, releaseSeconds = .1) {
    this.attack = coefficient(rate, attackSeconds);
    this.release = coefficient(rate, releaseSeconds);
  }

  gain(programmePeak: number, keyPeak: number | undefined, thresholdDb = -18, ratio = 4) {
    const peak = keyPeak ?? programmePeak;
    const excess = Math.max(0, 20 * Math.log10(peak) - thresholdDb);
    const target = excess * (1 - 1 / ratio);
    this.reduction += (target - this.reduction) * (target > this.reduction ? this.attack : this.release);
    return 10 ** (-this.reduction / 20);
  }
}

export class GateDetector {
  private open = false;
  private level = 0;
  private readonly attack: number;
  private readonly release: number;

  constructor(rate: number, attackSeconds = .005, releaseSeconds = .05) {
    this.attack = coefficient(rate, attackSeconds);
    this.release = coefficient(rate, releaseSeconds);
  }

  gain(peak: number, thresholdDb = -36) {
    const db = 20 * Math.log10(peak);
    if (db >= thresholdDb) this.open = true;
    else if (db < thresholdDb - 3) this.open = false;
    this.level += (Number(this.open) - this.level) * (this.open ? this.attack : this.release);
    return this.level;
  }
}

export class LimiterDetector {
  private level = 1;
  private readonly release: number;
  private readonly peaks: Float64Array;
  private readonly frames: Float64Array;
  private first = 0;
  private count = 0;
  private frame = 0;

  /** A trailing 10 ms maximum, zero lookahead. A monotone queue bounds storage per placement. */
  constructor(rate: number) {
    this.release = coefficient(rate, .05);
    this.peaks = new Float64Array(Math.max(1, Math.ceil(rate * .01)));
    this.frames = new Float64Array(this.peaks.length);
  }

  gain(peak: number, ceilingDb = -1) {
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
