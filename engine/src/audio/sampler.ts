import type { SpatialAudioTap } from "./spatial-audio";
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

export const sampler: Factory = ({ context, settings, live, sample }) => {
  const output = context.createStereoPanner();
  const voiceSum = context.createGain();
  voiceSum.channelCount = 1;
  voiceSum.channelCountMode = "explicit";
  voiceSum.channelInterpretation = "discrete";
  voiceSum.connect(output);
  let tapReady: ((tap: SpatialAudioTap) => void) | undefined;
  const voices = new Set<Voice>();
  let buffer: AudioBuffer | undefined;
  let reversed: AudioBuffer | undefined;
  let reverse = false;
  let held = false;
  let disposed = false;
  let triggerPending = false;
  const tails = new Map<AudioBufferSourceNode, GainNode>();
  if (typeof settings.sample === "string") {
    void sample(settings.sample).then(decoded => {
      if (disposed) return;
      buffer = decoded;
      voiceSum.channelCount = decoded.numberOfChannels;
      const ready = tapReady;
      tapReady = undefined;
      ready?.({ output: voiceSum, channelCount: decoded.numberOfChannels });
      if (triggerPending && !held) {
        triggerPending = false;
        trigger();
      }
    }).catch(error => console.warn("[sound] sample", error));
  }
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
  const play = (voice: Voice) => {
    const node = context.createBufferSource();
    const gain = context.createGain();
    voice.releasing = false;
    voice.node = node;
    voice.gain = gain;
    node.buffer = voice.buffer;
    node.playbackRate.value = playbackRate();
    node.connect(gain);
    gain.connect(voiceSum);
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
  const trigger = () => {
    if (held || context.state !== "running") return;
    if (!buffer) {
      triggerPending = true;
      return;
    }
    if (reverse && !reversed) {
      reversed = context.createBuffer(buffer.numberOfChannels, buffer.length, buffer.sampleRate);
      for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
        reversed.getChannelData(channel).set(buffer.getChannelData(channel).slice().reverse());
      }
    }
    const source = reverse ? reversed! : buffer;
    const start = Math.min(source.duration - 1 / source.sampleRate, source.duration * live.values.start);
    const duration = Math.min(source.duration - start, live.values.length + live.values.release * playbackRate());
    const voice = { buffer: source, start, duration, position: 0, releasing: false };
    voices.add(voice);
    play(voice);
  };
  return {
    output,
    onSpatialTap(ready) {
      if (disposed) return;
      if (buffer) ready({ output: voiceSum, channelCount: buffer.numberOfChannels });
      else tapReady = ready;
    },
    fire(item) {
      if (item === "reverse") reverse = !reverse;
      if (item === "trigger") trigger();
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
      triggerPending = false;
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
      tapReady = undefined;
      voices.forEach(stop);
      voices.clear();
      for (const [node, gain] of tails) {
        node.onended = null;
        node.stop();
        node.disconnect();
        gain.disconnect();
      }
      tails.clear();
      voiceSum.disconnect();
      output.disconnect();
    },
  };
};
