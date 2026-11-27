import type { Factory } from "./runtime";
import { clamp, smooth } from "./parameters";
import { sampler } from "./sampler";

export function lfoWave(shape: unknown, phase: number, random: number): number {
  const cycle = ((phase % 1) + 1) % 1;
  switch (shape) {
    case "square": return cycle < .5 ? 1 : -1;
    case "saw": return cycle * 2 - 1;
    case "random": return random;
    default: return Math.sin(cycle * Math.PI * 2);
  }
}

const lfo: Factory = ({ context, settings, live }) => {
  let phase = 0;
  let elapsed = 0;
  let anchor = context.currentTime;
  let frequency = typeof settings.rate === "number" ? settings.rate : live.values.freq;
  let held = false;
  let random = Math.random() * 2 - 1;
  let cycle = Math.floor(live.values.phase);
  function advance() {
    const now = context.currentTime;
    if (!held) {
      const seconds = Math.max(0, now - anchor);
      phase += seconds * frequency;
      elapsed += seconds;
    }
    anchor = now;
    frequency = live.values.rate;
    const position = phase + live.values.phase;
    if (Math.floor(position) !== cycle) {
      cycle = Math.floor(position);
      random = Math.random() * 2 - 1;
    }
    const fade = live.values.fade > 0 ? Math.min(1, elapsed / live.values.fade) : 1;
    const excursion = lfoWave(settings.wave, position, random) * live.values.amp * fade;
    live.values.out = Math.max(-1, Math.min(1, live.values.offset + (settings.invert ? -excursion : excursion)));
  }
  return {
    tick: advance,
    fire(item) {
      if (item !== "retrigger" || held) return;
      anchor = context.currentTime;
      phase = elapsed = 0;
      cycle = Math.floor(live.values.phase);
      random = Math.random() * 2 - 1;
      advance();
    },
    hold() { advance(); held = true; },
    resume() { anchor = context.currentTime; held = false; },
    dispose() {},
  };
};

const gain: Factory = ({ context, live }) => {
  const node = context.createGain();
  node.gain.value = live.values.gain;
  return {
    input: node, output: node,
    tick: () => smooth(node.gain, live.values.gain, context),
    dispose: () => node.disconnect(),
  };
};

const vca: Factory = ({ context, live }) => {
  const input = context.createGain();
  const output = context.createGain();
  input.gain.value = live.values.gain;
  input.connect(output);
  let cv: WaveShaperNode | undefined;
  let scale: GainNode | undefined;
  return {
    input, output,
    audioInput(item, connect) {
      if (item === "in") return input;
      if (item !== "cv") return;
      if (connect && !cv) {
        cv = context.createWaveShaper();
        cv.curve = new Float32Array([0, 0, 1]);
        scale = context.createGain();
        scale.gain.value = live.values.amount;
        output.gain.value = 1 - live.values.amount;
        cv.connect(scale);
        scale.connect(output.gain);
      }
      return cv;
    },
    tick() {
      smooth(input.gain, live.values.gain, context);
      if (scale) {
        smooth(scale.gain, live.values.amount, context);
        smooth(output.gain, 1 - live.values.amount, context);
      }
    },
    dispose() { input.disconnect(); output.disconnect(); cv?.disconnect(); scale?.disconnect(); },
  };
};

const follower: Factory = ({ context, live }) => {
  const analyser = context.createAnalyser();
  analyser.fftSize = 1024;
  const buffer = new Float32Array(analyser.fftSize);
  return {
    input: analyser,
    tick(dt) {
      analyser.getFloatTimeDomainData(buffer);
      const rms = Math.sqrt(buffer.reduce((sum, sample) => sum + sample * sample, 0) / buffer.length);
      const level = clamp(rms * 4, 0, 1);
      const time = level > live.values.out ? live.values.attack : live.values.release;
      live.values.out += (level - live.values.out) * (1 - Math.exp(-dt / time));
    },
    dispose: () => analyser.disconnect(),
  };
};

const mediaSources = new WeakMap<HTMLVideoElement, { source: MediaElementAudioSourceNode; fallback: GainNode }>();
const video: Factory = ({ context, video }) => {
  const output = context.createGain();
  let element: HTMLVideoElement | undefined;
  const detach = () => {
    const binding = element && mediaSources.get(element);
    if (!binding) return;
    binding.source.disconnect(output);
    binding.fallback.gain.value = 1;
  };
  return {
    output,
    tick() {
      if (context.state !== "running") return;
      const next = video?.();
      if (element === next) return;
      detach();
      element = undefined;
      if (!next) return;
      let binding = mediaSources.get(next);
      if (!binding) {
        const source = context.createMediaElementSource(next);
        const fallback = context.createGain();
        source.connect(fallback);
        fallback.connect(context.destination);
        binding = { source, fallback };
        mediaSources.set(next, binding);
      }
      binding.fallback.gain.value = 0;
      binding.source.connect(output);
      element = next;
    },
    dispose() { detach(); output.disconnect(); },
  };
};

export const masters = new WeakMap<AudioContext, { gain: GainNode; limiter: DynamicsCompressorNode; users: number }>();
const master: Factory = ({ context }) => {
  let bus = masters.get(context);
  if (!bus) {
    const gain = context.createGain();
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -1;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    gain.connect(limiter);
    limiter.connect(context.destination);
    bus = { gain, limiter, users: 0 };
    masters.set(context, bus);
  }
  const shared = bus;
  shared.users++;
  return {
    input: shared.gain,

    dispose() {
      if (--shared.users) return;
      shared.gain.disconnect();
      shared.limiter.disconnect();
      masters.delete(context);
    },
  };
};

const macro: Factory = ({ live }) => ({ tick() { live.values.out = live.values.value; }, dispose() {} });
const stick: Factory = ({ live }) => ({
  tick() { live.values.outX = live.values.x; live.values.outY = live.values.y; },
  dispose() {},
});

export const builtins = { macro, stick, lfo, sampler, video, follower, vca, bus: gain, master };
