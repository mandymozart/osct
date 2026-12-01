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
  /** Plays the reversed copy of its rendition */
  reversed: boolean;
  /** A looping voice (`values.loop`, #438): it repeats start … start + length until a stop, a hold or a new loop */
  loop?: { start: number; end: number };
  releaseAt?: number;
  fadeEnd?: number;
  releaseGain?: GainNode;
  endGain?: GainNode;
  node?: AudioBufferSourceNode;
  gain?: GainNode;
}

/** What a play takes along when it is admitted: its rendition and its span stay its own across the decode (#438) */
interface Shape {
  reverse: boolean;
  start: number;
  length: number;
  loop: boolean;
}

interface Request extends Shape {
  url: string;
  generation: number;
  /** The caller's authority and the graph's epoch, checked again when the decode completes */
  live?: () => boolean;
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
  /** The first decoded rendition: the voice sum's layout, and a prepared onset's buffer while another rendition decodes */
  let layout: AudioBuffer | undefined;
  const decoded = new Map<string, AudioBuffer>();
  const reversedOf = new WeakMap<AudioBuffer, AudioBuffer>();
  const pending = new Set<Request>();
  /** Raised by a stop: a request admitted before it never starts (#438) */
  let generation = 0;
  let reverse = false;
  let held = false;
  let disposed = false;
  const tails = new Map<AudioBufferSourceNode, GainNode>();
  // Each request chooses its rendition when it is made (#437's quality policy, per request since #438)
  const selected = () => {
    const file = sampleSource?.() ?? src ?? settings.sample;
    return typeof file === "string" ? file : undefined;
  };
  const loading = new Map<string, Promise<AudioBuffer>>();
  /** A request still sounds when its decode completes only if nothing retired it meanwhile */
  const admissible = (entry: Request) =>
    !disposed && !held && entry.generation === generation && context.state === "running" && (!entry.live || entry.live());
  /** One decode in flight per rendition, shared by its requests; each queued request starts once, in admission order */
  const load = (url: string) => {
    let decoding = loading.get(url);
    if (decoding) return decoding;
    decoding = sample(url).then(buffer => {
      loading.delete(url);
      if (disposed) return buffer;
      decoded.set(url, buffer);
      if (!layout) {
        layout = buffer;
        voiceSum.channelCount = buffer.numberOfChannels;
        const ready = tapReady;
        tapReady = undefined;
        ready?.({ output: voiceSum, channelCount: buffer.numberOfChannels });
      }
      for (const entry of pending) {
        if (entry.url !== url) continue;
        pending.delete(entry);
        if (admissible(entry)) begin(buffer, entry);
      }
      return buffer;
    }, error => {
      loading.delete(url);
      // A failed decode clears its requests; a later play asks again
      for (const entry of pending) if (entry.url === url) pending.delete(entry);
      throw error;
    });
    loading.set(url, decoding);
    decoding.catch(error => console.warn("[sound] sample", error));
    return decoding;
  };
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
  /** Where a voice reads in its buffer: a loop wraps inside its span */
  const offsetOf = (voice: Voice, position: number) =>
    voice.loop ? voice.loop.start + position % Math.max(1 / voice.buffer.sampleRate, voice.loop.end - voice.loop.start) : voice.start + position;
  const advance = (voice: Voice) => {
    const now = context.currentTime;
    voice.position = positionAt(voice, now);
    voice.rate = voice.targetRate + (voice.rate - voice.targetRate) * Math.exp(-(now - voice.readAt) / slewTime);
    voice.readAt = now;
  };
  // Queue the release on the render clock. Integrate the same rate slew as the source.
  // A scene tick may revise a future release, but cannot reopen a tail already playing.
  const planRelease = (voice: Voice, time: number) => {
    if (!voice.releaseGain || !voice.node || !voice.endGain || voice.loop) return;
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
    // Silent before its first automation event too: a frame-scheduled onset whose time rounds to the next frame would
    // otherwise sound one frame at the param's default gain of 1 (#438's 48 kHz render, onset 7301)
    gain.gain.value = 0;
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
    if (voice.loop) {
      node.loop = true;
      node.loopStart = voice.loop.start;
      node.loopEnd = voice.loop.end;
      node.start(now, offsetOf(voice, voice.position));
      return;
    }
    node.start(now, voice.start + voice.position, voice.duration - voice.position);
    planRelease(voice, now);
  };
  /** End a voice at `when` with #450's independent end-gain de-click; before its onset it never sounds */
  const cut = (voice: Voice, when: number) => {
    if (!voice.node || !voice.gain) return;
    voice.cancelled = true;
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
  };
  /** A sounding loop ends with its release: a linear fade over `release` seconds from `when` */
  const release = (voice: Voice, when: number) => {
    if (!voice.node || !voice.endGain || when <= voice.onset) return cut(voice, when);
    voice.cancelled = true;
    const end = when + Math.max(.003, live.values.release);
    const tail = voice.endGain.gain;
    tail.cancelAndHoldAtTime(when);
    tail.linearRampToValueAtTime(0, end);
    voice.node.stop(end);
  };
  const reversedBuffer = (buffer: AudioBuffer) => {
    let reversed = reversedOf.get(buffer);
    if (!reversed) {
      reversed = context.createBuffer(buffer.numberOfChannels, buffer.length, buffer.sampleRate);
      for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
        reversed.getChannelData(channel).set(buffer.getChannelData(channel).slice().reverse());
      }
      reversedOf.set(buffer, reversed);
    }
    return reversed;
  };
  const initial = selected();
  if (initial) void load(initial);
  const capture = (): Shape => ({ reverse, start: live.values.start, length: live.values.length, loop: settings.loop === true });
  /** Start one admitted request's voice from its own rendition and span; a frame schedules it on the audio clock (#450) */
  const begin = (buffer: AudioBuffer, shape: Shape, frame?: number) => {
    const when = frame === undefined ? context.currentTime : frame / context.sampleRate;
    const source = shape.reverse ? reversedBuffer(buffer) : buffer;
    const start = Math.min(source.duration - 1 / source.sampleRate, source.duration * shape.start);
    // A sampler plays one loop at a time: a new loop retires the previous one with the de-click (no voice is left behind)
    if (shape.loop) for (const voice of voices) {
      if (!voice.loop) continue;
      if (voice.node) cut(voice, Math.max(context.currentTime, when));
      else voices.delete(voice);
    }
    const loop = shape.loop ? { start, end: Math.min(source.duration, start + shape.length) } : undefined;
    const duration = loop ? Infinity : Math.min(source.duration - start, shape.length + live.values.release * playbackRate());
    const voice: Voice = { cancelled: false, onset: when, buffer: source, start, duration, position: 0, readAt: when, rate: playbackRate(), targetRate: playbackRate(), releasing: false, reversed: shape.reverse, loop };
    voices.add(voice);
    play(voice, when);
    return { get active() { return !!voice.node; }, cancel(effectiveFrame: number) {
      cut(voice, Math.max(context.currentTime, effectiveFrame / context.sampleRate));
    } };
  };
  /** An immediate play: started now when its rendition is decoded, else queued as its own entry until the decode (#438) */
  const request = (owner?: () => boolean) => {
    if (held || disposed || context.state !== "running" || (owner && !owner())) return;
    const url = selected();
    if (!url) return;
    const shape = capture();
    const ready = decoded.get(url);
    if (ready) {
      begin(ready, shape);
      return;
    }
    pending.add({ ...shape, url, generation, live: owner });
    void load(url);
  };
  /** The addressed stop (#438): no admitted request starts any more, sounding voices end, held ones are never resumed */
  const stopAll = () => {
    generation++;
    pending.clear();
    const now = context.currentTime;
    for (const voice of voices) {
      if (!voice.node) voices.delete(voice);
      else if (voice.loop) release(voice, now);
      else cut(voice, now);
    }
  };
  return {
    output,
    onSpatialTap(ready) {
      if (disposed) return;
      if (layout) ready({ output: voiceSum, channelCount: layout.numberOfChannels });
      else tapReady = ready;
    },
    modulationParam(item: string) {
      if (item !== "pan") return;
      drivenPan = true;
      return output.pan;
    },
    // Frame-exact (#450): the selected rendition when it is decoded, else the one in hand while the selected one decodes;
    // with none decoded yet the occurrence takes ordinary delivery and queues as a request
    prepareTrigger(frame: number) {
      if (held || disposed || context.state !== "running") return;
      const url = selected();
      const ready = url === undefined ? undefined : decoded.get(url);
      if (url !== undefined && !ready) void load(url);
      const buffer = ready ?? layout;
      return buffer && begin(buffer, capture(), frame);
    },
    read(name) {
      if (name === "reversed") return reverse ? 1 : 0;
      if (name !== "playhead") return;
      // Set iteration follows trigger order. An older, longer voice may remain after the newest finishes.
      let newest: Voice | undefined;
      for (const voice of voices) if (voice.onset <= context.currentTime) newest = voice;
      if (!newest) return;
      const fraction = offsetOf(newest, positionAt(newest, context.currentTime)) / newest.buffer.duration;
      return newest.reversed ? 1 - fraction : fraction;
    },
    fire(item, owner) {
      if (item === "reverse") reverse = !reverse;
      if (item === "trigger") request(owner);
      if (item === "stop") stopAll();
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
      pending.clear();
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
      generation++;
      pending.clear();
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
    // Rules and plugins address it directly (#438): play fires its trigger, stop ends its voices and queued plays
    transport: { play: "trigger", stop: "stop" },
    fields: { loop: { kind: "toggle", label: "Loop" } },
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
      stop: { signal: "event" },
      out: { signal: "audio", direction: "out" },
    },
  }, sampler);
}
