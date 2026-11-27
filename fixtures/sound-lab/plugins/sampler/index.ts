import type { PluginApi, SoundFactory } from "osct-plugin-api";

const slewTime = .02;
const smooth = (param: AudioParam, value: number, context: AudioContext) => param.setTargetAtTime(value, context.currentTime, slewTime);

interface Voice {
  buffer: AudioBuffer;
  start: number;
  duration: number;
  position: number;
  readAt: number;
  rate: number;
  targetRate: number;
  releasing: boolean;
  reversed: boolean;
  node?: AudioBufferSourceNode;
  gain?: GainNode;
}

const sampler: SoundFactory = ({ context, src, sampleSource, settings, live, sample }) => {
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
  // Integrate the same exponential ramp scheduled on playbackRate, in source-buffer seconds.
  const positionAt = (voice: Voice, now: number) => {
    if (!voice.node) return voice.position;
    const elapsed = now - voice.readAt;
    const ramp = (voice.rate - voice.targetRate) * slewTime * -Math.expm1(-elapsed / slewTime);
    return Math.min(voice.duration, voice.position + voice.targetRate * elapsed + ramp);
  };
  const advance = (voice: Voice) => {
    const now = context.currentTime;
    voice.position = positionAt(voice, now);
    voice.rate = voice.targetRate + (voice.rate - voice.targetRate) * Math.exp(-(now - voice.readAt) / slewTime);
    voice.readAt = now;
  };
  const play = (voice: Voice) => {
    const node = context.createBufferSource();
    const gain = context.createGain();
    voice.releasing = false;
    voice.node = node;
    voice.gain = gain;
    node.buffer = voice.buffer;
    voice.rate = voice.targetRate = playbackRate();
    voice.readAt = context.currentTime;
    node.playbackRate.value = voice.rate;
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
    const request = generation;
    const backwards = reverse;
    const startFraction = live.values.start;
    const length = live.values.length + live.values.release * playbackRate();
    const buffer = buffers.get(file) ?? await load(file);
    if (disposed || held || request !== generation || context.state !== "running") return;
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
    const start = Math.min(source.duration - 1 / source.sampleRate, source.duration * startFraction);
    const duration = Math.min(source.duration - start, length);
    const voice = { buffer: source, reversed: backwards, start, duration, position: 0, readAt: context.currentTime, rate: playbackRate(), targetRate: playbackRate(), releasing: false };
    voices.add(voice);
    play(voice);
  };
  return {
    output,
    read(name) {
      if (name === "reversed") return reverse ? 1 : 0;
      if (name !== "playhead") return;
      // Set iteration follows trigger order. An older, longer voice may remain after the newest finishes.
      let newest: Voice | undefined;
      for (const voice of voices) newest = voice;
      if (!newest) return;
      const fraction = (newest.start + positionAt(newest, context.currentTime)) / newest.buffer.duration;
      return newest.reversed ? 1 - fraction : fraction;
    },
    fire(item) {
      if (item === "reverse") reverse = !reverse;
      if (item === "trigger") void trigger().catch(error => console.warn("[sound] sample", error));
    },
    tick() {
      smooth(output.pan, live.values.pan, context);
      const rate = playbackRate();
      for (const voice of voices) {
        if (!voice.node) continue;
        advance(voice);
        if (voice.targetRate !== rate) {
          voice.targetRate = rate;
          smooth(voice.node.playbackRate, rate, context);
        }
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
        advance(voice);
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

export function register(api: PluginApi) {
  api.registerSoundModule("librarySampler", {
    label: "Sampler",
    src: "audio",
    displays: {
      waveform: {
        kind: "sampleWaveform", source: "src", start: "start", length: "length",
        attack: "attack", release: "release", pitch: "pitch", playhead: "playhead", reverse: "reversed",
      },
    },
    description: "Plays a sample on each trigger",
    interface: {
      pitch: { signal: "control", min: -24, max: 24, default: 0, unit: "st" },
      start: { signal: "control", min: 0, max: 1, default: 0 },
      length: { signal: "control", min: .05, max: 60, default: 1.8, unit: "s" },
      pan: { signal: "control", min: -1, max: 1, default: 0 },
      volume: { signal: "control", min: 0, max: 1, default: .7 },
      attack: { signal: "control", min: .002, max: 1, default: .01, unit: "s" },
      release: { signal: "control", min: .01, max: 2, default: .15, unit: "s" },
      trigger: { signal: "event" },
      reverse: { signal: "event" },
      out: { signal: "audio", direction: "out" },
    },
  }, sampler);
}
