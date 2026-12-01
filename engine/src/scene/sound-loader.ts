/**
 * The scene's sound engine as its own chunk (#477): `./scene-sound` with `engine/src/audio` and its worklets. Import-free
 * on purpose – the reader's first code asks for it as soon as the loaded content has sound (`contentHasSound`), before the
 * first gesture, and an experience without sound never fetches it.
 */
export type SceneSoundModule = typeof import("./scene-sound");

let pending: Promise<SceneSoundModule> | undefined;

/** The sound engine's chunk (one request, retried after a failure – offline) */
export const loadSceneSound = (): Promise<SceneSoundModule> =>
  pending ??= import("./scene-sound").catch(error => {
    pending = undefined;
    throw error;
  });
