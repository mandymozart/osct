import type { Factory } from "./runtime";
import { clamp, smooth } from "./parameters";
import { playbackBinding } from "./playback-binding";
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

const lfo: Factory = ({ settings, live }) => {
  let phase = 0;
  let random = Math.random() * 2 - 1;
  let cycle = 0;
  return {
    tick(dt) {
      const values = live.values;
      phase += values.rate * dt;
      const current = phase + values.phase;
      if (Math.floor(current) !== cycle) {
        cycle = Math.floor(current);
        random = Math.random() * 2 - 1;
      }
      const polarity = settings.invert === true ? -1 : 1;
      values.out = clamp(lfoWave(settings.wave, current, random) * values.amp * polarity + values.offset, -1, 1);
    },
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

const follower: Factory = ({ context, live, settings, selectedVideo }) => {
  const binding = playbackBinding(() => selectedVideo?.());
  const analyser = context.createAnalyser();
  analyser.fftSize = 1024;
  const buffer = new Float32Array(analyser.fftSize);
  return {
    input: analyser,
    tick(dt) {
      let level: number;
      if (settings.mode === "play-state") {
        level = Number(binding.read());
      } else {
        binding.clear();
        analyser.getFloatTimeDomainData(buffer);
        const rms = Math.sqrt(buffer.reduce((sum, sample) => sum + sample * sample, 0) / buffer.length);
        level = clamp(rms * 4, 0, 1);
      }
      const time = level > live.values.out ? live.values.attack : live.values.release;
      live.values.out += (level - live.values.out) * (1 - Math.exp(-dt / time));
    },
    hold() {
      binding.clear();
      if (settings.mode === "play-state") live.values.out = 0;
    },
    dispose() { binding.dispose(); analyser.disconnect(); },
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

export const builtins = { macro, stick, lfo, sampler, video, follower, vca: gain, bus: gain, master };
