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

const lfo: SoundFactory = ({ context, settings, live }) => {
  let phase = 0;
  let elapsed = 0;
  let anchor = context.currentTime;
  let frequency = typeof settings.rate === "number" ? settings.rate : live.values.freq;
  let held = false;
  let random = Math.random() * 2 - 1;
  let cycle = Math.floor(live.values.phase);
  const pending = new Set<number>();
  function advance() {
    const now = context.currentTime;
    for (const at of [...pending].sort((x, y) => x - y)) if (at <= now) {
      pending.delete(at);
      if (held) continue;
      anchor = at;
      phase = elapsed = 0;
      cycle = Math.floor(live.values.phase);
      random = Math.random() * 2 - 1;
    }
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
    // The same deterministic oscillator as the built-in: the host may render it at audio rate (#440)
    oscillatorOutlet: "out" as const,
    tick: advance,
    fire(item) {
      if (item !== "retrigger" || held) return;
      anchor = context.currentTime;
      phase = elapsed = 0;
      cycle = Math.floor(live.values.phase);
      random = Math.random() * 2 - 1;
      advance();
    },
    // A prepared retrigger resets on its frame (#440); until the clock reaches it the phase runs on.
    prepareEvent(item, frame) {
      const at = frame / context.sampleRate;
      if (item !== "retrigger" || held || at < context.currentTime) return;
      pending.add(at);
      return { cancel(effectiveFrame) { if (effectiveFrame / context.sampleRate <= at) pending.delete(at); } };
    },
    hold() { advance(); held = true; },
    resume() { anchor = context.currentTime; held = false; },
    dispose() { pending.clear(); },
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
      fade: { signal: "control", min: 0, max: 60, default: 0, unit: "s" },
      retrigger: { signal: "event" },
      out: { signal: "control", direction: "out", min: -1, max: 1 },
    },
  }, lfo);
}
