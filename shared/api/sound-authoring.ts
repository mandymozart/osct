import { resolveSoundPort, type SoundData } from "../types/sound";

/** Validation-only view of an already shape-checked authoring graph. Preserve the authored aliases on save. */
export function resolvedSoundDestinations(sound: SoundData): SoundData {
  if (!sound.compounds) return sound;
  return {
    ...sound,
    links: sound.links.map(link => ({
      ...link,
      to: resolveSoundPort(link.to, sound.compounds) ?? link.to,
    })),
  };
}
