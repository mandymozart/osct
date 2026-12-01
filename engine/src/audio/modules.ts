import type { Factory } from "./runtime";
import { clamp, smooth } from "./parameters";
import { playbackBinding } from "./playback-binding";
import { sampler } from "./sampler";
import { createBusChannel } from "./bus-channel";
import { acquireMasterOutput, type MasterLimiterFactory } from "./master-output";
import { oscillator } from "./oscillator";
import { envelope } from "./envelope";
import { haptic } from "./haptic";

export function lfoWave(shape: unknown, phase: number, random: number): number {
  const cycle = ((phase % 1) + 1) % 1;
  switch (shape) {
    case "square": return cycle < .5 ? 1 : -1;
    case "saw": return cycle * 2 - 1;
    case "random": return random;
    default: return Math.sin(cycle * Math.PI * 2);
  }
}

/**
 * The built-in LFO on the audio clock (#440): phase and fade advance with AudioContext time, stop while held and keep
 * their progress across hold/resume. `retrigger` resets the phase to the authored one and restarts the fade at the
 * admitted time; a prepared retrigger lands on its frame. `fade` (s, 0 = none) ramps the excursion, not the offset.
 * The host renders the same oscillator at audio rate (`modulation.ts`) when a route can take it.
 */
const lfo: Factory = ({ context, settings, live }) => {
  let phase = 0;
  let elapsed = 0;
  let anchor = context.currentTime;
  let frequency = typeof settings.rate === "number" ? settings.rate : live.values.freq ?? live.values.rate;
  let held = false;
  let random = Math.random() * 2 - 1;
  let cycle = Math.floor(live.values.phase);
  const pending = new Set<number>();
  const excursion = (position: number, fadeElapsed: number) => {
    const fade = live.values.fade > 0 ? Math.min(1, fadeElapsed / live.values.fade) : 1;
    const value = lfoWave(settings.wave, position, random) * live.values.amp * fade;
    return clamp(live.values.offset + (settings.invert === true ? -value : value), -1, 1);
  };
  function reset(time: number) {
    anchor = time;
    phase = elapsed = 0;
    cycle = Math.floor(live.values.phase);
    random = Math.random() * 2 - 1;
  }
  function advance() {
    const now = context.currentTime;
    for (const at of [...pending].sort((a, b) => a - b)) if (at <= now) {
      pending.delete(at);
      if (!held) { step(at); reset(at); }
    }
    step(now);
    const position = phase + live.values.phase;
    if (Math.floor(position) !== cycle) {
      cycle = Math.floor(position);
      random = Math.random() * 2 - 1;
    }
    live.values.out = excursion(position, elapsed);
  }
  function step(now: number) {
    if (!held) {
      const seconds = Math.max(0, now - anchor);
      phase += seconds * frequency;
      elapsed += seconds;
    }
    anchor = Math.max(anchor, now);
    frequency = live.values.rate;
  }
  return {
    oscillatorOutlet: "out" as const,
    tick: advance,
    shifted: turns => settings.wave === "random" ? live.values.out : excursion(phase + live.values.phase + turns, elapsed),
    fire(item) {
      if (item !== "retrigger" || held) return;
      step(context.currentTime);
      reset(context.currentTime);
      advance();
    },
    prepareEvent(item, frame) {
      const at = frame / context.sampleRate;
      if (item !== "retrigger" || held || at < context.currentTime) return;
      pending.add(at);
      return {
        projected: { out: clamp(live.values.offset + (live.values.fade > 0 ? 0 : (settings.invert === true ? -1 : 1) *
          lfoWave(settings.wave, live.values.phase, random) * live.values.amp), -1, 1) },
        cancel(effectiveFrame: number) { if (effectiveFrame / context.sampleRate <= at) pending.delete(at); },
      };
    },
    hold() { advance(); held = true; },
    resume() { anchor = context.currentTime; held = false; },
    dispose() { pending.clear(); },
  };
};

/**
 * The VCA (#440): programme `in` through the linear base `gain` g, then a control stage that exists only once a cable
 * reaches `cv`. With amount a and the connected control c clamped to 0 … 1 the multiplier is g × ((1 − a) + a × c) =
 * g × (1 + a × (c − 1)); without a cv cable it is g (connected zero gives g × (1 − a)). The cv never mixes into the
 * programme. `gain` and `amount` take audio-rate routes.
 */
const vca: Factory = ({ context, live }) => {
  const input = context.createGain();
  const output = context.createGain();
  input.gain.value = live.values.gain;
  input.connect(output);
  const inputs: Record<string, AudioNode> = { in: input };
  const driven = new Set<string>();
  let clip: WaveShaperNode | undefined;
  let bias: ConstantSourceNode | undefined;
  let scale: GainNode | undefined;
  return {
    input, output, inputs,
    connectInput(item) {
      if (item === "in") return input;
      if (item !== "cv") return;
      if (!clip) {
        clip = context.createWaveShaper();
        clip.curve = new Float32Array([0, 0, 1]);
        bias = context.createConstantSource();
        bias.offset.value = -1;
        bias.start();
        scale = context.createGain();
        scale.gain.value = live.values.amount;
        output.gain.value = 1;
        clip.connect(scale);
        bias.connect(scale);
        scale.connect(output.gain);
        inputs.cv = clip;
      }
      return clip;
    },
    modulationParam(item) {
      if (item === "gain") { driven.add(item); return input.gain; }
      if (item === "amount" && scale) { driven.add(item); return scale.gain; }
    },
    tick() {
      if (!driven.has("gain")) smooth(input.gain, live.values.gain, context);
      if (scale && !driven.has("amount")) smooth(scale.gain, live.values.amount, context);
    },
    dispose() { input.disconnect(); output.disconnect(); clip?.disconnect(); bias?.stop(); bias?.disconnect(); scale?.disconnect(); },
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

export const builtins = { macro, stick, lfo, sampler, osc: oscillator, env: envelope, video, follower, vca, bus, master, haptic };
