// Sama motion.js at 093670e787f51124aed2fd28092d275edfaca9e4.
export interface VoiceValues {
  pitch: number;
  len: number;
  vol: number;
  tone: number;
  shape: number;
  glitch: number;
}

export interface VoiceNodes {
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

export function whiteNoise(context: BaseAudioContext): AudioBuffer {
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

export const grainCount = (shape: number) => 4 + Math.round(shape * 16);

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

export const voiceOrder = ["noise", "sine", "wind", "fm", "pluck", "grain"] as const;
export type VoiceName = typeof voiceOrder[number];
export const oneShots: Record<VoiceName, Voice> = { noise, sine, fm, pluck, grain, wind: noise };
