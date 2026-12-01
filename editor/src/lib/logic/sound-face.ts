import type { LogicCanvas } from "@shared/types/logic";
import { defaultFace, soundModuleSpec, type FaceItem, type FacePatch, type InterfaceItem, type SampleWaveformDisplay, type SoundModuleData, type SoundModuleSpec } from "@shared/types/sound";

type FaceEntry = { name: string; base: FaceItem; face: FaceItem };
type PortEntry = FaceEntry & { type: "port"; spec: InterfaceItem };
type DisplayEntry = FaceEntry & { type: "display"; display: SampleWaveformDisplay };
export type SoundFaceEntry = PortEntry | DisplayEntry;

/** A face can present signal ports and read-only displays in the same authored order. */
export function soundFaceItems(spec: Pick<SoundModuleSpec, "interface" | "displays">, kind: "node" | "inspector", patch?: FacePatch): SoundFaceEntry[] {
  const displays = Object.entries(spec.displays ?? {});
  const items: SoundFaceEntry[] = displays.map(([name, display], index) => {
    const base: FaceItem = { control: kind === "inspector" ? "wave" : "none", port: false, order: index - displays.length };
    return { type: "display", name, display, base, face: { ...base, ...patch?.[name] } };
  });
  Object.entries(spec.interface).forEach(([name, spec], index) => {
    const base = defaultFace(spec, index, kind);
    items.push({ type: "port", name, spec, base, face: { ...base, ...patch?.[name] } });
  });
  return items.sort((a, b) => a.face.order - b.face.order);
}

export function waveformSource(module: SoundModuleData): string | undefined {
  return module.src ?? (typeof module.values?.sample === "string" ? module.values.sample : undefined);
}

export interface AssetKnobBinding { src: string; role: "start" | "length" }

/** The waveform declares which inlets use source-file time, even when its face item is hidden. */
export function soundKnobSetting(module: SoundModuleData | undefined, name: string, item: InterfaceItem) {
  const setting = soundSetting(module, name, item);
  const src = module && waveformSource(module);
  let asset: AssetKnobBinding | undefined;
  if (module && src) {
    for (const display of Object.values(soundModuleSpec(module.module)?.displays ?? {})) {
      const role = display.start === name ? "start" : display.length === name ? "length" : undefined;
      if (role) { asset = { src, role }; break; }
    }
  }
  return { ...setting, asset };
}

export function displayBase(module: SoundModuleData, name: string): number | undefined {
  const item = soundModuleSpec(module.module)?.interface[name];
  return item && soundSetting(module, name, item).value;
}

/** An inherited inlet uses its sibling's authored base until given its own value. */
export function soundSetting(module: SoundModuleData | undefined, name: string, item: InterfaceItem) {
  const inputs = module && soundModuleSpec(module.module)?.interface;
  const seen = new Set<string>();
  function setting(key: string, spec: InterfaceItem): { value: number; reset: number } {
    seen.add(key);
    const sibling = spec.defaultFrom;
    const inherited = sibling && inputs?.[sibling] && !seen.has(sibling)
      ? setting(sibling, inputs[sibling]).value : spec.default ?? 0;
    const bounded = (v: number) => Math.max(spec.min ?? 0, Math.min(spec.max ?? 1, spec.integer ? Math.round(v) : v));
    const authored = module?.values?.[key];
    return { value: bounded(typeof authored === "number" ? authored : inherited), reset: bounded(inherited) };
  }
  return setting(name, item);
}

export function withSoundSetting<T>(values: Record<string, T> | undefined, name: string, value: T | null): Record<string, T> {
  const next = { ...values };
  if (value === null) delete next[name];
  else next[name] = value;
  return next;
}

export function updateFace(current: NonNullable<LogicCanvas["faces"]>, cardId: string, kind: "node" | "inspector",
  name: string, base: FaceItem, patch: Partial<FaceItem>) {
  const faces = { ...current };
  const old = faces[cardId] ?? {};
  const entries = { ...old[kind] };
  const next = { ...entries[name], ...patch };
  for (const key of Object.keys(next) as (keyof FaceItem)[]) if (next[key] === base[key]) delete next[key];
  if (Object.keys(next).length) entries[name] = next;
  else delete entries[name];
  const updated = { ...old, [kind]: entries };
  if (!Object.keys(entries).length) delete updated[kind];
  if (Object.keys(updated).length) faces[cardId] = updated;
  else delete faces[cardId];
  return faces;
}
