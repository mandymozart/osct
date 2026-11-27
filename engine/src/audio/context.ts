import { impulseLoader } from "./impulse-loader";
import { applySound, type SoundOptions } from "./sound";
import type { SoundData } from "@shared/types/sound";

/** One browser audio context per document. Each scene or UI sound service owns one lease. */
let current: AudioContext | undefined;
let owners = 0;

export function acquireAudio() {
  if (typeof window === "undefined") return;
  const Context = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Context) return;
  const context = current ??= new Context();
  owners++;
  const buffers = new Map<string, Promise<AudioBuffer>>();
  let released = false;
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
    get running() { return context.state === "running"; },
    get time() { return context.currentTime; },
    async unlock() { if (context.state !== "running") await context.resume(); },
    graph(sound: SoundData, options: Omit<SoundOptions,"context">) { return applySound(sound,{loadImpulse,...options,context}); },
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
      buffers.clear();
      if (--owners === 0) {
        current = undefined;
        void context.close().catch(error => console.warn("[sound]", error));
      }
    },
  };
}

export type AudioLease = NonNullable<ReturnType<typeof acquireAudio>>;
