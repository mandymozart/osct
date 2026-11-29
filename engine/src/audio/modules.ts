import type { Factory } from "./runtime";
import { clamp, smooth } from "./parameters";
import { playbackBinding } from "./playback-binding";
import { sampler } from "./sampler";
import { createBusChannel } from "./bus-channel";
import { acquireMasterOutput, type MasterLimiterFactory } from "./master-output";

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
  const at = (turns: number) => {
    const values = live.values;
    const polarity = settings.invert === true ? -1 : 1;
    return clamp(lfoWave(settings.wave, phase + values.phase + turns, random) * values.amp * polarity + values.offset, -1, 1);
  };
  return {
    oscillatorOutlet: "out" as const,
    tick(dt) {
      const values = live.values;
      phase += values.rate * dt;
      const current = phase + values.phase;
      if (Math.floor(current) !== cycle) {
        cycle = Math.floor(current);
        random = Math.random() * 2 - 1;
      }
      values.out = at(0);
    },
    shifted: turns => settings.wave === "random" ? live.values.out : at(turns),
    dispose() {},
  };
};

const gain: Factory = ({ context, live }) => {
  const node = context.createGain();
  node.gain.value = live.values.gain;
  let driven = false;
  return {
    input: node, output: node,
    modulationParam(item) {
      if (item !== "gain") return;
      driven = true;
      return node.gain;
    },
    tick: () => { if (!driven) smooth(node.gain, live.values.gain, context); },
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

const master = ({ context, id, settings, live }: Parameters<Factory>[0],
  output?: { scene: boolean; experience: boolean; limiter?: MasterLimiterFactory }) =>
  acquireMasterOutput(context, id === "master" && !output?.scene ? { settings, live, experience: !!output?.experience } : undefined,
    output?.limiter);

const macro: Factory = ({ live }) => ({ tick() { live.values.out = live.values.value; }, dispose() {} });
const stick: Factory = ({ live }) => ({
  tick() { live.values.outX = live.values.x; live.values.outY = live.values.y; },
  dispose() {},
});

const bus = ({ context, settings, live }: Parameters<Factory>[0]) => createBusChannel(context, settings, live);

export const builtins = { macro, stick, lfo, sampler, video, follower, vca: gain, bus, master };
