import type { SoundInstance, SoundOptions } from "./sound";
import type { MasterLimiterFactory } from "./master-output";
import type { SoundData } from "@shared/types/sound";

/**
 * What a lease needs to open sound graphs: the worklets prepared on unlock and the graph builder (`./graph-engine`).
 * Kept out of this module on purpose (#477): the reader's UI sounds (FeedbackService) take a lease without it, so the app's
 * first code never carries the sound engine – the scene's sound passes it, from the chunk loaded only for an experience
 * with sound.
 */
export interface AudioGraphEngine {
  /** Add the worklets the graph needs (master limiter, modulation) – after the context's resume, outside the gesture */
  prepare(context: AudioContext): Promise<MasterLimiterFactory | undefined>;
  /** A per-lease graph builder (its impulse cache lives as long as the lease) */
  builder(context: AudioContext): (sound: SoundData, options: SoundOptions) => SoundInstance;
}

/** One browser audio context per document. Each scene or UI sound service owns one lease. */
let current: AudioContext | undefined;
let owners = 0;
const buffersByContext = new WeakMap<AudioContext, Map<string, Promise<AudioBuffer>>>();

export function acquireAudio(engine?: AudioGraphEngine) {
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
  let build: ReturnType<AudioGraphEngine["builder"]> | undefined;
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
      // resume() first and synchronously: inside the user's gesture (the cold unlock)
      const resume = context.state === "running" ? undefined : context.resume();
      if (!engine) return void await resume;
      const [prepared] = await Promise.all([engine.prepare(context), resume]);
      if (released) return;
      masterLimiter = prepared;
      graphReady = true;
    },
    graph(sound: SoundData, options: Omit<SoundOptions, "context">) {
      if (!graphReady || released) throw new Error("The audio lease must be unlocked before opening a graph");
      if (!engine) throw new Error("This audio lease has no sound engine (acquireAudio(engine))");
      build ??= engine.builder(context);
      return build(sound, { ...options, masterLimiter: options.masterLimiter ?? masterLimiter, context });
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
