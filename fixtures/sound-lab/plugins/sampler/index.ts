import type { PluginApi, SoundFactory } from "osct-plugin-api";

const smooth = (param: AudioParam, value: number, context: AudioContext) => param.setTargetAtTime(value, context.currentTime, .02);

interface Voice {
  buffer: AudioBuffer;
  start: number;
  duration: number;
  position: number;
  releasing: boolean;
  node?: AudioBufferSourceNode;
  gain?: GainNode;
}

const sampler: SoundFactory = ({ context, settings, live, sample }) => {
  const output = context.createStereoPanner();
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
    fields: { sample: { kind: "audio", label: "Sample" } },
    description: "Plays a sample on each trigger",
    interface: {
      pitch: { signal: "control", min: -24, max: 24, default: 0, unit: "st" },
      start: { signal: "control", min: 0, max: 1, default: 0 },
      length: { signal: "control", min: .05, max: 4, default: 1.8, unit: "s" },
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
