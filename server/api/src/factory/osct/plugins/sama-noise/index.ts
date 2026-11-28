// Composed from fixtures/sound-lab/plugins. See editor/tools/factory/compose-sama-voices.mjs.
import type { PluginApi, SoundFactory } from "osct-plugin-api";

// Sama motion.js at 093670e787f51124aed2fd28092d275edfaca9e4.
interface VoiceValues {
  pitch: number;
  len: number;
  vol: number;
  tone: number;
  shape: number;
  glitch: number;
}

interface VoiceNodes {
  destination: AudioNode;
  track(source: AudioScheduledSourceNode, detune: AudioParam, ...nodes: AudioNode[]): void;
}

type Voice = (p: VoiceValues, time: number, nodes: VoiceNodes) => void;

function envelope(gain: AudioParam, time: number, p: VoiceValues, attack: number) {
  gain.setValueAtTime(.0001, time);
  gain.exponentialRampToValueAtTime(Math.max(.0002, p.vol), time + Math.max(.004, attack));
  gain.exponentialRampToValueAtTime(.0001, time + p.len);
}

const noiseBuffers = new WeakMap<BaseAudioContext, AudioBuffer>();

function whiteNoise(context: BaseAudioContext): AudioBuffer {
  const cached = noiseBuffers.get(context);
  if (cached) return cached;
  const buffer = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  noiseBuffers.set(context, buffer);
  return buffer;
}

const noise: Voice = (p, time, { destination, track }) => {
  const context = destination.context;
  const source = context.createBufferSource();
  const band = context.createBiquadFilter();
  const gain = context.createGain();
  source.buffer = whiteNoise(context);
  band.type = "bandpass";
  band.Q.value = .3 + p.tone * 11.7;
  band.frequency.setValueAtTime(p.pitch * .6, time);
  band.frequency.exponentialRampToValueAtTime(p.pitch * 1.35, time + p.len);
  envelope(gain.gain, time, p, p.len * p.shape);
  if (p.glitch > 0) {
    for (let i = 1; i < 6; i++) {
      if (Math.random() < p.glitch) gain.gain.setValueAtTime(.0001, time + p.len * i / 6);
    }
  }
  source.connect(band).connect(gain).connect(destination);
  track(source, band.detune, band, gain);
  source.start(time, Math.random() * .5);
  source.stop(time + p.len + .05);
};

const sine: Voice = (p, time, { destination, track }) => {
  const context = destination.context;
  const oscillator = context.createOscillator();
  const filter = context.createBiquadFilter();
  const gain = context.createGain();
  oscillator.type = p.glitch > .5 ? "triangle" : "sine";
  oscillator.frequency.setValueAtTime(p.pitch, time);
  if (p.glitch > 0) {
    oscillator.frequency.setValueAtTime(p.pitch * (1 + p.glitch * .5), time + p.len * .22);
    oscillator.frequency.setValueAtTime(p.pitch * (1 - p.glitch * .2), time + p.len * .45);
  }
  oscillator.frequency.exponentialRampToValueAtTime(Math.max(20, p.pitch * (1 - .9 * p.shape)), time + p.len);
  filter.type = "lowpass";
  filter.frequency.value = 600 + p.tone * 6000;
  envelope(gain.gain, time, p, .006);
  oscillator.connect(filter).connect(gain).connect(destination);
  track(oscillator, oscillator.detune, filter, gain);
  oscillator.start(time);
  oscillator.stop(time + p.len + .02);
};

const fm: Voice = (p, time, { destination, track }) => {
  const context = destination.context;
  const carrier = context.createOscillator();
  const modulator = context.createOscillator();
  const depth = context.createGain();
  const gain = context.createGain();
  carrier.frequency.value = p.pitch;
  modulator.frequency.value = p.pitch * (1.4 + p.shape * 2.6);
  depth.gain.setValueAtTime(Math.max(1, p.pitch * p.tone * 4), time);
  depth.gain.exponentialRampToValueAtTime(Math.max(1, p.pitch * p.tone * .2), time + p.len);
  modulator.connect(depth).connect(carrier.frequency);
  envelope(gain.gain, time, p, .004 + p.glitch * .05);
  carrier.connect(gain).connect(destination);
  track(carrier, carrier.detune, gain);
  track(modulator, modulator.detune, depth);
  carrier.start(time);
  modulator.start(time);
  carrier.stop(time + p.len + .02);
  modulator.stop(time + p.len + .02);
};

function karplus(context: BaseAudioContext, p: VoiceValues): AudioBuffer {
  const rate = context.sampleRate;
  const frames = Math.max(64, Math.round(rate * p.len));
  const period = Math.max(2, Math.round(rate / p.pitch));
  const buffer = context.createBuffer(1, frames, rate);
  const data = buffer.getChannelData(0);
  const damp = .5 - .02 * (1 - p.tone);
  const keep = .996 - p.shape * .02;
  for (let i = 0; i < frames; i++) {
    data[i] = i < period ? Math.random() * 2 - 1 :
      keep * (data[i - period] * damp + data[i - period + 1] * (1 - damp));
  }
  return buffer;
}

const pluckBuffers = new WeakMap<BaseAudioContext, Map<string, { buffers: AudioBuffer[]; index: number }>>();
const pluck: Voice = (p, time, { destination, track }) => {
  const context = destination.context;
  let cache = pluckBuffers.get(context);
  if (!cache) {
    cache = new Map();
    pluckBuffers.set(context, cache);
  }
  const key = [Math.round(p.pitch), Math.round(p.len * 100), Math.round(p.tone * 50), Math.round(p.shape * 50)].join("/");
  const entry = cache.get(key) ?? { buffers: [], index: 0 };
  // Keep the three donor variations while bounding memory across changed settings.
  cache.delete(key);
  cache.set(key, entry);
  if (cache.size > 12) cache.delete(cache.keys().next().value!);
  if (entry.buffers.length < 3) entry.buffers.push(karplus(context, p));
  const source = context.createBufferSource();
  const gain = context.createGain();
  source.buffer = entry.buffers[entry.index++ % entry.buffers.length];
  gain.gain.value = p.vol * 4;
  source.connect(gain).connect(destination);
  track(source, source.detune, gain);
  source.start(time);
};

const grainCount = (shape: number) => 4 + Math.round(shape * 16);

const grain: Voice = (p, time, { destination, track }) => {
  const context = destination.context;
  const count = grainCount(p.shape);
  const duration = .008 + p.tone * .05;
  for (let i = 0; i < count; i++) {
    const at = time + Math.random() * p.len;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = Math.random() < p.glitch ? "square" : "sine";
    oscillator.frequency.value = p.pitch * (.5 + Math.random() * 1.5);
    gain.gain.setValueAtTime(.0001, at);
    gain.gain.exponentialRampToValueAtTime(Math.max(.0002, p.vol), at + duration * .3);
    gain.gain.exponentialRampToValueAtTime(.0001, at + duration);
    oscillator.connect(gain).connect(destination);
    track(oscillator, oscillator.detune, gain);
    oscillator.start(at);
    oscillator.stop(at + duration + .01);
  }
};

const voiceOrder = ["noise", "sine", "wind", "fm", "pluck", "grain"] as const;
type VoiceName = typeof voiceOrder[number];
const oneShots: Record<VoiceName, Voice> = { noise, sine, fm, pluck, grain, wind: noise };

type SoundModuleSpec = Parameters<PluginApi["registerSoundModule"]>[1];

const control = (min: number, max: number, value: number, unit?: string) =>
  ({ signal: "control" as const, min, max, default: value, ...(unit ? { unit } : {}) });

const controls = {
  pitch: control(40, 8000, 1910, "Hz"),
  len: control(.03, 2.5, 1.2, "s"),
  vol: control(0, .12, .032),
  tone: control(0, 1, .49),
  shape: control(0, 1, .35),
  glitch: control(0, 1, 0),
  semi: control(-24, 24, 0, "st"),
  pan: control(-1, 1, 0),
  mul: control(0, 1, 1),
};

const labels: Record<VoiceName, string> = {
  noise: "Noise", sine: "Sine", fm: "FM", pluck: "Pluck", grain: "Grain", wind: "Wind",
};

function voiceSpec(voice?: VoiceName): SoundModuleSpec {
  return {
    label: voice ? "Sama " + labels[voice] : "Sama Synth",
    description: voice ? "Sama " + labels[voice] + " voice" :
      "Sama voice selector (0 Noise, 1 Sine, 2 Wind, 3 FM, 4 Pluck, 5 Grain)",
    interface: {
      trigger: { signal: "event" },
      ...(!voice ? { synth: { ...control(0, voiceOrder.length - 1, 0), integer: true } } : {}),
      ...(!voice || voice === "wind" ? { level: control(0, 1, 0) } : {}),
      ...controls,
      out: { signal: "audio", direction: "out" },
    },
  };
}

interface Note {
  time: number;
  pitch: number;
  volume: number;
  gain: GainNode;
  detunes: Set<AudioParam>;
  sources: Set<AudioScheduledSourceNode>;
  cancel(time: number): void;
}

const WIND_STOP_DELAY = 1.5;
const MAX_VOICE_SOURCES = 96;
// stop() replaces an outstanding scheduled stop. A revived loop is still stopped on release or disposal.
const WIND_STOP_HORIZON = 365 * 24 * 60 * 60;

function voiceFactory(voice?: VoiceName): SoundFactory {
  return ({ context, live, settings }) => {
    const output = context.createStereoPanner();
    const notes = new Set<Note>();
    const active = new Map<AudioScheduledSourceNode, () => void>();
    let held = false;
    let disposed = false;
    let pan = live.values.pan;
    output.pan.value = pan;

    const values = live.values;
    const selected = () => voice ?? voiceOrder[values.synth] ?? "noise";
    const semitoneDelta = () => values.semi - (typeof settings.semi === "number" ? settings.semi : 0);
    function track(source: AudioScheduledSourceNode, dispose: () => void) {
      const release = () => {
        source.onended = null;
        active.delete(source);
        source.disconnect();
        dispose();
      };
      source.onended = release;
      active.set(source, release);
    }

    function tuneNotes() {
      const time = context.currentTime;
      for (const note of notes) {
        const cents = 1200 * Math.log2(values.pitch / note.pitch) + semitoneDelta() * 100;
        for (const param of note.detunes) param.setTargetAtTime(cents, time, .02);
        note.gain.gain.setTargetAtTime(values.vol / note.volume, time, .02);
      }
    }

    function updatePan() {
      if (pan === values.pan) return;
      pan = values.pan;
      output.pan.setTargetAtTime(pan, context.currentTime, .005);
    }

    function prepare(time: number) {
      const volume = values.vol * values.mul;
      if (held || volume <= 0) return;
      const synth = selected();
      const limit = MAX_VOICE_SOURCES - (synth === "grain" ? grainCount(values.shape) : synth === "fm" ? 2 : 1);
      if (active.size > limit) return;
      const gain = context.createGain();
      gain.connect(output);
      let cancelAt = Infinity;
      const note: Note = {
        time, pitch: values.pitch, volume: values.vol, gain, detunes: new Set(), sources: new Set(),
        cancel(at) {
          if (at >= cancelAt) return;
          cancelAt = at;
          for (const source of note.sources) {
            source.stop(at);
            if (at <= context.currentTime) active.get(source)?.();
          }
        },
      };
      notes.add(note);
      oneShots[synth]({
        pitch: values.pitch, len: values.len, vol: volume,
        tone: values.tone, shape: values.shape, glitch: values.glitch,
      }, time, {
        destination: gain,
        track(source, detune, ...nodes) {
          note.sources.add(source);
          note.detunes.add(detune);
          detune.setValueAtTime(semitoneDelta() * 100, time);
          track(source, () => {
            nodes.forEach(node => node.disconnect());
            note.sources.delete(source);
            note.detunes.delete(detune);
            if (!note.detunes.size) {
              gain.disconnect();
              notes.delete(note);
            }
          });
        },
      });
      return {
        get active() { return note.sources.size > 0; },
        cancel(frame: number) { note.cancel(frame / context.sampleRate); },
      };
    }

    let loop: { source: AudioBufferSourceNode; band: BiquadFilterNode; gain: GainNode; releaseAt?: number } | undefined;
    let windLevel = 0;
    let windValues: number[] = [];

    function wind() {
      const level = !held && selected() === "wind" ? values.level : 0;
      if (!level && !windLevel) return;
      const changed = [values.pitch, values.vol, values.tone, values.shape, values.mul];
      const sameKnobs = changed.every((value, i) => value === windValues[i]);
      if (level && windLevel && Math.abs(level - windLevel) < .01 && sameKnobs) return;
      windValues = changed;
      windLevel = level;
      const time = context.currentTime;
      if (!level) {
        if (!loop) return;
        updateLoop(0, time);
        loop.releaseAt = time + WIND_STOP_DELAY;
        loop.source.stop(loop.releaseAt);
        return;
      }
      if (!loop || (loop.releaseAt !== undefined && time >= loop.releaseAt)) {
        const source = context.createBufferSource();
        const band = context.createBiquadFilter();
        const gain = context.createGain();
        source.buffer = whiteNoise(context);
        source.loop = true;
        band.type = "bandpass";
        gain.gain.value = 0;
        source.connect(band).connect(gain).connect(output);
        loop = { source, band, gain };
        track(source, () => {
          band.disconnect();
          gain.disconnect();
          if (loop?.source === source) loop = undefined;
        });
        source.start(time);
      } else if (loop.releaseAt !== undefined) {
        loop.source.stop(time + WIND_STOP_HORIZON);
        loop.releaseAt = undefined;
      }
      updateLoop(level, time);
    }

    function updateLoop(level: number, time: number) {
      if (!loop) return;
      loop.band.Q.value = .3 + values.tone * 11.7;
      loop.gain.gain.setTargetAtTime(values.vol * values.mul * level, time, .05 + values.shape * .3);
      loop.band.frequency.setTargetAtTime(values.pitch * (.7 + .9 * level), time, .2);
    }

    let pitch = values.pitch;
    let volume = values.vol;
    let semi = semitoneDelta();
    return {
      output,
      fire(item) {
        if (disposed || item !== "trigger") return;
        updatePan();
        prepare(context.currentTime);
      },
      prepareTrigger(frame: number) {
        const time = frame / context.sampleRate;
        if (Number.isSafeInteger(frame) && time >= context.currentTime) return prepare(time);
      },
      tick() {
        if (disposed) return;
        updatePan();
        const delta = semitoneDelta();
        if (pitch !== values.pitch || volume !== values.vol || semi !== delta) {
          tuneNotes();
          pitch = values.pitch;
          volume = values.vol;
          semi = delta;
        }
        if (!voice || voice === "wind") wind();
      },
      hold() {
        if (disposed) return;
        held = true;
        const time = context.currentTime;
        for (const note of notes) {
          if (note.time >= time) note.cancel(time);
        }
        wind();
      },
      resume() {
        if (disposed) return;
        held = false;
        wind();
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        held = true;
        for (const [source, release] of active) {
          source.stop();
          release();
        }
        output.disconnect();
      },
    };
  };
}

export function register(api: PluginApi) {
  api.registerSoundModule("samaNoise", voiceSpec("noise"), voiceFactory("noise"));
}
