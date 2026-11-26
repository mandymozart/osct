import { resolveSoundPort, soundModuleSpec, type SoundData, type SoundLink, type SoundModuleData } from "@shared/types/sound";

export interface InspectorSoundNode extends SoundModuleData {
  entityName?: string;
}

/** Use the same entity names as the Logic cards while keeping graph addresses in the book. */
export function soundSourceLabels(sound: SoundData | undefined, nodes: Record<string, InspectorSoundNode>) {
  const names = new Map<string, string>();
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
    names.set(at, label);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  function name(at: string) {
    const label = names.get(at);
    if (!label) return at;
    return counts.get(label)! > 1 ? label + " (" + at + ")" : label;
  }
  return (source: SoundLink["from"]) => {
    if ("event" in source) return source.at ? name(source.at) + ":" + source.event : source.event;
    const end = resolveSoundPort(source, sound?.compounds) ?? source;
    if (end.item === "out" && singleOut.has(end.at)) return name(end.at);
    return name(end.at) + ":" + end.item;
  };
}
