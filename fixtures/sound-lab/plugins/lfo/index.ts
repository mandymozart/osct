import type { PluginApi, SoundFactory } from "osct-plugin-api";

function lfoWave(shape: unknown, phase: number, random: number): number {
  const cycle = ((phase % 1) + 1) % 1;
  switch (shape) {
    case "square": return cycle < .5 ? 1 : -1;
    case "saw": return cycle * 2 - 1;
    case "random": return random;
    default: return Math.sin(cycle * Math.PI * 2);
  }
}

const lfo: SoundFactory = ({ settings, live }) => {
  let phase = 0;
  let random = Math.random() * 2 - 1;
  let cycle = 0;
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
      const polarity = settings.invert === true ? -1 : 1;
      values.out = Math.max(-1, Math.min(1, lfoWave(settings.wave, current, random) * values.amp * polarity + values.offset));
    },
    dispose() {},
  };
};

export function register(api: PluginApi) {
  api.registerSoundModule("libraryLfo", {
    label: "LFO",
    fields: { wave: { kind: "choice", label: "Wave", options: ["sine", "square", "saw", "random"] }, invert: { kind: "toggle", label: "Invert" } },
    description: "Low-frequency oscillator",
    interface: {
      freq: { signal: "control", min: .05, max: 4, default: .6, unit: "Hz" },
      amp: { signal: "control", min: 0, max: 1, default: .6 },
      phase: { signal: "control", min: 0, max: 1, default: 0 },
      offset: { signal: "control", min: -1, max: 1, default: 0 },
      rate: { signal: "control", min: .05, max: 4, default: .6, unit: "Hz", defaultFrom: "freq" },
      out: { signal: "control", direction: "out", min: -1, max: 1 },
    },
  }, lfo);
}
