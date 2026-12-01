/**
 * Where the reader serves the 8th Wall engine's files, and their prefetch by trigger (#300) – three-free, so the entry
 * chunk (`main.ts`, `ar-bridge.ts`) can start the engine's download long before the AR chunk loads:
 * - a scan link (`isScanLink`): `xr.js` when `main.js` runs, at default priority – the engine is the first scan's
 *   critical path; `xr-tracking.js` (1.05 MB) once the configuration and files.json are in (`prefetchTrackingEngineAfter`),
 *   so it does not take the line from them – on Slow 4G it held the configuration up by 1.4 s;
 * - any other start: at app ready, at `low` priority (the AR chunk and the current scene keep the idle warm-up).
 * The prefetch runs once per file (`prefetchXr8` remembers it): the warm-up and the AR chunk's `loadXr8` hit the HTTP cache.
 */
import { prefetchXr8, type Xr8Priority } from "@engine/scene/xr8-files";

/** Where the build serves the 8th Wall engine's files (vite.config.js copies them to `assets/xr8/`) */
export const XR8_BASE = `${import.meta.env.BASE_URL}assets/xr8/`;

/** Set by `prefetchTrackingEngineAfter`: the tracking chunk's prefetch, started when its trigger resolved */
let trackingAfter: Promise<void> | null = null;

/**
 * Fetch the tracking engine's files into the HTTP cache (once; later calls share the first one). After
 * `prefetchTrackingEngineAfter` the tracking chunk keeps its trigger and its default priority: this call fetches `xr.js`
 * (at `priority`, if not yet started) and waits for the tracking chunk – `priority` does not apply to it.
 */
export const prefetchTrackingEngine = (priority: Xr8Priority = "auto"): Promise<void> =>
  trackingAfter ? Promise.all([prefetchXr8(XR8_BASE, priority, ["xr.js"]), trackingAfter]).then(() => {}) : prefetchXr8(XR8_BASE, priority);

/**
 * A scan link (#300): `xr.js` now, `xr-tracking.js` once `until` settled (the configuration and files.json are in),
 * both at default priority
 */
export const prefetchTrackingEngineAfter = (until: Promise<unknown>): Promise<void> => {
  const engine = prefetchXr8(XR8_BASE, "auto", ["xr.js"]);
  trackingAfter = until.then(() => {}, () => {}).then(() => prefetchXr8(XR8_BASE, "auto", ["xr-tracking.js"]));
  return Promise.all([engine, trackingAfter]).then(() => {});
};
