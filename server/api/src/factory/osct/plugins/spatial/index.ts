import type { ISpatialAudioRenderer, PluginApi, SoundFactory, SpatialAudioTap } from "osct-plugin-api";

// The Spatial insert (#478): any audio in, placed in the room at the scene node it sits on. The engine renders it with its
// measured Claw renderer (`spatial`, plugin API 4.7) – this module only feeds it. Its own input is one point source (a
// bus through it too); a sampler wired straight into `in` hands over its channel-preserving tap instead (mono stays one
// source, stereo keeps L and R, Width apart). Off a scene node there is no host: the input passes on as it is.
const createSpatial: SoundFactory = ({ context, live, spatial }) => {
  const output = context.createGain();
  if (!spatial) {
    const input = context.createGain();
    input.connect(output);
    return { input, output, dispose() { input.disconnect(); output.disconnect(); } };
  }
  const input = context.createGain();
  input.channelCount = 1;
  input.channelCountMode = "explicit";
  input.channelInterpretation = "speakers";
  const renderers: ISpatialAudioRenderer[] = [];
  let width = live.values.width;
  spatial.setWidthMetres(width);
  const render = (tap: SpatialAudioTap) => {
    const renderer = spatial.createRenderer(tap);
    renderer.output.connect(output);
    renderer.updatePoses(spatial.readPoses());
    renderers.push(renderer);
  };
  render({ output: input, channelCount: 1 });
  return {
    input,
    output,
    connectSpatialTap: render,
    tick() {
      if (live.values.width !== width) spatial.setWidthMetres(width = live.values.width);
      const poses = spatial.readPoses();
      for (const renderer of renderers) renderer.updatePoses(poses);
    },
    dispose() {
      for (const renderer of renderers.splice(0)) {
        renderer.output.disconnect();
        renderer.dispose();
      }
      input.disconnect();
      output.disconnect();
    },
  };
};

export function register(api: PluginApi) {
  api.registerSoundModule("spatial", {
    label: "Spatial",
    description: "Places any audio in the room at the scene node it sits on, with the experience's output mode.",
    spatial: true,
    interface: {
      in: { signal: "audio" },
      width: { signal: "control", min: 0, max: 10, default: .2, unit: "m" },
      out: { signal: "audio", direction: "out" },
    },
  }, createSpatial);
}
