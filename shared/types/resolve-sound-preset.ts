import { instrumentReference, resolveSoundPort, soundModuleSpec } from "./sound";
import type { InterfaceItem, SoundData, SoundPort } from "./sound";
import { instrumentPresetProblems, libraryDocumentKey, soundPresetKey } from "./sound-presets";
import type { SoundPresetDocument, SoundPresetRef } from "./sound-presets";

export interface ResolvedSoundPreset {
  settings: Array<{ port: SoundPort; value: number }>;
  diagnostics: string[];
}

export const validControlValue = (value: unknown, spec: InterfaceItem): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= (spec.min ?? 0) && value <= (spec.max ?? 1)
  && (!spec.integer || Number.isInteger(value));

/** Resolve all public settings before applying any of them. Each selection starts from the pinned defaults. */
export function resolveSoundPreset(
  sound: SoundData, at: string, pin: SoundPresetRef | null, documents: readonly SoundPresetDocument[] = sound.presets ?? [],
): ResolvedSoundPreset {
  const binding = Object.prototype.hasOwnProperty.call(sound.compounds ?? {}, at) && sound.compounds?.[at]?.instrument;
  if (!binding) throw new Error(`${at}: expected a placed Library instrument.`);
  const document = pin && documents.find(doc => soundPresetKey(doc) === soundPresetKey(pin));
  if (pin && !document) throw new Error(`${at}: missing preset ${soundPresetKey(pin)}.`);
  if (document) {
    const [problem] = instrumentPresetProblems(document.definition, `${at}.preset ${soundPresetKey(document)}`);
    if (problem) throw new Error(problem);
    if (libraryDocumentKey(document.definition.instrument) !== libraryDocumentKey(instrumentReference(binding))) {
      throw new Error(`${at}: preset "${document.definition.name}" (${soundPresetKey(document)}) belongs to a different instrument.`);
    }
  }
  const values = document ? document.definition.values : binding.values ?? {};
  const label = document ? `"${document.definition.name}" (${soundPresetKey(document)})` : "Own values";
  const diagnostics = Object.keys(values).filter(id => !Object.prototype.hasOwnProperty.call(binding.controls, id))
    .map(id => `${label}: obsolete control ${id}.`);
  const settings = Object.entries(binding.controls).map(([id, control]) => {
    const port = resolveSoundPort({ at, item: id }, sound.compounds);
    const module = port && sound.modules[port.at];
    const spec = module && soundModuleSpec(module.module)?.interface[port.item];
    if (!spec || !port || spec.signal !== "control" || spec.direction === "out" || !validControlValue(control.default, spec)) {
      throw new Error(`${at}: invalid default or port for ${control.label} (${id}).`);
    }
    if (!Object.prototype.hasOwnProperty.call(values, id)) return { port, value: control.default };
    const value = values[id];
    if (validControlValue(value, spec)) return { port, value };
    diagnostics.push(`${label}: incompatible value for ${control.label} (${id}), using the default.`);
    return { port, value: control.default };
  });
  return { settings, diagnostics };
}

/** Commit the reference and materialized values together in the editable graph. */
export function selectSoundPreset(sound: SoundData, at: string, pin: SoundPresetRef | null, documents?: readonly SoundPresetDocument[]) {
  const { settings, diagnostics } = resolveSoundPreset(sound, at, pin, documents);
  const group = sound.compounds![at];
  const { preset: _previous, ...binding } = group.instrument!;
  const instrument = pin ? { ...binding, preset: pin } : binding;
  const modules = { ...sound.modules };
  for (const { port, value } of settings) {
    const module = modules[port.at];
    modules[port.at] = { ...module, values: { ...module.values, [port.item]: value } };
  }
  return { sound: { ...sound, modules, compounds: { ...sound.compounds, [at]: { ...group, instrument } } }, diagnostics };
}
