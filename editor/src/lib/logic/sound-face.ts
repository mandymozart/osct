import type { LogicCanvas } from "@shared/types/logic";
import { soundModuleSpec, type FaceItem, type InterfaceItem, type SoundModuleData } from "@shared/types/sound";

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
