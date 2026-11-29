/**
 * The Mix (#435, option A – `agents/design/mix-rethink.md`): a view of the `bus` modules of the open Logic level, with no
 * document and no state of its own. A strip is a bus module; selecting it is selecting its card. This file reads the
 * strips from the level's sound graph – their order is the canvas's, left to right – and which buses carry a spatial
 * source. The tray (`panels/mix/MixTray.svelte`) draws them; the meters come from `mix-meters.svelte.ts`.
 */
import { resolveSoundPort, soundModuleSpec, type SoundData, type SoundPort } from "@shared/types/sound";

export interface MixStrip {
  /** The strip's key and the bus its meter reads (a group's strip: the group's own bus) */
  bus: string;
  /** What a click selects: the bus module, or the group's card */
  select?: string;
  label: string;
  /** The small word after the name: `bus` on a level's own bus, `group` on a group with a bus of its own */
  word?: string;
  /** The group a group's strip opens */
  enter?: string;
  /** The bus carries a placed source the scene renders in 3D (directly, through effects, or through a group) */
  spatial: boolean;
}

/** The group each module or group sits in */
function parents(sound: SoundData): Map<string, string> {
  return new Map(Object.entries(sound.compounds ?? {}).flatMap(([id, group]) => group.members.map(member => [member, id] as const)));
}

const isBus = (sound: SoundData, at: string): boolean => at === "page" || sound.modules[at]?.module === "bus";

/** A group's own bus: the bus its audio out resolves to (the last bus of its chain), if it has one */
export function ownBus(sound: SoundData, group: string): string | undefined {
  const compound = sound.compounds?.[group];
  if (!compound || compound.instrument) return;
  for (const item of Object.keys(compound.interface)) {
    const end = resolveSoundPort({ at: group, item }, sound.compounds);
    if (end?.item === "out" && end.at !== group && sound.modules[end.at]?.module === "bus") return end.at;
  }
}

function isMember(sound: SoundData, at: string, group: string): boolean {
  const up = parents(sound);
  const seen = new Set<string>();
  for (let parent = up.get(at); parent && !seen.has(parent); parent = up.get(parent)) {
    if (parent === group) return true;
    seen.add(parent);
  }
  return false;
}

/** The signal of a port's destination item (audio, control, event), from its module's spec */
function signalAt(sound: SoundData, port: SoundPort): string | undefined {
  const type = sound.modules[port.at]?.module ?? (port.at === "page" ? "bus" : port.at === "master" ? "master" : undefined);
  return type ? soundModuleSpec(type)?.interface[port.item]?.signal : undefined;
}

/**
 * The buses a spatial source reaches first: from each source along its audio wires, through effects and group borders,
 * stopping at the first bus on each path (a bus receives a finished stereo image; the buses after it do not "carry" it).
 */
export function spatialBuses(sound: SoundData, sources: Iterable<string>): Set<string> {
  const next = new Map<string, string[]>();
  for (const link of sound.links) {
    if ("event" in link.from) continue;
    const from = resolveSoundPort(link.from, sound.compounds), to = resolveSoundPort(link.to, sound.compounds);
    if (!from || !to || signalAt(sound, to) !== "audio") continue;
    next.set(from.at, [...next.get(from.at) ?? [], to.at]);
  }
  const reached = new Set<string>();
  for (const source of sources) {
    const queue = [source], seen = new Set(queue);
    while (queue.length) {
      for (const to of next.get(queue.shift()!) ?? []) {
        if (seen.has(to)) continue;
        seen.add(to);
        if (isBus(sound, to)) reached.add(to);
        else queue.push(to);
      }
    }
  }
  return reached;
}

/**
 * The strips of a level, in its canvas order (`order`: the sound addresses of the level's cards, left to right): each
 * bus module of the level, each group with a bus of its own (it opens the group), then the level's own bus last – the
 * scene's *Scene* bus, or inside a group the group's own bus. Master is not a strip here: the tray pins it to the right.
 */
export function mixStrips(sound: SoundData | undefined, order: readonly string[], options: {
  inside?: string; scene?: string | null; spatial?: Iterable<string>;
} = {}): MixStrip[] {
  if (!sound) return options.scene ? [{ bus: "page", label: "Scene", word: "bus", spatial: false }] : [];
  const { inside } = options;
  const up = parents(sound);
  const carries = spatialBuses(sound, options.spatial ?? []);
  const carried = (bus: string, group?: string) => carries.has(bus) || !!group && [...carries].some(at => isMember(sound, at, group));
  const levelBus = inside ? ownBus(sound, inside) : undefined;
  const strips: MixStrip[] = [];
  const seen = new Set<string>();
  for (const at of order) {
    if (seen.has(at) || up.get(at) !== inside || at === levelBus) continue;
    seen.add(at);
    if (sound.modules[at]?.module === "bus") strips.push({ bus: at, select: at, label: at, spatial: carried(at) });
    else if (sound.compounds?.[at]) {
      const bus = ownBus(sound, at);
      if (bus) strips.push({ bus, select: at, label: at, word: "group", enter: at, spatial: carried(bus, at) });
    }
  }
  if (inside && levelBus) strips.push({ bus: levelBus, select: levelBus, label: levelBus, word: "bus", spatial: carried(levelBus, inside) });
  else if (!inside && options.scene) strips.push({ bus: "page", label: "Scene", word: "bus", spatial: carried("page") });
  return strips;
}

/** The ceiling the output's limiter applies (dB): the experience's Master, else the scene's, else −1 (`master-output.ts`) */
export function masterCeiling(...graphs: (SoundData | undefined)[]): number {
  for (const graph of graphs) {
    const value = graph?.modules.master?.values?.ceiling;
    if (typeof value === "number" && Number.isFinite(value)) return Math.min(0, Math.max(-24, value));
  }
  return -1;
}
