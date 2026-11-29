import type { PluginApi, SoundFactory, SpatialAudioTap } from "osct-plugin-api";

const slewTime = .02;
const smooth = (param: AudioParam, value: number, context: AudioContext) => param.setTargetAtTime(value, context.currentTime, slewTime);

interface Voice {
  onset: number;
  buffer: AudioBuffer;
  start: number;
  duration: number;
  position: number;
  readAt: number;
  rate: number;
  targetRate: number;
  cancelled: boolean;
  releasing: boolean;
  releaseAt?: number;
  fadeEnd?: number;
  releaseGain?: GainNode;
  endGain?: GainNode;
  node?: AudioBufferSourceNode;
  gain?: GainNode;
}

const sampler: SoundFactory = ({ context, src, sampleSource, settings, live, sample }) => {
  const output = context.createStereoPanner();
  const voiceSum = context.createGain();
  voiceSum.channelCount = 1;
  voiceSum.channelCountMode = "explicit";
  voiceSum.channelInterpretation = "discrete";
  voiceSum.connect(output);
  let tapReady: ((tap: SpatialAudioTap) => void) | undefined;
  let drivenPan = false;
  const voices = new Set<Voice>();
  let buffer: AudioBuffer | undefined;
  let reversed: AudioBuffer | undefined;
  let reverse = false;
  let held = false;
  let disposed = false;
  let triggerPending = false;
  const tails = new Map<AudioBufferSourceNode, GainNode>();
  // The quality level is chosen when the sampler is built (#437); per-trigger reselection is the #438 convergence
  const file = sampleSource?.() ?? src ?? settings.sample;
  if (typeof file === "string") {
    void sample(file).then(decoded => {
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
    voice.releaseGain?.disconnect();
    voice.endGain?.disconnect();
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
  // Queue the release on the render clock. Integrate the same rate slew as the source.
  // A scene tick may revise a future release, but cannot reopen a tail already playing.
  const planRelease = (voice: Voice, time: number) => {
    if (!voice.releaseGain || !voice.node || !voice.endGain) return;
    if (voice.releaseAt !== undefined && time >= voice.releaseAt) voice.releasing = true;
    const span = Math.max(0, voice.duration - voice.position);
    let low = 0;
    let high = span / Math.min(voice.rate, voice.targetRate);
    for (let i = 0; i < 32; i++) {
      const t = (low + high) / 2;
      const position = voice.targetRate * t + (voice.rate - voice.targetRate) * slewTime * -Math.expm1(-t / slewTime);
      if (position < span) low = t;
      else high = t;
    }
    const sourceEnd = time + high;
    const end = voice.releasing ? Math.min(sourceEnd, voice.fadeEnd!) : sourceEnd;
    const endParam = voice.endGain.gain;
    if (voice.fadeEnd === undefined || Math.abs(end-voice.fadeEnd) > 1/context.sampleRate) {
      if (voice.fadeEnd !== undefined) endParam.cancelAndHoldAtTime(time);
      const taper = Math.max(time, end - .003);
      endParam.setValueAtTime(endParam.value, taper);
      endParam.linearRampToValueAtTime(0, end);
      voice.node.stop(end);
      voice.fadeEnd = end;
    }
    if (voice.releasing) return;
    const next = Math.max(time, end - live.values.release);
    if (voice.releaseAt !== undefined) voice.releaseGain.gain.cancelScheduledValues(voice.releaseAt);
    voice.releaseAt = next;
    voice.releaseGain.gain.setTargetAtTime(0, next, Math.max(.002, live.values.release / 5));
  };
  const play = (voice: Voice, now = context.currentTime) => {
    voice.onset = now;
    const node = context.createBufferSource();
    const gain = context.createGain();
    voice.releasing = false;
    voice.releaseAt = undefined;
    voice.fadeEnd = undefined;
    voice.node = node;
    voice.gain = gain;
    node.buffer = voice.buffer;
    voice.rate = voice.targetRate = playbackRate();
    voice.readAt = now;
    node.playbackRate.value = voice.rate;
    node.connect(gain);
    const endGain = context.createGain();
    voice.endGain = endGain;
    // Attack and release can begin on the same frame for a short source.
    const releaseGain = context.createGain();
    voice.releaseGain = releaseGain;
    gain.connect(releaseGain);
    releaseGain.connect(endGain);
    endGain.connect(voiceSum);
    node.onended = () => {
      node.disconnect();
      gain.disconnect();
      releaseGain.disconnect();
      endGain.disconnect();
      voice.node = undefined;
      voices.delete(voice);
    };
    gain.gain.setValueAtTime(0, now);
    gain.gain.setTargetAtTime(live.values.volume, now, live.values.attack / 3);
    node.start(now, voice.start + voice.position, voice.duration - voice.position);
    planRelease(voice, now);
  };
  const trigger = (frame?: number) => {
    if (held || context.state !== "running") return;
    if (!buffer) {
      if (frame === undefined) triggerPending = true;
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
    const voice: Voice = { cancelled: false, onset: context.currentTime, buffer: source, start, duration, position: 0, readAt: context.currentTime, rate: playbackRate(), targetRate: playbackRate(), releasing: false };
    voices.add(voice);
    play(voice, frame === undefined ? context.currentTime : frame / context.sampleRate);
    return { get active() { return !!voice.node; }, cancel(effectiveFrame: number) {
      if (!voice.node || !voice.gain) return;
      voice.cancelled = true;
      const when = Math.max(context.currentTime, effectiveFrame / context.sampleRate);
      if (when <= voice.onset) {
        voice.node.stop(when);
      } else {
        // Fade the output stage independently: cancelling automation on the attack
        // parameter can erase the attack when retirement lands one frame after onset.
        const tail = voice.endGain!.gain;
        tail.cancelAndHoldAtTime(when);
        tail.linearRampToValueAtTime(0, when + .003);
        voice.node.stop(when + .003);
      }
      // Keep ownership until onended; owner disposal can still move a future stop earlier.
    } };
  };
  return {
    output,
    onSpatialTap(ready) {
      if (disposed) return;
      if (buffer) ready({ output: voiceSum, channelCount: buffer.numberOfChannels });
      else tapReady = ready;
    },
    modulationParam(item: string) {
      if (item !== "pan") return;
      drivenPan = true;
      return output.pan;
    },
    prepareTrigger: (frame: number) => trigger(frame),
    read(name) {
      if (name === "reversed") return reverse ? 1 : 0;
      if (name !== "playhead") return;
      // Set iteration follows trigger order. An older, longer voice may remain after the newest finishes.
      let newest: Voice | undefined;
      for (const voice of voices) if (voice.onset <= context.currentTime) newest = voice;
      if (!newest) return;
      const fraction = (newest.start + positionAt(newest, context.currentTime)) / newest.buffer.duration;
      return newest.buffer === reversed ? 1 - fraction : fraction;
    },
    fire(item) {
      if (item === "reverse") reverse = !reverse;
      if (item === "trigger") trigger();
    },
    tick() {
      if (!drivenPan) smooth(output.pan, live.values.pan, context);
      const rate = playbackRate();
      for (const voice of voices) {
        if (voice.cancelled || context.currentTime < voice.onset) continue;
        if (!voice.node) continue;
        advance(voice);
        if (voice.targetRate !== rate) {
          voice.targetRate = rate;
          smooth(voice.node.playbackRate, rate, context);
          planRelease(voice, context.currentTime);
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
        if (voice.cancelled || voice.onset > context.currentTime) {
          stop(voice);
          voices.delete(voice);
          continue;
        }
        advance(voice);
        voice.node = undefined;
        voice.gain = undefined;
        gain.gain.setTargetAtTime(0, context.currentTime, .012);
        tails.set(node, gain);
        const releaseGain = voice.releaseGain;
        const endGain = voice.endGain;
        node.onended = () => { node.disconnect(); gain.disconnect(); releaseGain?.disconnect(); endGain?.disconnect(); tails.delete(node); };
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
