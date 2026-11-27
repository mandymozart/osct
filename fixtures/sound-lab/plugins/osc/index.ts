import type { PluginApi, SoundFactory } from "osct-plugin-api";

const taper = .002;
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

interface Voice {
  source: AudioScheduledSourceNode;
  gain: GainNode;
  onset: number;
  attack: number;
  gateOff: number;
  release: number;
  peak: number;
}

const oscillator: SoundFactory = ({context, live, settings}) => {
  const output = context.createGain();
  const voices = new Set<Voice>();
  let current: Voice | undefined;
  let held = false;
  const levelAt = (v: Voice, now: number) => now < v.gateOff
    ? Math.min(1, Math.max(0, now - v.onset) / v.attack)
    : v.peak * Math.max(0, 1 - (now - v.gateOff) / v.release);

  function release(v: Voice, now: number, duration: number) {
    const amplitude = levelAt(v, now);
    if (now >= v.gateOff + v.release) return;
    const end = Math.min(v.gateOff + v.release, now + duration);
    // Anchor the new ramp at the envelope's current level when replacing its scheduled tail.
    v.gain.gain.cancelScheduledValues(now);
    v.gain.gain.setValueAtTime(amplitude, now);
    v.gain.gain.linearRampToValueAtTime(0, end);
    v.source.stop(end);
    v.gateOff = now;
    v.peak = amplitude;
    v.release = end - now;
  }

  return {
    output,
    fire(item) {
      const now = context.currentTime;
      if (item === "stop") {
        if (current && now < current.gateOff) release(current, now, current.release);
        return;
      }
      if (item !== "trigger" || held || context.state !== "running") return;
      if (current) release(current, now, taper);
      const { pitch, semi, fine, length, attack, release: tail } = live.values;
      const shape = settings.wave;
      let source: AudioScheduledSourceNode;
      if (shape === "noise") source = noise(context);
      else {
        const tone = context.createOscillator();
        tone.type = shape === "pulse" ? "square" : shape === "saw" ? "sawtooth" : shape === "triangle" ? "triangle" : "sine";
        tone.frequency.value = Math.max(0, Math.min(context.sampleRate / 2, pitch * 2 ** ((semi + fine / 100) / 12)));
        source = tone;
      }
      const rise = Math.max(taper, attack);
      const duration = Math.max(0, length);
      const v: Voice = { source, gain: context.createGain(), onset: now, attack: rise,
        gateOff: now + duration, release: Math.max(taper, tail), peak: Math.min(1, duration / rise) };
      source.connect(v.gain);
      v.gain.connect(output);
      v.gain.gain.setValueAtTime(0, now);
      v.gain.gain.linearRampToValueAtTime(v.peak, now + Math.min(rise, duration));
      v.gain.gain.setValueAtTime(v.peak, v.gateOff);
      v.gain.gain.linearRampToValueAtTime(0, v.gateOff + v.release);
      voices.add(v);
      current = v;
      source.onended = () => {
        source.disconnect(); v.gain.disconnect(); voices.delete(v);
        if (current === v) current = undefined;
      };
      source.start(now);
      source.stop(v.gateOff + v.release);
    },
    hold() {
      held = true;
      for (const voice of voices) release(voice, context.currentTime, taper);
      current = undefined;
    },
    resume() { held = false; },
    dispose() {
      held = true;
      for (const voice of voices) {
        voice.source.onended = null;
        voice.source.stop(context.currentTime);
        voice.source.disconnect();
        voice.gain.disconnect();
      }
      voices.clear();
      current = undefined;
      output.disconnect();
    },
  };
};

export function register(api: PluginApi) {
  api.registerSoundModule("osc", {
    label: "Oscillator", description: "A monophonic oscillator with a finite gate and linear attack and release.",
    fields: { wave: { kind: "choice", label: "Wave", options: ["sine","triangle","saw","pulse","noise"] } },
    interface: {
      trigger: { signal: "event" }, stop: { signal: "event" },
      pitch: { signal: "control", min: 1, max: 20000, default: 440, unit: "Hz" },
      semi: { signal: "control", min: -48, max: 48, default: 0, unit: "st" },
      fine: { signal: "control", min: -100, max: 100, default: 0, unit: "cents" },
      length: { signal: "control", min: .002, max: 60, default: .5, unit: "s" },
      attack: { signal: "control", min: 0, max: 10, default: .01, unit: "s" },
      release: { signal: "control", min: 0, max: 10, default: .1, unit: "s" },
      out: { signal: "audio", direction: "out" },
    },
  }, oscillator);
}
