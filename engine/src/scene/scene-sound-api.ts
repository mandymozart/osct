import type { EntityData } from "../types/index";
import type { SoundPresetRef } from "@shared/types/sound-presets";
import { soundDriveClips } from "./sound-nodes";

/**
 * The light side of the scene's sound (#477): what `ArScene` needs without the sound engine. The engine itself –
 * `SceneSound`, `engine/src/audio`, its worklets – is the module `./scene-sound`: the editor imports it eagerly and passes
 * it (`ArSceneOptions.soundEngine`), the reader loads it as its own chunk only for an experience with sound
 * (`./sound-loader`, `contentHasSound`). Without it the scene runs with `SilentSceneSound`.
 */
export { loadSceneSound, type SceneSoundModule } from "./sound-loader";

/** Content objects may be parsed again after a PUT. Member order does not affect a link or a compound. */
export function sameData(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  const left = a as Record<string, unknown>, right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every(key => Object.prototype.hasOwnProperty.call(right, key) && sameData(left[key], right[key]));
}

/** A placed sound edit leaves the playing 3D entity, its video and its tracking lifecycle alone. */
export function sameVisualEntity(a: EntityData, b: EntityData): boolean {
  if (a === b) return true;
  const { components: ac, children: ak, spatialAudio: as, ...av } = a;
  const { components: bc, children: bk, spatialAudio: bs, ...bv } = b;
  if (a.type === "model" && !sameData(soundDriveClips(a), soundDriveClips(b))) return false;
  return sameData(av, bv) && sameData(ac?.filter(part => part.type !== "sound") ?? [], bc?.filter(part => part.type !== "sound") ?? []) &&
    (ak?.length ?? 0) === (bk?.length ?? 0) && (ak ?? []).every((child, i) => sameVisualEntity(child, bk![i]));
}

/**
 * The scene's sound for an experience without any (the reader never loaded the engine): nothing sounds, nothing is
 * listened to; the reader's UI sounds (FeedbackService) play their default cues as before – no feedback owner is bound.
 * Same members as `SceneSound` where `ArScene` calls them; its inspection handles are left out.
 */
export class SilentSceneSound {
  private mode: "speakers" | "headphones" = "speakers";
  openSceneSound(_sceneId: string): void {}
  syncSound(_sceneId: string, _scene: unknown, _experience: unknown): void {}
  async unlockSound(): Promise<void> {}
  recallPreset(_experience: boolean, at: string, _preset: SoundPresetRef | null): void {
    throw new Error(`${at}: no sound graph in this rule's scope.`);
  }
  directSound(_experience: boolean, op: "play" | "stop", address: string, _live: () => boolean): void {
    throw new Error(`${op} ${address}: this experience has no sound.`);
  }
  pageSound(_found: boolean): void {}
  fireSoundPore(_clientX: number, _clientY: number): boolean { return false; }
  override(_targetId: string, _target: unknown): void {}
  holdClock(_held: boolean): void {}
  tick(_delta: number): void {}
  listen(_target: EventTarget): void {}
  unlisten(_target: EventTarget): void {}
  closeScene(): void {}
  release(): void {}
  lostTarget(_id: string): void {}
  consumeClick(): boolean { return false; }
  readonly outputMode = (): "speakers" | "headphones" => this.mode;
  setOutputMode(mode: "speakers" | "headphones"): void { this.mode = mode; }
}
