type DecodedSample = Pick<AudioBuffer, "duration" | "sampleRate" | "length" | "numberOfChannels" | "getChannelData">;

export interface SamplePeaks {
  duration: number;
  sampleRate: number;
  low: Float32Array;
  high: Float32Array;
}

/** Min/max across channels preserves isolated transients and avoids stereo phase cancellation. */
export function samplePeaks(buffer: DecodedSample, columns = 2048): SamplePeaks {
  const count = Math.min(columns, buffer.length);
  const low = new Float32Array(count).fill(Infinity);
  const high = new Float32Array(count).fill(-Infinity);
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const data = buffer.getChannelData(channel);
    let i = 0;
    for (let x = 0; x < count; x++) {
      const stop = Math.floor((x + 1) * data.length / count);
      let min = low[x], max = high[x];
      for (; i < stop; i++) {
        min = Math.min(min, data[i]);
        max = Math.max(max, data[i]);
      }
      low[x] = min; high[x] = max;
    }
  }
  return { duration: buffer.duration, sampleRate: buffer.sampleRate, low, high };
}

/** Drawing gutters costs no audio detail: each bar includes the whole interval up to the next. */
export function waveformBars(peaks: Pick<SamplePeaks, "low" | "high">, pixels: number, compact: boolean) {
  const bars: { x: number; width: number; low: number; high: number }[] = [];
  const bins = peaks.low.length;
  if (pixels < 1 || !bins) return bars;
  const count = Math.max(1, Math.floor(pixels / (compact ? 3 : 4)));
  const width = Math.min(pixels, compact ? 1 : 2);
  for (let i = 0; i < count; i++) {
    const from = Math.floor(i * bins / count), to = Math.max(from + 1, Math.floor((i + 1) * bins / count));
    let low = peaks.low[from], high = peaks.high[from];
    for (let j = from + 1; j < to; j++) {
      low = Math.min(low, peaks.low[j]);
      high = Math.max(high, peaks.high[j]);
    }
    const x = Math.floor((i + .5) * pixels / count - width / 2);
    bars.push({ x, width, low, high });
  }
  return bars;
}

type Load = (url: string, signal: AbortSignal) => Promise<SamplePeaks>;

/** One decode for all visible faces. Only the small peak arrays survive a completed request. */
export function peakCache(load: Load, limit = 24, releaseDelay = 0) {
  const cache = new Map<string, SamplePeaks>();
  const pending = new Map<string, { controller: AbortController; users: number; ready: Promise<SamplePeaks> }>();
  return (url: string, key = url) => {
    const peaks = cache.get(key);
    if (peaks) {
      cache.delete(key);
      cache.set(key, peaks);
      return { ready: Promise.resolve(peaks), release() {} };
    }
    let request = pending.get(key);
    if (!request) {
      const controller = new AbortController();
      const ready = load(url, controller.signal).then(result => {
        if ((pending.get(key)?.users ?? 0) > 0 && !controller.signal.aborted) {
          cache.set(key, result);
          if (cache.size > limit) cache.delete(cache.keys().next().value!);
        }
        return result;
      }).finally(() => { if (pending.get(key)?.controller === controller) pending.delete(key); });
      request = { controller, users: 0, ready };
      pending.set(key, request);
    }
    const active = request;
    active.users++;
    let released = false;
    return {
      ready: active.ready,
      release() {
        if (released) return;
        released = true;
        if (--active.users !== 0) return;
        const abortUnused = () => {
          if (active.users || pending.get(key) !== active) return;
          pending.delete(key);
          active.controller.abort();
        };
        if (releaseDelay) setTimeout(abortUnused, releaseDelay);
        else abortUnused();
      },
    };
  };
}

export async function decodeSamplePeaks(url: string, signal: AbortSignal, cache?: RequestCache) {
  const response = await fetch(url, { signal, cache });
  if (!response.ok) throw new Error(`Audio returned ${response.status}`);
  const bytes = await response.arrayBuffer();
  signal.throwIfAborted();
  // Decodes with no audio output or autoplay permission, even before the stage is running.
  const decoder = new OfflineAudioContext(1, 1, 44100);
  const buffer = await decoder.decodeAudioData(bytes);
  signal.throwIfAborted();
  return samplePeaks(buffer);
}

export const loadSamplePeaks = peakCache(decodeSamplePeaks);

interface WindowValues {
  start?: number;
  length?: number;
  attack?: number;
  release?: number;
  pitch?: number;
  reverse?: number;
}

export interface SampleWindow { start: number; attackEnd: number; releaseStart: number; releaseEnd: number; end: number }

/** Start and length are in source time. The sampler's envelope is in playback time. */
export function sampleWindow(sample: Pick<SamplePeaks, "duration" | "sampleRate">, values: WindowValues): SampleWindow {
  const duration = sample.duration;
  const rate = 2 ** ((values.pitch ?? 0) / 12);
  const start = Math.max(0, Math.min(duration - 1 / sample.sampleRate, (values.start ?? 0) * duration));
  const release = Math.max(0, values.release ?? 0) * rate;
  const end = Math.min(duration, start + Math.max(0, values.length ?? duration) + release);
  const releaseStart = Math.max(start, end - release);
  const fraction = (time: number) => values.reverse ? (duration - time) / duration : time / duration;
  return {
    start: fraction(start),
    attackEnd: fraction(start + Math.max(0, values.attack ?? 0) * rate),
    releaseStart: fraction(releaseStart),
    releaseEnd: fraction(releaseStart + release),
    end: fraction(end),
  };
}

/** The sampler uses setTargetAtTime with attack/3 and release/5. Release starts at the attained level. */
export function sampleEnvelope(range: SampleWindow, position: number): number {
  const elapsed = Math.abs(position - range.start);
  const sustain = Math.abs(range.releaseStart - range.start);
  const attack = Math.abs(range.attackEnd - range.start);
  const release = Math.abs(range.releaseEnd - range.releaseStart);
  const level = attack > 0 ? -Math.expm1(-3 * Math.min(elapsed, sustain) / attack) : 1;
  return release > 0 && elapsed > sustain ? level * Math.exp(-5 * (elapsed - sustain) / release) : level;
}
