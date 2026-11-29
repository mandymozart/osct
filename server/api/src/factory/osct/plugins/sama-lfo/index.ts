// Composed from fixtures/sound-lab/plugins. See editor/tools/factory/compose-sama-voices.mjs.
import type { PluginApi, SoundFactory } from "osct-plugin-api";

function wave(shape: number, phase: number): number {
  const cycle = Math.floor(phase);
  const fraction = phase - cycle;
  const sine = Math.sin(phase * Math.PI * 2);
  if (shape === 1) return 1 - 4 * Math.abs(fraction - .5);
  if (shape === 2) return Math.tanh(sine * 8) / Math.tanh(8);
  if (shape === 3) {
    const random = (index: number) => {
      const hash = Math.sin((index + 1) * 12.9898) * 43758.5453;
      return (hash - Math.floor(hash)) * 2 - 1;
    };
    const progress = Math.min(1, fraction / .2);
    const blend = progress * progress * (3 - 2 * progress);
    return random(cycle - 1) + (random(cycle) - random(cycle - 1)) * blend;
  }
  return sine;
}

const lfo: SoundFactory = ({ context, live }) => {
  let start = 0;
  const values = live.values;
  // Prepared resets (#472) take effect when the audio clock reaches their frame; until then the phase runs on.
  const pending = new Set<number>();
  const value = (now: number, from: number) => {
    const retrig = values.retrig > .5;
    const time = now - (retrig ? from : 0);
    const fade = retrig && values.fade > 0 ? Math.min(1, time / values.fade) : 1;
    return wave(values.shape, time * values.rate + values.phase) * fade * values.amount;
  };
  function sample() {
    const now = context.currentTime;
    for (const at of pending) if (at <= now) {
      pending.delete(at);
      if (at > start) start = at;
    }
    values.out = value(now, start);
  }
  return {
    fire(item) {
      if (item !== "trigger" || values.retrig <= .5) return;
      start = context.currentTime;
      sample();
    },
    // The donor resets the phase only with retrigger on; then the outlet reads its phase-zero value at the onset.
    prepareTrigger(frame: number) {
      const at = frame / context.sampleRate;
      if (values.retrig <= .5 || at < context.currentTime) return;
      pending.add(at);
      return {
        projected: { out: value(at, at) },
        cancel(effectiveFrame: number) { if (effectiveFrame / context.sampleRate <= at) pending.delete(at); },
      };
    },
    tick: sample,
    dispose() { pending.clear(); },
  };
};

export function register(api: PluginApi) {
  api.registerSoundModule("samaLfo", {
    label: "Sama LFO",
    description: "Sine, triangle, softened square or gliding random modulation with optional retrigger",
    interface: {
      trigger: { signal: "event" },
      shape: { signal: "control", min: 0, max: 3, default: 0, integer: true },
      rate: { signal: "control", min: .05, max: 20, default: 1, unit: "Hz" },
      fade: { signal: "control", min: 0, max: 5, default: 0, unit: "s" },
      amount: { signal: "control", min: 0, max: 1, default: 1 },
      retrig: { signal: "control", min: 0, max: 1, default: 1, integer: true },
      phase: { signal: "control", min: 0, max: 1, default: 0 },
      out: { signal: "control", direction: "out", min: -1, max: 1 },
    },
  }, lfo);
}
