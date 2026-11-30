import type { PluginApi, SoundFactory } from "osct-plugin-api";

const eq: SoundFactory = ({ context, live, settings }) => {
  const filter = context.createBiquadFilter();
  filter.type = "peaking";
  const frequency = () => Math.min(live.values.frequency, context.sampleRate / 2);
  // A peaking filter at 0 dB has unity transfer on both channels.
  const gain = () => settings.bypass === true ? 0 : live.values.gain;
  let hz = filter.frequency.value = frequency();
  let q = filter.Q.value = live.values.q;
  let db = filter.gain.value = gain();

  return {
    input: filter,
    output: filter,
    tick() {
      const now = context.currentTime;
      if (frequency() !== hz) filter.frequency.setTargetAtTime(hz = frequency(), now, .005);
      if (live.values.q !== q) filter.Q.setTargetAtTime(q = live.values.q, now, .005);
      if (gain() !== db) filter.gain.setTargetAtTime(db = gain(), now, .005);
    },
    dispose() { filter.disconnect(); },
  };
};

export function register(api: PluginApi) {
  api.registerSoundModule("eq", {
    label: "EQ", description: "Stereo peaking equalizer",
    fields: { bypass: { kind: "toggle", label: "Bypass" } },
    interface: {
      in: { signal: "audio" }, out: { signal: "audio", direction: "out" },
      frequency: { signal: "control", min: 20, max: 20000, default: 1000, unit: "Hz" },
      q: { signal: "control", min: .1, max: 20, default: 1 },
      gain: { signal: "control", min: -24, max: 24, default: 0, unit: "dB" },
    },
  }, eq);
}
