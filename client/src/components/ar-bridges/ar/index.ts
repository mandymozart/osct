/**
 * The reader's AR scene: the engine's `ArScene` with the 8th Wall image tracker and the reader's graphics options.
 * Loaded lazily (`import("./ar")` in lazy-ar-scene.ts): three.js and the engine's scene form their own chunk; the
 * tracking engine's files are evaluated at the scene's first start – fetched ahead by trigger (`../xr8-base.ts`, #300).
 * The reader tells the engine what it knows from its build: where the tracking engine's files are served and whether
 * this is a development build (the scene's debug handles).
 */
import i18next from "i18next";
import { FeedbackService, GraphicsService } from "@/services";
import { readerVisits, readerProgress } from "@/services/reader-visits";
import { ArScene } from "@engine/scene";
import type { IArScene } from "@engine/types/scene";
import type { SceneSound } from "@engine/scene/scene-sound";
import { ImageTracker } from "@engine/scene/xr8-tracker";
import { prefetchTrackingEngine, XR8_BASE } from "../xr8-base";

export * from "@engine/scene";

/** Fetch the tracking engine's files into the HTTP cache (the warm-up; shares a prefetch already started by trigger) */
export const prefetchXr8 = (): Promise<void> => prefetchTrackingEngine();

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
    // The first start's pictures and video textures wait for the scan (#300 step 4)
    holdFirstTextures: true,
    // WebGL textures take their KTX2 variants (#302): the transcoder is served from assets/basis/ (vite.config.js)
    ktx2: { transcoderPath: `${import.meta.env.BASE_URL}assets/basis/` },
    createTracker: ({ container, options }) => new ImageTracker(container, options, XR8_BASE),
    graphics: GraphicsService.getInstance(),
    progress: readerProgress(),
    debug: import.meta.env.DEV,
    subtitleLanguage: () => i18next.language,
    // The Sounds switch (settings): off, the videos play muted (their subtitles still show)
    sound: () => FeedbackService.getInstance().getSettings().sound,
  });
