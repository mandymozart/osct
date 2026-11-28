import type { PluginApi, SoundFactory } from "osct-plugin-api";

// sama motion.js at 093670e787f51124aed2fd28092d275edfaca9e4: bus and filterEnv.
const createFilter: SoundFactory = ({ context, live }) => {
  const filter = context.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = live.values.cut;
  let resonance = NaN;
  let cutoff = NaN;
  let envelopeUntil = -Infinity;
  const tune = () => {
    const now = context.currentTime;
    const { cut, res } = live.values;
    if (now > envelopeUntil && cutoff !== cut) {
      filter.frequency.setTargetAtTime(cut, now, .015);
      cutoff = cut;
    }
    if (resonance !== res) {
      filter.Q.setTargetAtTime(res, now, .015);
      resonance = res;
    }
  };
  tune();
  return {
    input: filter,
    output: filter,
    tick: tune,
    fire(item) {
      if (item !== "trigger") return;
      tune();
      const { cut, env, edecay } = live.values;
      if (!env) return;
      const now = context.currentTime;
      const peak = Math.max(30, Math.min(18000, cut * 2 ** (env * 4)));
      envelopeUntil = now + Math.max(.02, edecay);
      filter.frequency.cancelScheduledValues(now);
      filter.frequency.setValueAtTime(peak, now);
      filter.frequency.exponentialRampToValueAtTime(cut, envelopeUntil);
      cutoff = cut;
    },
    dispose() { filter.disconnect(); },
  };
};

export function register(api: PluginApi) {
  api.registerSoundModule("samaFilter", {
    label: "sama Filter",
    description: "Resonant low-pass with a trigger envelope that sweeps the cutoff by up to four octaves.",
    interface: {
      in: { signal: "audio" },
      trigger: { signal: "event" },
      cut: { signal: "control", min: 200, max: 12000, default: 12000, unit: "Hz" },
      res: { signal: "control", min: .3, max: 12, default: .7 },
      env: { signal: "control", min: -1, max: 1, default: 0 },
      edecay: { signal: "control", min: .02, max: 2, default: .3, unit: "s" },
      out: { signal: "audio", direction: "out" },
    },
  }, createFilter);
}
