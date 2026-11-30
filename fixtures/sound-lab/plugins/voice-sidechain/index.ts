import type { PluginApi, SoundFactory } from "osct-plugin-api";

const detector: SoundFactory = ({ context, live }) => {
  const analyser = context.createAnalyser();
  analyser.fftSize = 2048;
  const samples = new Float32Array(analyser.fftSize);
  return {
    input: analyser,
    tick(dt) {
      analyser.getFloatTimeDomainData(samples);
      let power = 0;
      for (const sample of samples) power += sample * sample;
      const { threshold, attack, release, out } = live.values;
      const active = power / samples.length >= 10 ** (threshold / 10) ? 1 : 0;
      const seconds = active > out ? attack : release;
      live.values.out += (active - out) * (1 - Math.exp(-dt / seconds));
    },
    dispose() { analyser.disconnect(); },
  };
};

export function register(api: PluginApi) {
  api.registerSoundModule("voiceSidechain", {
    label: "Voice sidechain",
    description: "Detect voice above the RMS threshold to duck the background mix.",
    interface: {
      in: { signal: "audio" },
      threshold: { signal: "control", min: -60, max: 0, default: -30, unit: "dBFS" },
      attack: { signal: "control", min: .002, max: 1, default: .02, unit: "s" },
      release: { signal: "control", min: .01, max: 2, default: .25, unit: "s" },
      out: { signal: "control", direction: "out", min: 0, max: 1 },
    },
  }, detector);
}
