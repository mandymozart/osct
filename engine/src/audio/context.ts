import { enableModulation } from "./modulation";
import { impulseLoader } from "./impulse-loader";
import { applySound, type SoundOptions } from "./sound";
import { prepareMasterLimiter } from "./prepare-master-limiter";
import type { MasterLimiterFactory } from "./master-output";
import type { SoundData } from "@shared/types/sound";

/** One browser audio context per document. Each scene or UI sound service owns one lease. */
let current: AudioContext | undefined;
let owners = 0;
const buffersByContext = new WeakMap<AudioContext, Map<string, Promise<AudioBuffer>>>();

export function acquireAudio() {
  if (typeof window === "undefined") return;
  const Context = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Context) return;
  const context = current ??= new Context();
  owners++;
  const buffers = buffersByContext.get(context) ?? new Map<string, Promise<AudioBuffer>>();
  buffersByContext.set(context, buffers);
  let released = false;
  let graphReady = false;
  let masterLimiter: MasterLimiterFactory | undefined;
  const loadImpulse = impulseLoader(context, async url => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`IR request failed (${response.status}): ${url}`);
    return response.arrayBuffer();
  });
  const sample = (url: string) => {
    let pending = buffers.get(url);
    if (!pending) {
      pending = fetch(url).then(response => {
        if (!response.ok) throw new Error(`Sample request failed (${response.status}): ${url}`);
        return response.arrayBuffer();
      }).then(bytes => context.decodeAudioData(bytes)).catch(error => {
        buffers.delete(url);
        throw error;
      });
      buffers.set(url, pending);
    }
    return pending;
  };
  return {
    sample,
    get context() { return context; },
    get running() { return context.state === "running"; },
    get graphReady() { return graphReady && !released; },
    get time() { return context.currentTime; },
    async unlock() {
      if (released) return;
      const resume = context.state === "running" ? undefined : context.resume();
      const [prepared] = await Promise.all([prepareMasterLimiter(context), resume, enableModulation(context)]);
      if (released) return;
      masterLimiter = prepared;
      graphReady = true;
    },
    graph(sound: SoundData, options: Omit<SoundOptions, "context">) {
      if (!graphReady || released) throw new Error("The audio lease must be unlocked before opening a graph");
      return applySound(sound, { loadImpulse, ...options, masterLimiter: options.masterLimiter ?? masterLimiter, context });
    },
    async play(url: string, volume: number) {
      if (context.state !== "running" || released) return;
      const buffer = await sample(url);
      if (context.state !== "running" || released) return;
      const node = context.createBufferSource();
      const gain = context.createGain();
      node.buffer = buffer;
      gain.gain.value = volume;
      node.connect(gain).connect(context.destination);
      node.onended = () => { node.disconnect(); gain.disconnect(); };
      node.start();
    },
    release() {
      if (released) return;
      released = true;
      if (--owners === 0) {
        buffersByContext.delete(context);
        buffers.clear();
        current = undefined;
        void context.close().catch(error => console.warn("[sound]", error));
      }
    },
  };
}

export type AudioLease = NonNullable<ReturnType<typeof acquireAudio>>;
