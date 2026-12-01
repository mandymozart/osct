/*
 * The hold on WebGL file loads (#300 step 4, extended by #302): the reader's AR scene holds from its first scene until the
 * scan is ready, so the tracking engine and the current targets have the line first. While held, a file a use asks for is
 * not fetched – its request starts when the last hold is released, in the order they were asked for; one cancelled while
 * held is never fetched. Three-free: texture parameters (`textures.ts`, every file) and the KTX2 uses
 * (`webgl-texture-file.ts`: image assets, texture sets, the sky) share it.
 */

let holds = 0;
const waiting = new Set<() => void>();

/** Hold file loads; the returned function releases this hold (once) */
export const holdFileLoads = (): (() => void) => {
  holds += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holds -= 1;
    if (holds > 0) return;
    const queued = [...waiting];
    waiting.clear();
    queued.forEach(start => start());
  };
};

/** A hold is on now */
export const fileLoadsHeld = (): boolean => holds > 0;

/** Run `start` now, or when the last hold is released; the returned function cancels it while it waits */
export const afterFileHold = (start: () => void): (() => void) => {
  if (holds === 0) {
    start();
    return () => undefined;
  }
  const once = () => start();
  waiting.add(once);
  return () => void waiting.delete(once);
};
