import type { PluginApi, SoundFactory } from "osct-plugin-api";

function shape(drive: number) {
  if (drive === 0) return null;
  const curve = new Float32Array(4097);
  const strength = drive * 4;
  const peak = Math.tanh(strength);
  for (let i = 0; i < curve.length; i++) {
    const x = 2 * i / (curve.length - 1) - 1;
    curve[i] = Math.tanh(strength * x) / peak;
  }
  return curve;
}

const filter: SoundFactory = ({ context, live, settings }) => {
  const input = context.createGain();
  const output = context.createGain();
  const dry = context.createGain();
  const wet = context.createGain();
  const saturation = context.createWaveShaper();
  const biquad = context.createBiquadFilter();
  input.connect(dry).connect(output);
  input.connect(saturation).connect(biquad).connect(wet).connect(output);

  const cutoff = () => Math.max(20, Math.min(20000, context.sampleRate * .49, live.values.cutoff));
  const mode = () => settings.mode === "bandpass" || settings.mode === "highpass" ? settings.mode : "lowpass";
  let hz = cutoff();
  let resonance = live.values.res;
  const driveValue = () => typeof settings.drive === "number" ? settings.drive : 0;
  let drive = driveValue();
  let bypass = settings.bypass === true;
  biquad.type = mode();
  biquad.frequency.value = hz;
  biquad.Q.value = resonance;
  saturation.curve = shape(drive);
  dry.gain.value = bypass ? 1 : 0;
  wet.gain.value = bypass ? 0 : 1;
  return {
    input, output,
    tick() {
      const now = context.currentTime;
      if (biquad.type !== mode()) biquad.type = mode();
      const nextHz = cutoff();
      if (nextHz !== hz) biquad.frequency.setTargetAtTime(hz = nextHz, now, .005);
      if (live.values.res !== resonance) biquad.Q.setTargetAtTime(resonance = live.values.res, now, .005);
      if (driveValue() !== drive) saturation.curve = shape(drive = driveValue());
      if ((settings.bypass === true) !== bypass) {
        bypass = settings.bypass === true;
        dry.gain.setTargetAtTime(bypass ? 1 : 0, now, .005);
        wet.gain.setTargetAtTime(bypass ? 0 : 1, now, .005);
      }
    },
    dispose() {
      for (const node of [input, dry, saturation, biquad, wet, output]) node.disconnect();
    },
  };
};

export function register(api: PluginApi) {
  api.registerSoundModule("filter", {
    label: "Filter", description: "Stereo filter with pre-filter drive",
    fields: {
      mode: { kind: "choice", label: "Mode", options: ["lowpass", "highpass", "bandpass"] },
      drive: { kind: "number", label: "Drive", min: 0, max: 1, default: 0 },
      bypass: { kind: "toggle", label: "Bypass" },
    },
    interface: {
      in: { signal: "audio" }, out: { signal: "audio", direction: "out" },
      cutoff: { signal: "control", min: 20, max: 20000, default: 1000, unit: "Hz" },
      res: { signal: "control", min: .1, max: 20, default: 1 },
    },
  }, filter);
}
