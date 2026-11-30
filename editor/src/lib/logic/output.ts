/**
 * The experience's **Output** (#446, #373 §9c/§15): the one card at the right edge of the experience's top Logic level and
 * the face it opens. Nothing here keeps state of its own – it is a projection of the experience's sound graph:
 *
 * - **The card** (`outputCard`) is the graph's Master (`master`, `SOUND_MODULES.master`) drawn as the Output: one named
 *   inlet per actual bus of the graph plus *direct* (the legacy `master.in`), the master *gain*, the limiter's *ceiling*
 *   (#442), an L/R meter after the limiter and the Headphones state. A bus inlet's port is keyed by the bus's stable `id`
 *   (#435, `output:<id>`), never by its name, so a rename keeps its inlet and a removed bus takes only its own; a bus
 *   without an `id` (older content) is keyed by its module key. The data does not change shape: a bus still routes to
 *   `master.in`, and the card shows that wire at the bus's own inlet. A wire from somewhere else into a bus's inlet enters
 *   that bus (`<bus>.in`, resolved from the id when it is written); into *direct* it runs straight into Master.
 * - **The face** (`outputFaceView`, the level `?logic=experience/module/master`): the real bus graph – every bus of the
 *   experience, the followers it feeds and the VCAs they drive (where authored), the sources wired straight into Master –
 *   then Master, the limiter and the device out, which carries the Headphones switch. The Mix panel is its strip view.
 *
 * The Headphones / Speakers mode is the listener's: the editor's per-person preview setting (`PreviewSettings.headphones`),
 * the reader's own setting – never written into the experience.
 */
import { resolveSoundPort, type SoundData, type SoundModuleData, type SoundPort } from "@shared/types/sound";
import { closesLoop, withMixRoute } from "./mix";
import type { GraphEdge, GraphNode, PortSpec, View } from "./types";

/** The Output's module address: the graph's Master */
export const OUTPUT = "master";
/** The card of the Output on the experience's top level */
export const OUTPUT_CARD = "sound:master";
/** The face's own boxes: the limiter after Master and the device out */
export const LIMITER_CARD = "output:limiter";
export const DEVICE_CARD = "output:device";
const INLET = "output:";

export type OutputMode = "speakers" | "headphones";

/** One named inlet of the Output: a bus of the graph */
export interface OutputInlet {
  /** The port's id on the card: `output:<bus id>` */
  port: string;
  /** The bus's stable identity (its key for a bus without one) */
  id: string;
  /** The bus's module key now */
  bus: string;
}

const isBus = (module: SoundModuleData | undefined) => module?.module === "bus";

/** Every bus of the graph, in its modules' order: one inlet each */
export function outputInlets(sound: SoundData | undefined): OutputInlet[] {
  return Object.entries(sound?.modules ?? {}).flatMap(([bus, module]) => {
    if (!isBus(module)) return [];
    const id = typeof module.id === "string" && module.id ? module.id : bus;
    return [{ port: INLET + id, id, bus }];
  });
}

/** The bus a card port stands for (`output:<id>`), looked up by id now – a renamed bus is still found, a removed one not */
export function inletBus(sound: SoundData | undefined, port: string): string | undefined {
  if (!port.startsWith(INLET)) return;
  const id = port.slice(INLET.length);
  return outputInlets(sound).find(inlet => inlet.id === id)?.bus;
}

/** The bus a wire into `master.in` comes from (through group borders), if it comes from a bus's `out` */
function routeBus(sound: SoundData, from: SoundPort): string | undefined {
  const end = resolveSoundPort(from, sound.compounds);
  return end && end.item === "out" && isBus(sound.modules[end.at]) ? end.at : undefined;
}

/** The card port a wire into Master is drawn at: its bus's inlet, else *direct* */
export function outputPortOf(sound: SoundData, from: SoundPort): string {
  const bus = routeBus(sound, from);
  return bus ? outputInlets(sound).find(inlet => inlet.bus === bus)!.port : "sound:in";
}

/**
 * Wire an audio outlet into a named inlet of the Output: the bus's own `out` becomes its route to Master (its one plain
 * route, as the Mix's *out* writes it – sends stay); any other outlet enters the bus (`<bus>.in`). Undefined when the
 * inlet's bus is gone or the wire would close a loop.
 */
export function connectOutput(sound: SoundData, from: SoundPort, port: string): SoundData | undefined {
  const bus = inletBus(sound, port);
  if (!bus) return;
  if (routeBus(sound, from) === bus) return withMixRoute(sound, from, { at: OUTPUT, item: "in" });
  const to = { at: bus, item: "in" };
  if (closesLoop(sound, from, to)) return;
  const same = (a: SoundPort, b: SoundPort) => a.at === b.at && a.item === b.item;
  if (sound.links.some(link => !("event" in link.from) && same(link.from, from) && same(link.to, to))) return sound;
  return { ...sound, links: [...sound.links, { from, to }] };
}

/** A value of the graph's Master set (`null`: back to its default): the master gain or the limiter's ceiling */
export function withOutputValue(sound: SoundData, key: "gain" | "ceiling", value: number | null): SoundData {
  const module = sound.modules[OUTPUT]?.module === "master" ? sound.modules[OUTPUT] : { module: "master" };
  const values = { ...module.values };
  if (value === null) delete values[key];
  else values[key] = key === "ceiling" ? Math.min(0, Math.max(-24, value)) : Math.min(1, Math.max(0, value));
  const { values: _old, ...rest } = module;
  return { ...sound, modules: { ...sound.modules, [OUTPUT]: Object.keys(values).length ? { ...rest, values } : rest } };
}

const modeWord = (mode: OutputMode) => (mode === "headphones" ? "Headphones" : "Speakers");

/** The Output card's ports: direct, a named inlet per bus, then Master's own controls (gain, ceiling) */
function outputPorts(card: GraphNode, sound: SoundData): PortSpec[] {
  const direct = card.ports.find(port => port.id === "sound:in");
  const inlets = outputInlets(sound).map((inlet): PortSpec => ({
    id: inlet.port, label: inlet.bus, signal: "audio", dir: "in", many: true, detail: "a bus – its route to the Output",
  }));
  return [
    ...(direct ? [{ ...direct, label: "direct", detail: "straight into Master (master.in)" }] : []),
    ...inlets,
    ...card.ports.filter(port => port.id !== "sound:in"),
  ];
}

/** Master's wires drawn at the Output's named inlets: a bus's route at its own inlet, the rest at *direct* */
function outputEdges(edges: readonly GraphEdge[], sound: SoundData, card = OUTPUT_CARD): GraphEdge[] {
  return edges.map(edge => {
    if (edge.to[0] !== card || edge.to[1] !== "sound:in" || !edge.sound || "event" in edge.sound.from) return edge;
    const port = outputPortOf(sound, edge.sound.from);
    return port === "sound:in" ? edge : { ...edge, to: [card, port] };
  });
}

/**
 * The experience's top level with its Master drawn as the Output (#446): named inlets, the meter and the mode rows; the
 * card is pinned to the level's right edge (`GraphNode.output`, `flow.ts`). Other levels are left as they are.
 */
export function outputCard(view: View, sound: SoundData | undefined, mode: OutputMode): View {
  if (view.context.level !== "experience" || !sound) return view;
  const card = view.nodes.find(node => node.id === OUTPUT_CARD);
  if (!card) return view;
  const output: GraphNode = {
    ...card, label: "Output", detail: "output", ports: outputPorts(card, sound), output: "card",
    rows: [{ id: "meter", names: ["L R after the limiter"] }, { id: "mode", names: [modeWord(mode)] }],
  };
  return { ...view, nodes: view.nodes.map(node => (node === card ? output : node)), edges: outputEdges(view.edges, sound) };
}

/**
 * The Output face (#446): the real bus graph and the final chain. `view` is the experience's projected level (every
 * module card, before groups fold them – a bus inside a group is a bus of the output's graph too).
 */
export function outputFaceView(view: View, sound: SoundData, mode: OutputMode, ceiling: number): View {
  const cards = new Map(view.nodes.filter(node => node.soundAddress).map(node => [node.soundAddress!, node]));
  const keep = new Set<string>();
  const audio = sound.links.filter(link => !("event" in link.from));
  const ends = audio.map(link => ({ link, from: resolveSoundPort(link.from as SoundPort, sound.compounds), to: resolveSoundPort(link.to, sound.compounds) }));
  for (const [at, module] of Object.entries(sound.modules)) if (isBus(module)) keep.add(at);
  // What a bus feeds besides buses: its followers, and the VCAs a follower drives (follower → VCA, where authored)
  const followers = new Set<string>();
  for (const { from, to } of ends) {
    if (!from || !to || !keep.has(from.at)) continue;
    const type = sound.modules[to.at]?.module;
    if (type === "follower") followers.add(to.at);
    if (type === "vca") keep.add(to.at);
  }
  for (const at of followers) keep.add(at);
  for (const { from, to } of ends) if (from && to && followers.has(from.at) && sound.modules[to.at]?.module === "vca") keep.add(to.at);
  // The sources wired straight into Master: what the *direct* inlet carries
  for (const { from, to } of ends) if (from && to?.at === OUTPUT && to.item === "in" && !routeBus(sound, from)) keep.add(from.at);
  const master = cards.get(OUTPUT);
  const nodes: GraphNode[] = [...keep].flatMap(at => {
    const card = cards.get(at);
    return card ? [{ ...card, far: false }] : [];
  });
  const masterCard: GraphNode | undefined = master && {
    ...master, label: "Master", detail: "master", far: false, output: "master",
    ports: [...outputPorts(master, sound), { id: "output:out", label: "", signal: "audio", dir: "out" }],
    rows: [{ id: "meter", names: ["L R after the limiter"] }],
  };
  const limiter: GraphNode = {
    id: LIMITER_CARD, kind: "node", label: "Limiter", detail: "limiter", pick: null, output: "limiter",
    ports: [{ id: "in", label: "", signal: "audio", dir: "in" }, { id: "out", label: "", signal: "audio", dir: "out" }],
    rows: [{ id: "ceiling", names: [`${ceiling.toFixed(1)} dB – shared, one per output`] }],
  };
  const device: GraphNode = {
    id: DEVICE_CARD, kind: "node", label: "Device out", detail: "output", pick: null, output: "device",
    ports: [{ id: "in", label: "", signal: "audio", dir: "in" }],
    rows: [{ id: "mode", names: [modeWord(mode)] }],
  };
  const shown = new Set([...nodes.map(node => node.id), ...(masterCard ? [masterCard.id] : [])]);
  const edges: GraphEdge[] = outputEdges(view.edges.filter(edge => edge.sound && shown.has(edge.from[0]) && shown.has(edge.to[0])), sound);
  if (masterCard) edges.push(
    { id: "output:chain:limiter", from: [masterCard.id, "output:out"], to: [LIMITER_CARD, "in"], signal: "audio", label: "", home: null },
    { id: "output:chain:device", from: [LIMITER_CARD, "out"], to: [DEVICE_CARD, "in"], signal: "audio", label: "", home: null },
  );
  return {
    ...view, nodes: [...nodes, ...(masterCard ? [masterCard] : []), limiter, device], edges, stubs: [], refs: [],
  };
}
