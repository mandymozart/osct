import { randomLfoValue } from "./random-lfo";
import { controlMapping, modulatedValue, octaveLink } from "./control-mapping";

/** Runs exclusively on the audio rendering thread. Phase is in cycles at the next sample. */
class SoundLfo extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.state = options.processorOptions;
    this.phase = 0;
    this.origin = this.state.origin;
    this.held = false;
    this.clock = this.state.clock;
    this.port.onmessage = ({data}) => {
      if (data.clock) this.clock = data.clock;
      if (typeof data.held === "boolean") this.held = data.held;
      else this.state = data;
    };
  }
  process(_inputs, [output]) {
    if (this.origin !== undefined) {
      this.phase = (currentFrame - this.origin) * this.state.rate / sampleRate;
      this.origin = undefined;
    }
    const samples = output[0];
    const { wave, rate, phase, amp, invert, offset } = this.state;
    for (let i = 0; i < samples.length; i++) {
      const t = this.phase + phase;
      const u = t - Math.floor(t);
      let random = 0;
      if (wave === "random") {
        const {seed, cycles, held, anchor} = this.clock;
        random = randomLfoValue(seed, cycles + phase + (held ? 0 : (currentFrame + i - anchor) * rate / sampleRate));
      }
      const value = wave === "random" ? random : wave === "square" ? (u < .5 ? 1 : -1) :
        wave === "saw" ? 2 * u - 1 : Math.sin(2 * Math.PI * u);
      samples[i] = Math.max(-1, Math.min(1, value * amp * (invert ? -1 : 1) + offset));
      if (!this.held) this.phase += rate / sampleRate;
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
