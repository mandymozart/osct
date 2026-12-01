const byteLimit = 32 * 1024 * 1024;
const cache = new Map<string, AudioBuffer>();
const building = new Map<string, Promise<AudioBuffer>>();
let cachedBytes = 0;

export interface Room { size: number; decay: number; damp: number }
export const roomKey = (rate: number, room: Room) => [2, rate, room.size, room.decay, room.damp].join("/");
const bytes = (buffer: AudioBuffer) => buffer.length * buffer.numberOfChannels * 4;

async function generate(context: BaseAudioContext, {size, decay, damp}: Room) {
  const rate = context.sampleRate;
  const frames = Math.max(1, Math.ceil(rate * decay));
  const buffer = context.createBuffer(2, frames, rate);
  // Successive reflections lose more high frequencies in a more absorptive room.
  // Sweep the diffusion filter over the tail; keep the early taps and broadband RT60 independent.
  const initialCutoff = Math.min(.49 * rate, damp);
  const octaves = Math.min(6, 4000 / damp);
  const cutoffRatio = 2 ** (-octaves / (rate * decay));
  // Fixed energy scale per second, independent of the measured peak or IR duration.
  const scale = .4 / Math.sqrt(rate / 30);
  for (let c = 0; c < 2; c++) {
    let seed = c ? 0x7523ab91 : 0x1469ce53;
    let filtered = 0;
    let cutoff = initialCutoff;
    const data = buffer.getChannelData(c);
    for (let start = 0; start < frames; start += 16384) {
      await new Promise<void>(resolve => setTimeout(resolve, 0));
      for (let n = start; n < Math.min(start + 16384, frames); n++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const pole = Math.exp(-2 * Math.PI * cutoff / rate);
        cutoff *= cutoffRatio;
        filtered = pole * filtered + (1 - pole) * (seed / 2147483648 - 1);
        data[n] = filtered * scale * Math.exp(-Math.log(1000) * n / (rate * decay));
      }
    }
    const spacing = .0025 + .009 * size;
    for (let tap = 1; tap <= 9 - Math.round(4 * size); tap++) {
      const frame = Math.round(rate * spacing * (tap + c * .17));
      if (frame < frames) data[frame] += .23 * (tap % 2 ? 1 : -1) * Math.exp(-.4 * tap - Math.log(1000) * frame / (rate * decay));
    }
  }
  return buffer;
}

export function roomImpulse(context: BaseAudioContext, room: Room): Promise<AudioBuffer> {
  const key = roomKey(context.sampleRate, room);
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key); cache.set(key, hit);
    return Promise.resolve(hit);
  }
  const pending = building.get(key);
  if (pending) return pending;
  const promise = generate(context, room).then(buffer => {
    if (bytes(buffer) <= byteLimit) {
      while (cache.size && cachedBytes + bytes(buffer) > byteLimit) {
        const [oldKey, old] = cache.entries().next().value!;
        cache.delete(oldKey); cachedBytes -= bytes(old);
      }
      cache.set(key, buffer); cachedBytes += bytes(buffer);
    }
    return buffer;
  }).finally(() => building.delete(key));
  building.set(key, promise);
  return promise;
}
