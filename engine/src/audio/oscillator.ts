import type { Factory } from "./runtime";
import type { PreparedSound } from "./transport";
import { smooth } from "./parameters";

/** The fixed retirement taper of a replaced or held voice, and the floor of an authored zero attack or release (#440). */
export const OSC_TAPER = .002;
const noiseBuffers = new WeakMap<BaseAudioContext, AudioBuffer>();

function noise(context: BaseAudioContext) {
  let buffer = noiseBuffers.get(context);
  if (!buffer) {
    buffer = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    noiseBuffers.set(context, buffer);
  }
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  return source;
}

/** The displayed wave name to the native oscillator type; pulse is a 50 % square. */
export const OSC_WAVES: Readonly<Record<string, OscillatorType>> = { sine: "sine", triangle: "triangle", tri: "triangle", saw: "sawtooth", pulse: "square", square: "square" };

interface Voice {
  source: AudioScheduledSourceNode;
  gain: GainNode;
  onset: number;
  attack: number;
  gateOff: number;
  release: number;
  peak: number;
  ended: boolean;
}

/**
 * The built-in monophonic oscillator (#440). `trigger` starts one phase-zero voice at the admitted time and retires the
 * previous one with a 2 ms taper; `stop` begins the release at once (idempotent during release). `length` runs from the
 * onset to the automatic gate-off. Frequency = pitch × 2^((semi × 100 + fine) / 1200): pitch and fine are persistent
 * DC sources wired into every voice's frequency and detune, so an audio-rate route (an LFO) moves them sample by sample.
 */
export const oscillator: Factory = ({ context, live, settings }) => {
  const output = context.createGain();
  const pitch = context.createConstantSource();
  const fine = context.createConstantSource();
  pitch.offset.value = live.values.pitch;
  fine.offset.value = live.values.fine;
  pitch.start();
  fine.start();
  const driven = new Set<string>();
  const voices = new Set<Voice>();
  let current: Voice | undefined;
  let held = false;
  let disposed = false;
  const levelAt = (v: Voice, time: number) => time < v.gateOff
    ? Math.min(v.peak, Math.max(0, time - v.onset) / v.attack)
    : v.peak * Math.max(0, 1 - (time - v.gateOff) / v.release);

  /** Replace the voice's tail from `time`, anchored at its analytical level then (#440 361dc1a7). */
  function release(v: Voice, time: number, duration: number) {
    if (time >= v.gateOff + v.release) return;
    const amplitude = time < v.onset ? 0 : levelAt(v, time);
    const end = Math.min(v.gateOff + v.release, time + duration);
    v.gain.gain.cancelScheduledValues(time);
    v.gain.gain.setValueAtTime(amplitude, time);
    v.gain.gain.linearRampToValueAtTime(0, end);
    v.source.stop(Math.max(end, v.onset));
    v.gateOff = Math.min(v.gateOff, time);
    v.peak = amplitude;
    v.release = end - v.gateOff;
  }
  const retire = (v: Voice) => {
    if (v.ended) return;
    v.ended = true;
    v.source.onended = null;
    v.source.disconnect();
    v.gain.disconnect();
    voices.delete(v);
    if (current === v) current = undefined;
  };

  function start(time: number): PreparedSound | undefined {
    if (held || disposed || context.state !== "running") return;
    if (current) release(current, time, OSC_TAPER);
    const { length, attack, release: tail, semi } = live.values;
    let source: AudioScheduledSourceNode;
    if (settings.wave === "noise") source = noise(context);
    else {
      const tone = context.createOscillator();
      tone.type = OSC_WAVES[String(settings.wave)] ?? "sine";
      tone.frequency.value = 0;
      tone.detune.value = semi * 100;
      pitch.connect(tone.frequency);
      fine.connect(tone.detune);
      source = tone;
    }
    if (!driven.has("pitch")) pitch.offset.setValueAtTime(live.values.pitch, time);
    if (!driven.has("fine")) fine.offset.setValueAtTime(live.values.fine, time);
    const rise = Math.max(OSC_TAPER, attack);
    const duration = Math.max(0, length);
    const v: Voice = { source, gain: context.createGain(), onset: time, attack: rise, ended: false,
      gateOff: time + duration, release: Math.max(OSC_TAPER, tail), peak: Math.min(1, duration / rise) };
    source.connect(v.gain);
    v.gain.connect(output);
    v.gain.gain.setValueAtTime(0, time);
    v.gain.gain.linearRampToValueAtTime(v.peak, time + Math.min(rise, duration));
    v.gain.gain.setValueAtTime(v.peak, v.gateOff);
    v.gain.gain.linearRampToValueAtTime(0, v.gateOff + v.release);
    voices.add(v);
    current = v;
    source.onended = () => retire(v);
    source.start(time);
    source.stop(v.gateOff + v.release);
    return {
      get active() { return !v.ended && context.currentTime < v.gateOff + v.release; },
      cancel(effectiveFrame: number) {
        if (v.ended) return;
        const when = Math.max(context.currentTime, effectiveFrame / context.sampleRate);
        release(v, when, OSC_TAPER);
      },
    };
  }

  return {
    output,
    modulationParam(item) {
      if (item !== "pitch" && item !== "fine") return;
      driven.add(item);
      return (item === "pitch" ? pitch : fine).offset;
    },
    prepareTrigger(frame) {
      const time = frame / context.sampleRate;
      return time < context.currentTime ? undefined : start(time);
    },
    fire(item) {
      const now = context.currentTime;
      if (item === "stop") {
        if (current && now < current.gateOff) release(current, now, current.release);
        return;
      }
      if (item === "trigger") start(now);
    },
    read(name) {
      if (name === "voices") return voices.size;
      if (name === "level") return current ? levelAt(current, context.currentTime) : 0;
    },
    tick() {
      if (!driven.has("pitch")) smooth(pitch.offset, live.values.pitch, context);
      if (!driven.has("fine")) smooth(fine.offset, live.values.fine, context);
      const tone = current?.source as OscillatorNode | undefined;
      if (tone && "detune" in tone) smooth(tone.detune, live.values.semi * 100, context);
    },
    hold() {
      held = true;
      const now = context.currentTime;
      for (const voice of voices) {
        if (voice.onset > now) { voice.source.stop(now); retire(voice); }
        else release(voice, now, OSC_TAPER);
      }
      current = undefined;
    },
    resume() { held = false; },
    dispose() {
      held = disposed = true;
      for (const voice of [...voices]) {
        voice.source.stop(context.currentTime);
        retire(voice);
      }
      pitch.stop(); fine.stop();
      pitch.disconnect(); fine.disconnect();
      output.disconnect();
    },
  };
};
