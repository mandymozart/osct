import type { PluginApi, SoundFactory } from "osct-plugin-api";

// sama motion.js at 093670e787f51124aed2fd28092d275edfaca9e4: shaper and the preset bus.
const curves = new Map<number, Float32Array<ArrayBuffer>>();

function driveCurve(drive: number) {
  if (drive <= .001) return null;
  const key = Math.round(drive * 50);
  const cached = curves.get(key);
  if (cached) return cached;
  const curve = new Float32Array(1024);
  const k = 1 + key / 50 * 40;
  const peak = Math.tanh(k);
  for (let i = 0; i < curve.length; i++) {
    const x = i / (curve.length - 1) * 2 - 1;
    curve[i] = Math.tanh(k * x) / peak;
  }
  curves.set(key, curve);
  return curve;
}

const createDrive: SoundFactory = ({ context, live }) => {
  const shaper = context.createWaveShaper();
  shaper.oversample = "2x";
  let drive = live.values.drive;
  shaper.curve = driveCurve(drive);
  return {
    input: shaper,
    output: shaper,
    tick() {
      const next = live.values.drive;
      if ((next <= .001) === (drive <= .001) && Math.abs(next - drive) <= .02) return;
      drive = next;
      shaper.curve = driveCurve(drive);
    },
    dispose() { shaper.disconnect(); },
  };
};

export function register(api: PluginApi) {
  api.registerSoundModule("samaDrive", {
    label: "sama Drive",
    description: "Soft saturation from sama, with a clean zero setting and 2× oversampling.",
    interface: {
      in: { signal: "audio" },
      drive: { signal: "control", min: 0, max: 1, default: 0 },
      out: { signal: "audio", direction: "out" },
    },
  }, createDrive);
}
