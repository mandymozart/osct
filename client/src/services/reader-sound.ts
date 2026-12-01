import { getHasSound, loadContentFiles } from "@engine/content/game-config";
import { loadSceneSound } from "@engine/scene/sound-loader";
import { chooseMediaSrc, mediaHints } from "@engine/scene/media-levels";
import type { SceneSound, SoundHost } from "@engine/scene/scene-sound";
import { FeedbackService } from "./FeedbackService";
import { GraphicsService } from "./GraphicsService";
import { readerVisits } from "./reader-visits";

/**
 * The experience's sound (#428): one `SceneSound` per opened experience, owned here – not by an AR stage. Only for content
 * with sound (`getHasSound`, #477): an experience without sound never loads the engine's chunk and its feedback cues keep
 * FeedbackService's small direct path.
 *
 * Created as soon as the chunk is there (`prefetchSceneSound`, the first idle moment after the configuration loaded), it
 * runs headless on the landing, tutorial and scan screens: the first trusted gesture builds the experience graph – the
 * authored one with the default cues as in-graph sources – and binds it as the feedback owner for the experience's
 * lifetime. Each AR stage attaches to it (`ArSceneOptions.experienceSound`) and detaches on teardown, so a scan remount
 * subscribes nothing again and keeps one AudioContext. `releaseExperienceSound` retires it with the experience: its waiting
 * cues are dropped and a late chunk load creates nothing.
 */
let pending: Promise<SceneSound | null> | undefined;
let current: SceneSound | undefined;
let generation = 0;

/** The headless host: no stage content, the Sounds switch, the reader's scene visit (a waiting cue's authority) */
const headless = (): SoundHost => ({
  content: null,
  view: null,
  found: new Set<string>(),
  clockHeld: false,
  running: false,
  container: document.body,
  asset: () => undefined,
  entityOf: () => undefined,
  passesOf: () => [],
  selectSample: (src, levels) => chooseMediaSrc("audio", src, levels, GraphicsService.getInstance().getSettings().mediaQuality, mediaHints()),
  soundEnabled: () => FeedbackService.getInstance().getSettings().sound,
  visit: () => readerVisits.current,
});

/**
 * The experience's sound, created once per experience; null for content without sound. It waits for files.json (the
 * impulses' digests – `getImpulsePins`; the reader fetches it after its first render, #300).
 */
export function experienceSound(): Promise<SceneSound | null> {
  if (!getHasSound()) return Promise.resolve(null);
  const owner = generation;
  pending ??= Promise.all([loadSceneSound(), loadContentFiles()]).then(([module]) => {
    if (owner !== generation) return null;
    current = new module.SceneSound(headless(), undefined, { defaultCues: import.meta.env.BASE_URL });
    current.openExperience();
    return current;
  }, error => {
    pending = undefined;
    throw error;
  });
  return pending;
}

/** Retire the experience's sound with the experience (the reader app disconnects) */
export function releaseExperienceSound(): void {
  generation++;
  pending = undefined;
  current?.release();
  current = undefined;
}
