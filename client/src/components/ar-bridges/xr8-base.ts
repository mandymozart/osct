/**
 * Where the reader serves the 8th Wall engine's files, and their prefetch by trigger (#300) – three-free, so the entry
 * chunk (`main.ts`, `ar-bridge.ts`) can start the engine's download long before the AR chunk loads:
 * - a scan link (`isScanLink`): when `main.js` runs, at default priority – the engine is the first scan's critical path;
 * - any other start: at app ready, at `low` priority (the AR chunk and the current scene keep the idle warm-up).
 * The prefetch runs once (`prefetchXr8` remembers it): the warm-up and the AR chunk's `loadXr8` hit the HTTP cache.
 */
import { prefetchXr8, type Xr8Priority } from "@engine/scene/xr8-files";

/** Where the build serves the 8th Wall engine's files (vite.config.js copies them to `assets/xr8/`) */
export const XR8_BASE = `${import.meta.env.BASE_URL}assets/xr8/`;

/** Fetch the tracking engine's files into the HTTP cache (once; later calls share the first one) */
export const prefetchTrackingEngine = (priority: Xr8Priority = "auto"): Promise<void> => prefetchXr8(XR8_BASE, priority);
