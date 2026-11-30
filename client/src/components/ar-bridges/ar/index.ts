/**
 * The reader's AR scene: the engine's `ArScene` with the 8th Wall image tracker and the reader's graphics options.
 * Loaded lazily (`import("./ar")` in lazy-ar-scene.ts): three.js and the engine's scene form their own chunk; the
 * tracking engine's files load with the scene's first start (`prefetchXr8()` fetches them ahead into the HTTP cache).
 * The reader tells the engine what it knows from its build: where the tracking engine's files are served and whether
 * this is a development build (the scene's debug handles).
 */
import i18next from "i18next";
import { FeedbackService, GraphicsService } from "@/services";
import { readerVisits, readerProgress } from "@/services/reader-visits";
import { ArScene } from "@engine/scene";
import type { IArScene } from "@engine/types/scene";
import type { SceneSound } from "@engine/scene/scene-sound";
import { ImageTracker, prefetchXr8 as prefetchEngine } from "@engine/scene/xr8-tracker";

export * from "@engine/scene";

/** Where the build serves the 8th Wall engine's files (vite.config.js copies them to `assets/xr8/`) */
const XR8_BASE = `${import.meta.env.BASE_URL}assets/xr8/`;

/** Fetch the tracking engine's files into the HTTP cache (idle time) */
export const prefetchXr8 = (): Promise<void> => prefetchEngine(XR8_BASE);

/**
 * `navigate`: a rule's `goto` (schema 5.0) – the bridge resolves the address through the router (`resolveAddress`).
 * `experienceSound`: the experience's sound (#428), opened by the bridge only for content with sound (#477) – the stage
 * attaches to it for its lifetime; none: a silent scene.
 */
export const createReaderScene = (container: HTMLElement, navigate?: (address: string) => void, experienceSound?: SceneSound): IArScene =>
  new ArScene(container, {
    navigate,
    experienceSound,
    readerVisits,
    createTracker: ({ container, options }) => new ImageTracker(container, options, XR8_BASE),
    graphics: GraphicsService.getInstance(),
    progress: readerProgress(),
    debug: import.meta.env.DEV,
    subtitleLanguage: () => i18next.language,
    // The Sounds switch (settings): off, the videos play muted (their subtitles still show)
    sound: () => FeedbackService.getInstance().getSettings().sound,
  });
