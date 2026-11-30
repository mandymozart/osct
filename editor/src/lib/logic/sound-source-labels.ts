import { resolveSoundPort, soundModuleSpec, type SoundData, type SoundLink, type SoundModuleData } from "@shared/types/sound";

import { signalToken, type DeckSignal } from "./signals.js";

export interface CableSourceLabel {
  text: string;
  name: string;
  type?: string;
  color?: string;
  suffix: string;
}

export interface InspectorSoundNode extends SoundModuleData {
  entityName?: string;
}

/** Use the same entity names as the Logic cards while keeping graph addresses in the book. */
export function soundSourceLabels(sound: SoundData | undefined, nodes: Record<string, InspectorSoundNode>, cardColours: Record<string, DeckSignal | null>) {
  const names = new Map<string, Omit<CableSourceLabel, "suffix">>();
  const counts = new Map<string, number>();
  const singleOut = new Set<string>();
  for (const [at, module] of Object.entries({ ...sound?.modules, ...nodes })) {
    const node = nodes[at];
    const spec = soundModuleSpec(module.module);
    const outputs = Object.entries(spec?.interface ?? {}).filter(([, item]) => item.direction === "out");
    if (outputs.length === 1 && outputs[0][0] === "out") singleOut.add(at);
    const type = spec?.label ?? module.module;
    const name = node?.entityName?.trim();
    const label = node ? (name && name.toLowerCase() !== type.toLowerCase() ? name + ":" + type : name || type) : at;
    const colour = cardColours[at];
    names.set(at, { text: label, name: name || at, type: spec ? type : undefined,
      color: colour ? "var(" + signalToken(colour) + ")" : undefined });
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return (source: SoundLink["from"]): CableSourceLabel => {
    const end = "event" in source ? source : resolveSoundPort(source, sound?.compounds) ?? source;
    const at = end.at || "";
    const info = names.get(at) ?? { name: at, text: at };
    const outlet = "event" in end ? end.event : end.item === "out" && singleOut.has(at) ? "" : end.item;
    const duplicate = (counts.get(info.text) ?? 0) > 1 ? " (" + at + ")" : "";
    const suffix = duplicate + (outlet && at ? ":" : "") + outlet;
    return { ...info, text: info.text + suffix, suffix };
  };
}
