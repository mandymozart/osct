import { createClawSpatialAudio, type ClawOutputMode } from "@engine/audio/claw-spatial-audio";
import type { SpatialAudioPose, SpatialAudioPoses, SpatialAudioRendererFactory } from "@engine/audio/spatial-audio";

export const referenceDistance = 0.25;
export const referenceWidth = 0.20;
export const referenceListener: SpatialAudioPose = {
  positionMetres: [0, 0, referenceDistance], orientation: [0, 0, 0, 1],
};

export async function matchDry(url: string, sampleRate: number, orientation: SpatialAudioPose["orientation"]) {
  const response = await fetch(url);
  if (!response.ok) throw new Error("Could not load " + url);
  const decoder = new OfflineAudioContext(2, 1, sampleRate);
  const buffer = await decoder.decodeAudioData(await response.arrayBuffer());
  const frames = Math.ceil(sampleRate * (buffer.duration + 0.15));

  async function rms(mode?: ClawOutputMode) {
    const offline = new OfflineAudioContext(2, frames, sampleRate);
    const voice = offline.createBufferSource();
    voice.buffer = buffer;
    const gain = offline.createGain();
    voice.connect(gain);
    gain.gain.setValueAtTime(0, 0);
    gain.gain.setTargetAtTime(0.7, 0, 0.01 / 3);
    let spatial;
    if (mode) {
      spatial = createClawSpatialAudio({ mode, widthMetres: referenceWidth }).createRenderer(
        offline as unknown as AudioContext, { output: gain, channelCount: buffer.numberOfChannels },
      );
      spatial.updatePoses({ source: { positionMetres: [0, 0, 0], orientation }, listener: referenceListener });
      spatial.output.connect(offline.destination);
    } else {
      gain.connect(offline.createStereoPanner()).connect(offline.destination);
    }
    voice.start();
    const samples = await offline.startRendering();
    spatial?.dispose();
    let energy = 0;
    for (let channel = 0; channel < 2; channel++) {
      for (const value of samples.getChannelData(channel)) energy += value * value;
    }
    return Math.sqrt(energy / (2 * frames));
  }
  const [dry, speakers, headphones] = await Promise.all([rms(), rms("speakers"), rms("headphones")]);
  if (!dry || !speakers || !headphones) throw new Error("The reference cue has no audible signal.");
  return { speakers: speakers / dry, headphones: headphones / dry };
}

export function createComparison() {
  const spatial = createClawSpatialAudio({ widthMetres: referenceWidth });
  let route = "spatial";
  let mode: ClawOutputMode = "speakers";
  let muffle = 0;
  let trim = { speakers: 1, headphones: 1 };
  let update: (() => void) | undefined;
  const createRenderer = (...[context, tap, dryOutput]: Parameters<SpatialAudioRendererFactory>) => {
    if (!dryOutput) throw new Error("The comparison requires the sampler's authored output.");
    const renderer = spatial.createRenderer(context, tap);
    const dry = context.createGain();
    const clear = context.createGain();
    const muffled = context.createGain();
    const lowpass = context.createBiquadFilter();
    const returnNode = context.createGain();
    const output = context.createGain();
    lowpass.type = "lowpass";
    lowpass.Q.value = -3;
    dryOutput.connect(dry).connect(returnNode);
    renderer.output.connect(clear).connect(returnNode);
    renderer.output.connect(lowpass).connect(muffled).connect(returnNode);
    returnNode.connect(output);
    output.gain.value = 0;
    const apply = () => {
      const now = context.currentTime;
      dry.gain.setValueAtTime(route === "dry" ? trim[mode] : 0, now);
      clear.gain.setValueAtTime(route === "spatial" && muffle === 0 ? 1 : 0, now);
      muffled.gain.setValueAtTime(route === "spatial" && muffle > 0 ? 1 : 0, now);
      lowpass.frequency.setTargetAtTime(18000 * (500 / 18000) ** muffle, now, 0.02);
    };
    update = apply;
    apply();
    return {
      output,
      context,
      channelCount: tap.channelCount,
      spatialOutput: renderer.output,
      updatePoses(poses: SpatialAudioPoses | null) {
        renderer.updatePoses(poses);
        output.gain.value = poses ? 1 : 0;
      },
      dispose() {
        if (update === apply) update = undefined;
        renderer.dispose();
        dryOutput.disconnect(dry);
        for (const node of [dry, clear, muffled, lowpass, returnNode, output]) node.disconnect();
      },
    } satisfies ReturnType<SpatialAudioRendererFactory> & { context: AudioContext; channelCount: number; spatialOutput: AudioNode };
  };
  return {
    createRenderer,
    setWidth: spatial.setWidthMetres,
    setDistance: spatial.setDistance,
    setMuffle(value: number) { muffle = value; update?.(); },
    setRoute(value: string) { route = value; update?.(); },
    setMode(value: ClawOutputMode) { mode = value; spatial.setMode(value); update?.(); },
    setTrim(value: typeof trim) { trim = value; update?.(); },
  };
}
