/**
 * The Mix (#435, option A – `agents/design/mix-rethink.md`): a view of the `bus` modules of the open Logic level, with no
 * document and no state of its own. A strip is a bus module; selecting it is selecting its card. This file reads the
 * strips from the level's sound graph – their order is the canvas's, left to right – and which buses carry a spatial
 * source. The tray (`panels/mix/MixTray.svelte`) draws them; the meters come from `mix-meters.svelte.ts`.
 */
import { resolveSoundPort, soundModuleSpec, type SoundData, type SoundPort } from "@shared/types/sound";
import { boxColour, type FlowBox } from "./flow";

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
  /** The level's own bus (the scene's *Scene*, a group's own bus): its out is the level's, one level up */
  own?: boolean;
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
 * The buses each spatial source reaches first (#474: the map colours a source by its bus): from each source along its
 * audio wires, through effects and group borders, stopping at the first bus on each path (a bus receives a finished
 * stereo image; the buses after it do not "carry" it). A source that reaches no bus maps to an empty set.
 */
export function spatialSourceBuses(sound: SoundData, sources: Iterable<string>): Map<string, Set<string>> {
  const next = new Map<string, string[]>();
  for (const link of sound.links) {
    if ("event" in link.from) continue;
    const from = resolveSoundPort(link.from, sound.compounds), to = resolveSoundPort(link.to, sound.compounds);
    if (!from || !to || audioWire(sound, from, to) !== true) continue;
    next.set(from.at, [...next.get(from.at) ?? [], to.at]);
  }
  const buses = new Map<string, Set<string>>();
  for (const source of sources) {
    const reached = new Set<string>();
    const queue = [source], seen = new Set(queue);
    while (queue.length) {
      for (const to of next.get(queue.shift()!) ?? []) {
        if (seen.has(to)) continue;
        seen.add(to);
        if (isBus(sound, to)) reached.add(to);
        else queue.push(to);
      }
    }
    buses.set(source, reached);
  }
  return buses;
}

/**
 * Whether a wire carries audio: its destination's spec says so, or – a module placed on a scene node is not in the graph's
 * `modules` (a Spatial insert, #478) – its source's outlet does
 */
function audioWire(sound: SoundData, from: SoundPort, to: SoundPort): boolean {
  return (signalAt(sound, to) ?? signalAt(sound, from)) === "audio";
}

/**
 * Every module whose audio runs into a spatial source (#478: a Spatial insert takes any audio in) – the map does not list
 * those as direct: their place in the room is the insert's
 */
export function spatialFeeds(sound: SoundData, sources: Iterable<string>): Set<string> {
  const back = new Map<string, string[]>();
  for (const link of sound.links) {
    if ("event" in link.from) continue;
    const from = resolveSoundPort(link.from, sound.compounds), to = resolveSoundPort(link.to, sound.compounds);
    if (!from || !to || !audioWire(sound, from, to)) continue;
    back.set(to.at, [...back.get(to.at) ?? [], from.at]);
  }
  const feeds = new Set<string>();
  const queue = [...sources];
  while (queue.length) {
    for (const from of back.get(queue.shift()!) ?? []) {
      if (feeds.has(from)) continue;
      feeds.add(from);
      queue.push(from);
    }
  }
  return feeds;
}

/** The buses any spatial source reaches first (`spatialSourceBuses`, merged): the strips with the 3D marker */
export function spatialBuses(sound: SoundData, sources: Iterable<string>): Set<string> {
  return new Set([...spatialSourceBuses(sound, sources).values()].flatMap(buses => [...buses]));
}

/**
 * The strips of a level, in its canvas order (`order`: the sound addresses of the level's cards, left to right): each
 * bus module of the level, each group with a bus of its own (it opens the group), then the level's own bus last – the
 * scene's *Scene* bus, or inside a group the group's own bus. Master is not a strip here: the tray pins it to the right.
 */
export function mixStrips(sound: SoundData | undefined, order: readonly string[], options: {
  inside?: string; scene?: string | null; spatial?: Iterable<string>;
} = {}): MixStrip[] {
  if (!sound) return options.scene ? [{ bus: "page", label: "Scene", word: "bus", spatial: false, own: true }] : [];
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
  if (inside && levelBus) strips.push({ bus: levelBus, select: levelBus, label: levelBus, word: "bus", spatial: carried(levelBus, inside), own: true });
  else if (!inside && options.scene) strips.push({ bus: "page", label: "Scene", word: "bus", spatial: carried("page"), own: true });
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

// ── Slice 2: the strips edit the graph (#435) – every edit is a new SoundData, written through Logic's own path ──

/** A linear gain as the fader and the *gain* readout write it: 0 dB is 1 (the top, M5), `-inf` is silence */
export function gainFromDb(db: number): number {
  if (!Number.isFinite(db)) return db > 0 ? 1 : 0;
  return Math.min(1, +Math.pow(10, db / 20).toFixed(6));
}

/** A typed dB value: a number (a true minus too), or `-inf` for silence; null when it is neither */
export function parseDb(text: string): number | null {
  const t = text.trim().replace(/[−–]/g, "-").replace(/\s*db$/i, "");
  if (/^-\s*inf(inity)?$/i.test(t) || t === "-∞") return -Infinity;
  if (!/^[-+]?(\d+([.,]\d*)?|[.,]\d+)$/.test(t)) return null;
  return Number(t.replace(",", "."));
}

/** The port a strip's *out* leaves from: a group's strip its group's `out`, a bus its own `out`; none for the level's own bus */
export function stripOutlet(strip: MixStrip): SoundPort | undefined {
  if (strip.own) return;
  return { at: strip.enter ?? strip.bus, item: "out" };
}

const sameEnd = (a: SoundPort, b: SoundPort) => a.at === b.at && a.item === b.item;

/** The bus's route: its one plain audio link out of `from` (the first; further audio links from it are sends – Mix B) */
export function mixRoute(sound: SoundData, from: SoundPort): SoundData["links"][number] | undefined {
  return sound.links.find(link => !("event" in link.from) && sameEnd(link.from, from) && link.depth === undefined &&
    signalAt(sound, resolveSoundPort(link.to, sound.compounds) ?? link.to) === "audio");
}

/** Every module inside a group, through nested groups */
function membersOf(sound: SoundData, group: string, seen = new Set<string>()): Set<string> {
  for (const member of sound.compounds?.[group]?.members ?? []) {
    if (seen.has(member)) continue;
    seen.add(member);
    if (sound.compounds?.[member]) membersOf(sound, member, seen);
  }
  return seen;
}

/** Whether wiring `from` into `to` would close an audio loop: `to` already reaches `from` along the audio wires */
export function closesLoop(sound: SoundData, from: SoundPort, to: SoundPort): boolean {
  const next = new Map<string, string[]>();
  for (const link of sound.links) {
    if ("event" in link.from) continue;
    const a = resolveSoundPort(link.from, sound.compounds), b = resolveSoundPort(link.to, sound.compounds);
    if (!a || !b || signalAt(sound, b) !== "audio") continue;
    next.set(a.at, [...next.get(a.at) ?? [], b.at]);
  }
  const source = resolveSoundPort(from, sound.compounds)?.at ?? from.at;
  const own = new Set([source, from.at, ...(sound.compounds?.[from.at] ? membersOf(sound, from.at) : [])]);
  const start = resolveSoundPort(to, sound.compounds)?.at ?? to.at;
  const queue = [start], seen = new Set(queue);
  while (queue.length) {
    const at = queue.shift()!;
    if (own.has(at)) return true;
    for (const to of next.get(at) ?? []) if (!seen.has(to)) { seen.add(to); queue.push(to); }
  }
  return false;
}

export interface MixOut { key: string; label: string; to: SoundPort }

/**
 * Where a strip's bus may go (*out*): Master, the scene's bus (in a scene's graph) and every other strip of the level whose
 * bus would not close a loop – a group by its `in`. The strip's own route comes first when it goes somewhere else.
 */
export function mixOutChoices(sound: SoundData, strip: MixStrip, strips: readonly MixStrip[], options: { scene?: string | null; inside?: string } = {}): MixOut[] {
  const from = stripOutlet(strip);
  if (!from) return [];
  const choices: MixOut[] = [{ key: "master", label: "Master", to: { at: "master", item: "in" } }];
  if (options.scene) choices.push({ key: "page", label: "Scene", to: { at: "page", item: "in" } });
  for (const other of strips) {
    if (other === strip || other.bus === "page") continue;
    const to: SoundPort | undefined = other.enter
      ? (sound.compounds?.[other.enter]?.interface.in ? { at: other.enter, item: "in" } : undefined)
      : { at: other.bus, item: "in" };
    if (to && !closesLoop(sound, from, to)) choices.push({ key: `${to.at}|${to.item}`, label: other.label, to });
  }
  const route = mixRoute(sound, from);
  if (route && !choices.some(choice => sameEnd(choice.to, route.to))) {
    choices.unshift({ key: `${route.to.at}|${route.to.item}`, label: route.to.at, to: route.to });
  }
  return choices;
}

/** The bus's route replaced: its one plain out link now goes to `to` (added when it had none; a duplicate is dropped) */
export function withMixRoute(sound: SoundData, from: SoundPort, to: SoundPort): SoundData {
  const route = mixRoute(sound, from);
  const link = { from, to };
  const exists = sound.links.some(other => other !== route && !("event" in other.from) && sameEnd(other.from, from) && sameEnd(other.to, to));
  if (route) return { ...sound, links: exists ? sound.links.filter(other => other !== route) : sound.links.map(other => other === route ? link : other) };
  return exists ? sound : { ...sound, links: [...sound.links, link] };
}

/** A value of a bus module set (`null`: back to its default, the key removed) */
export function withBusValue(sound: SoundData, bus: string, key: string, value: number | boolean | null): SoundData {
  const module = sound.modules[bus];
  if (module?.module !== "bus") return sound;
  const values = { ...module.values };
  if (value === null) delete values[key];
  else values[key] = value;
  const { values: _old, ...rest } = module;
  return { ...sound, modules: { ...sound.modules, [bus]: Object.keys(values).length ? { ...rest, values } : rest } };
}

/** Whether a wire owns the bus's gain: a control link into its `gain` (M12) */
export function gainDriven(sound: SoundData | undefined, bus: string): boolean {
  return !!sound?.links.some(link => {
    const to = resolveSoundPort(link.to, sound.compounds);
    return to?.at === bus && to.item === "gain";
  });
}

/**
 * A strip's colour (#435 slice 4 – Tilman 2026-11-29: *"no specific bus colors unless they are different types of nodes. I
 * want that to be in sync."*): exactly its card's on the Logic canvas (`boxColour`, the one function both draw from) – the
 * bus's card, a group's card, the scene's bus or Master; undefined (neutral) when the level shows no card for it.
 */
export function stripColour(boxes: readonly Pick<FlowBox, "node" | "stub" | "colour" | "pill">[], address: string): string | undefined {
  const box = boxes.find(box => !box.stub && box.node?.soundAddress === address);
  return box ? boxColour(box) : undefined;
}

/**
 * *+ Bus* (#435): a new `bus` module with a fresh identity on the open level, wired to the level's end – the group's own bus
 * inside a group, the scene's bus in a scene, Master on the experience. `taken` tells a key already used elsewhere.
 */
export function addMixBus(sound: SoundData, id: string, options: {
  scene?: string | null; inside?: string; taken?: (key: string) => boolean;
} = {}): { sound: SoundData; at: string } {
  let at = "bus";
  for (let index = 2; sound.modules[at] || sound.compounds?.[at] || options.taken?.(at); index++) at = `bus-${index}`;
  const { inside } = options;
  const group = inside ? sound.compounds?.[inside] : undefined;
  const end = inside ? ownBus(sound, inside) : undefined;
  const to: SoundPort | undefined = inside ? (end ? { at: end, item: "in" } : undefined) : options.scene ? { at: "page", item: "in" } : { at: "master", item: "in" };
  return { at, sound: {
    ...sound,
    modules: { ...sound.modules, [at]: { id, module: "bus" } },
    links: to ? [...sound.links, { from: { at, item: "out" }, to }] : sound.links,
    ...(inside && group && { compounds: { ...sound.compounds, [inside]: { ...group, members: [...group.members, at] } } }),
  } };
}

/** What a strip's controls show, read from the graph (no state of its own) */
export interface MixStripValues {
  /** A bus module the strip edits (not the scene's bus) */
  controls: boolean;
  gain: number;
  mute: boolean;
  solo: boolean;
  /** The bus's balance (its `pan`, −1 … 1; 0 is centre) – slice 3, M14 */
  pan: number;
  /** A wire owns the gain (M12) */
  driven: boolean;
  outs: MixOut[];
  /** The key of the choice the bus's route takes now */
  route?: string;
  /** The level's own bus: where it goes, fixed */
  fixedOut?: string;
}

export function mixStripValues(sound: SoundData | undefined, strip: MixStrip, strips: readonly MixStrip[],
  options: { scene?: string | null; inside?: string } = {}): MixStripValues {
  const module = sound?.modules[strip.bus];
  const values = module?.module === "bus" ? module.values : undefined;
  const gain = typeof values?.gain === "number" ? values.gain : 1;
  const pan = typeof values?.pan === "number" && Number.isFinite(values.pan) ? Math.max(-1, Math.min(1, values.pan)) : 0;
  const base = { controls: module?.module === "bus", gain, mute: values?.mute === true, solo: values?.solo === true, pan, driven: gainDriven(sound, strip.bus), outs: [] };
  if (strip.own) return { ...base, fixedOut: strip.bus === "page" ? "Master" : options.inside ? `${options.inside} out` : "Master" };
  if (!sound) return base;
  const outs = mixOutChoices(sound, strip, strips, options);
  const from = stripOutlet(strip);
  const route = from && mixRoute(sound, from);
  return { ...base, outs, route: route ? outs.find(choice => choice.to.at === route.to.at && choice.to.item === route.to.item)?.key : undefined };
}

// ── Slice 3: the balance bar (M14, RME TotalMix's letters) – the bus's `pan` shown as whole steps L100 … <C> … R100 ──

/** A balance in whole steps (−100 … 100) as TotalMix reads it: `L20`, `<C>`, `R35` */
export function balanceText(steps: number): string {
  const v = Math.round(steps);
  return v === 0 ? "<C>" : `${v < 0 ? "L" : "R"}${Math.abs(v)}`;
}

/** A typed balance: `L20`, `R35`, `C` (or `<C>`), or a number (−20, 35); null when it is none of these */
export function parseBalance(text: string): number | null {
  const t = text.trim().replace(/[−–]/g, "-").toUpperCase();
  if (t === "C" || t === "<C>") return 0;
  const lettered = /^([LR])\s*(\d+([.,]\d*)?)$/.exec(t);
  if (lettered) return (lettered[1] === "L" ? -1 : 1) * Number(lettered[2].replace(",", "."));
  if (!/^[-+]?(\d+([.,]\d*)?|[.,]\d+)$/.test(t)) return null;
  return Number(t.replace(",", "."));
}

/** What the bar writes for whole steps: the bus's `pan` (−1 … 1), or null at centre (the default, the key removed) */
export function panFromBalance(steps: number): number | null {
  const v = Math.max(-100, Math.min(100, Math.round(steps)));
  return v === 0 ? null : v / 100;
}
