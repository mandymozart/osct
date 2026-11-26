import type { LogicCanvas } from "@shared/types/logic";
import type { FaceItem } from "@shared/types/sound";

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
