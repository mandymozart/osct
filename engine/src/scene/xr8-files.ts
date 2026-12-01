/**
 * The 8th Wall engine's files and their prefetch – without three.js or the scene (#300): the reader's entry chunk
 * fetches the engine by its trigger (a scan link when `main.js` runs, else at app ready) long before the AR chunk loads.
 * The app names the files' folder (`base`, ending in `/`); `loadXr8()` (xr8.ts) evaluates them at the first scan and
 * hits the HTTP cache – same URLs, same CORS mode (the script tag is `crossorigin="anonymous"`, `fetch` is `cors` with
 * same-origin credentials).
 */

/** The engine (`xr.js`, a classic script) and its image tracking chunk, in the order they are evaluated */
export const XR8_FILES = ["xr.js", "xr-tracking.js"] as const;
export type Xr8File = (typeof XR8_FILES)[number];

/** `fetch()`'s `priority`: "auto" is the default – the critical path; "low" for an idle prefetch */
export type Xr8Priority = "auto" | "low" | "high";

/** The prefetch of each file, by URL */
const prefetches = new Map<string, Promise<void>>();

/**
 * Fetch the engine's files from `base` into the HTTP cache (nothing is evaluated) – all of them, or the ones named
 * (`files`: a scan link fetches `xr.js` first and the large `xr-tracking.js` once the configuration is in, #300). Once
 * per file: a later call (the warm-up, a second trigger) gets the first one's promise instead of fetching it again. A
 * failed prefetch only logs, and the next call tries again.
 */
export const prefetchXr8 = (base: string, priority: Xr8Priority = "auto", files: readonly Xr8File[] = XR8_FILES): Promise<void> =>
  Promise.all(files.map(file => {
    const url = `${base}${file}`;
    let prefetch = prefetches.get(url);
    if (!prefetch) {
      prefetch = fetch(url, { priority }).then(response => response.blob()).then(
        () => {},
        error => {
          prefetches.delete(url);
          console.warn(`[8th Wall] Could not prefetch the engine (${file}):`, error);
        },
      );
      prefetches.set(url, prefetch);
    }
    return prefetch;
  })).then(() => {});

/** Test seam: forget the prefetches made */
export const resetXr8Prefetch = (): void => prefetches.clear();
