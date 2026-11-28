import { resolveSoundPreset } from "@shared/types/resolve-sound-preset";
import { instrumentReference, resolveSoundPort } from "@shared/types/sound";
import type { SoundData } from "@shared/types/sound";
import { soundPresetKey } from "@shared/types/sound-presets";
import type { InstrumentPresetDefinition, SoundPresetDocument, SoundPresetRef } from "@shared/types/sound-presets";

export const presetPin = ({ ref, version }: SoundPresetRef): SoundPresetRef => ({ ref, version });

export function cachePreset(sound: SoundData, document: SoundPresetDocument): SoundData {
  const presets = sound.presets ?? [];
  return presets.some(item => soundPresetKey(item) === soundPresetKey(document)) ? sound : { ...sound, presets: [...presets, document] };
}

export function addPresetChoice(sound: SoundData, at: string, document: SoundPresetDocument): SoundData {
  const draft = cachePreset(sound, document);
  const pin = presetPin(document);
  resolveSoundPreset(draft, at, pin);
  const group = draft.compounds![at];
  const binding = group.instrument!;
  const slots = binding.presetChoices ?? [];
  if (slots.some(slot => slot && soundPresetKey(slot) === soundPresetKey(pin))) return draft;
  return {
    ...draft, compounds: {
      ...draft.compounds, [at]: { ...group, instrument: { ...binding, presetChoices: [...slots, pin] } },
    },
  };
}

export function capturePreset(sound: SoundData, at: string, name: string): InstrumentPresetDefinition {
  const binding = sound.compounds?.[at]?.instrument;
  if (!binding) throw new Error(`${at}: choose a placed Library instrument.`);
  const { settings } = resolveSoundPreset(sound, at, binding.preset ?? null);
  const values = Object.fromEntries(Object.entries(binding.controls).flatMap(([id, control]) => {
    const port = resolveSoundPort({ at, item: id }, sound.compounds);
    const setting = settings.find(({ port: end }) => end.at === port?.at && end.item === port.item);
    return setting && setting.value !== control.default ? [[id, setting.value]] : [];
  }));
  return { name: name.trim(), instrument: instrumentReference(binding), values };
}
