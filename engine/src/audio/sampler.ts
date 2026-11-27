import type { Factory } from "./runtime";
import { smooth } from "./parameters";

interface Voice {
  buffer: AudioBuffer;
  start: number;
  duration: number;
  position: number;
  releasing: boolean;
  node?: AudioBufferSourceNode;
  gain?: GainNode;
}

export const sampler: Factory = ({ context, src, sampleSource, settings, live, sample }) => {
  const output = context.createStereoPanner();
  const voices = new Set<Voice>();
  const reversedBuffers = new WeakMap<AudioBuffer, AudioBuffer>();
  let reverse = false;
  let held = false;
  let disposed = false;
  let generation = 0;
  const tails = new Map<AudioBufferSourceNode, GainNode>();
  const buffers = new Map<string, AudioBuffer>();
  const load = (file: string) => sample(file).then(buffer => {
    if (!disposed) buffers.set(file, buffer);
    return buffer;
  });
  const direct = src ?? settings.sample;
  if (!sampleSource && typeof direct === "string") void load(direct).catch(error => console.warn("[sound] sample", error));
  const stop = (voice: Voice) => {
    if (!voice.node) return;
    voice.node.onended = null;
    voice.node.stop();
    voice.node.disconnect();
    voice.gain?.disconnect();
    voice.node = undefined;
    voice.gain = undefined;
  };
  const playbackRate = () => Math.pow(2, live.values.pitch / 12);
  const play = (voice: Voice, initialRate = playbackRate()) => {
    const node = context.createBufferSource();
    const gain = context.createGain();
    voice.releasing = false;
    voice.node = node;
    voice.gain = gain;
    node.buffer = voice.buffer;
    node.playbackRate.value = initialRate;
    node.connect(gain);
    gain.connect(output);
    node.onended = () => {
      node.disconnect();
      gain.disconnect();
      voices.delete(voice);
    };
    const now = context.currentTime;
    gain.gain.setValueAtTime(0, now);
    gain.gain.setTargetAtTime(live.values.volume, now, live.values.attack / 3);
    node.start(now, voice.start + voice.position, voice.duration - voice.position);
  };
  const trigger = async () => {
    if (disposed || held || context.state !== "running") return;
    const file = sampleSource?.() ?? src ?? settings.sample;
    if (typeof file !== "string") return;
    const visit = generation;
    const backwards = reverse;
    const { start: fraction, length, release, pitch } = live.values;
    const rate = Math.pow(2, pitch / 12);
    const buffer = buffers.get(file) ?? await load(file);
    if (visit !== generation || disposed || held || context.state !== "running") return;
    let source = buffer;
    if (backwards) {
      let reversed = reversedBuffers.get(buffer);
      if (!reversed) {
        reversed = context.createBuffer(buffer.numberOfChannels, buffer.length, buffer.sampleRate);
        for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
          reversed.getChannelData(channel).set(buffer.getChannelData(channel).slice().reverse());
        }
        reversedBuffers.set(buffer, reversed);
      }
      source = reversed;
    }
    const start = Math.min(source.duration - 1 / source.sampleRate, source.duration * fraction);
    const duration = Math.min(source.duration - start, length + release * rate);
    const voice = { buffer: source, start, duration, position: 0, releasing: false };
    voices.add(voice);
    play(voice, rate);
  };
  return {
    output,
    fire(item) {
      if (item === "reverse") reverse = !reverse;
      if (item === "trigger") void trigger().catch(error => console.warn("[sound] sample", error));
    },
    tick(dt) {
      smooth(output.pan, live.values.pan, context);
      const rate = playbackRate();
      for (const voice of voices) {
        voice.position = Math.min(voice.duration, voice.position + dt * rate);
        if (voice.node) smooth(voice.node.playbackRate, rate, context);
        const remaining = (voice.duration - voice.position) / rate;
        if (!voice.releasing && remaining <= live.values.release && voice.gain) {
          voice.releasing = true;
          voice.gain.gain.setTargetAtTime(0, context.currentTime, Math.max(.002, live.values.release / 5));
        }
      }
    },
    hold() {
      held = true;
      generation++;
      for (const voice of voices) {
        const node = voice.node;
        const gain = voice.gain;
        if (!node || !gain) continue;
        voice.node = undefined;
        voice.gain = undefined;
        gain.gain.setTargetAtTime(0, context.currentTime, .012);
        tails.set(node, gain);
        node.onended = () => { node.disconnect(); gain.disconnect(); tails.delete(node); };
        node.stop(context.currentTime + .06);
      }
    },
    resume() {
      held = false;
      for (const voice of voices) {
        if (voice.position < voice.duration) play(voice);
        else voices.delete(voice);
      }
    },
    dispose() {
      disposed = true;
      voices.forEach(stop);
      voices.clear();
      for (const [node, gain] of tails) {
        node.onended = null;
        node.stop();
        node.disconnect();
        gain.disconnect();
      }
      tails.clear();
      output.disconnect();
    },
  };
};
