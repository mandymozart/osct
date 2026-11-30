/**
 * The 8th Wall engine's files and their prefetch – without three.js or the scene (#300): the reader's entry chunk
 * fetches the engine by its trigger (a scan link when `main.js` runs, else at app ready) long before the AR chunk loads.
 * The app names the files' folder (`base`, ending in `/`); `loadXr8()` (xr8.ts) evaluates them at the first scan and
 * hits the HTTP cache – same URLs, same CORS mode (the script tag is `crossorigin="anonymous"`, `fetch` is `cors` with
 * same-origin credentials).
 */

/** The engine (`xr.js`, a classic script) and its image tracking chunk, in the order they are evaluated */
export const XR8_FILES = ["xr.js", "xr-tracking.js"] as const;

/** `fetch()`'s `priority`: "auto" is the default – the critical path; "low" for an idle prefetch */
export type Xr8Priority = "auto" | "low" | "high";

const prefetches = new Map<string, Promise<void>>();

/**
 * Fetch the engine's files from `base` into the HTTP cache (nothing is evaluated). Once per `base`: a later call (the
 * warm-up, a second trigger) gets the first one's promise instead of fetching the files again. A failed prefetch only
 * logs, and the next call tries again.
 */
export const prefetchXr8 = (base: string, priority: Xr8Priority = "auto"): Promise<void> => {
  let prefetch = prefetches.get(base);
  if (!prefetch) {
    prefetch = Promise.all(XR8_FILES.map(file => fetch(`${base}${file}`, { priority }).then(response => response.blob()))).then(
      () => {},
      error => {
        prefetches.delete(base);
        console.warn("[8th Wall] Could not prefetch the engine:", error);
      },
    );
    prefetches.set(base, prefetch);
  }
  return prefetch;
};

/** Test seam: forget the prefetches made */
export const resetXr8Prefetch = (): void => prefetches.clear();
