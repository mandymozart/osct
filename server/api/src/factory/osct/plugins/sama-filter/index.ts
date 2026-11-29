import type { PluginApi, SoundFactory } from "osct-plugin-api";

// sama motion.js at 093670e787f51124aed2fd28092d275edfaca9e4: bus and filterEnv.
// The donor's envelope jumps to cut · 2^(4·env) (clamped to 30–18000 Hz) and returns exponentially to cut over edecay.
// In cents that return is a straight line, so the envelope runs on the filter's detune while frequency tracks the
// cutoff: the same sweep, and one that can be placed on a future frame without touching the cutoff (#472).
const createFilter: SoundFactory = ({ context, live }) => {
  const filter = context.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = live.values.cut;
  let resonance = NaN;
  let cutoff = NaN;
  type Sweep = { start: number; end: number };
  let last: Sweep | undefined;
  const tune = () => {
    const now = context.currentTime;
    const { cut, res } = live.values;
    if (cutoff !== cut) {
      filter.frequency.setTargetAtTime(cut, now, .015);
      cutoff = cut;
    }
    if (resonance !== res) {
      filter.Q.setTargetAtTime(res, now, .015);
      resonance = res;
    }
  };
  /** Schedule the sweep at `start`; returns the sweep it replaces. */
  const sweep = (start: number): { previous?: Sweep; sweep?: Sweep } => {
    const { cut, env, edecay } = live.values;
    if (!env) return {};
    const peak = Math.max(30, Math.min(18000, cut * 2 ** (env * 4)));
    const end = start + Math.max(.02, edecay);
    const detune = filter.detune;
    if (start > context.currentTime && detune.cancelAndHoldAtTime) detune.cancelAndHoldAtTime(start);
    else detune.cancelScheduledValues(start);
    detune.setValueAtTime(1200 * Math.log2(peak / cut), start);
    detune.linearRampToValueAtTime(0, end);
    const previous = last;
    last = { start, end };
    return { previous, sweep: last };
  };
  tune();
  return {
    input: filter,
    output: filter,
    tick: tune,
    fire(item) {
      if (item !== "trigger") return;
      tune();
      sweep(context.currentTime);
    },
    prepareTrigger(frame: number) {
      const start = frame / context.sampleRate;
      if (start < context.currentTime) return;
      const { previous, sweep: own } = sweep(start);
      let cancelled = false;
      return {
        cancel(effectiveFrame: number) {
          if (cancelled || !own || effectiveFrame / context.sampleRate > start) return;
          cancelled = true;
          filter.detune.cancelScheduledValues(start);
          if (last === own) last = previous;
          // Let a sweep that was still running at the cancelled onset finish as it was scheduled.
          if (previous && previous.end > start) filter.detune.linearRampToValueAtTime(0, previous.end);
        },
      };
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
      // The donor modulates the cutoff on its log range: an LFO at depth d moves it by d · log2(60) / 2 octaves.
      cut: { signal: "control", min: 200, max: 12000, default: 12000, unit: "Hz", modulation: "octaves" },
      res: { signal: "control", min: .3, max: 12, default: .7 },
      env: { signal: "control", min: -1, max: 1, default: 0 },
      edecay: { signal: "control", min: .02, max: 2, default: .3, unit: "s" },
      out: { signal: "audio", direction: "out" },
    },
  }, createFilter);
}
