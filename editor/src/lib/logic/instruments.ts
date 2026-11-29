import { instrumentProblems } from "@shared/api/instruments";
import type { InstrumentDefinition } from "@shared/api/instruments";
import { newBusId, resolveSoundPort, soundModuleSpec } from "@shared/types/sound";
import type { SoundCompound, SoundData, SoundInstrumentBinding, SoundLink, SoundPort } from "@shared/types/sound";
import { soundSetting } from "./sound-face";
import type { LibraryDocumentRef } from "@shared/types/sound-presets";

export type InstrumentRef = { id: string; version: number; sha256?: string | null; ref?: LibraryDocumentRef };
const entries = <T>(record?: Record<string, T>) => Object.entries(record ?? {});
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const portKey = (port: SoundPort) => JSON.stringify([port.at, port.item]);

export function instrumentPorts(sound: SoundData, root: string) {
  return entries(sound.compounds?.[root]?.interface).flatMap(([id, port]) => {
    const target = resolveSoundPort(port, sound.compounds);
    const module = target && sound.modules[target.at];
    const spec = module && soundModuleSpec(module.module)?.interface[target!.item];
    if (!target || !module || !spec) return [];
    return [{ id, port, target, spec, value: soundSetting(module, target.item, spec).value }];
  });
}

/** `address` maps the definition's graph addresses to the placement's. */
function binding(ref: InstrumentRef, definition: InstrumentDefinition, address: (id: string) => string): SoundInstrumentBinding {
  const targets = definition.triggerTargets && Object.fromEntries(entries(definition.triggerTargets)
    .map(([id, ports]) => [id, ports.map(port => ({ at: address(port.at), item: port.item }))]));
  return { id: ref.id, revision: ref.version, ...(ref.sha256 && { sha256: ref.sha256 }), ...(ref.ref && { ref: ref.ref }), name: definition.name, output: definition.output,
    controls: Object.fromEntries(entries(definition.controls).map(([id, control]) => [id, { label: control.label, default: control.spec.default }])),
    ...(targets && { triggerTargets: targets }) };
}

function remapGraph(graph: SoundData, address: (id: string) => string): SoundData {
  const port = (value: SoundPort): SoundPort => ({ ...value, at: address(value.at) });
  return {
    modules: Object.fromEntries(entries(graph.modules).map(([id, module]) => [address(id), copy(module)])),
    compounds: Object.fromEntries(entries(graph.compounds).map(([id, group]) => [address(id), {
      members: group.members.map(address), interface: Object.fromEntries(entries(group.interface).map(([id, value]) => [id, port(value)])),
    }])),
    links: graph.links.map(link => ({ ...copy(link), from: "event" in link.from ? { ...link.from } : port(link.from), to: port(link.to) })),
  };
}

/** Extract the group and prepare a fold of the original placement as one validated operation. */
export function prepareInstrument(sound: SoundData, root: string, name: string, output: string, labels: Record<string, string>, outsidePorts: Iterable<SoundPort> = []) {
  const group = sound.compounds?.[root];
  if (!group) throw new Error(`${root}: choose a woven group`);
  const addresses = new Map<string, string>();
  const modules: SoundData["modules"] = Object.create(null);
  const compounds: Record<string, SoundCompound> = Object.create(null);
  const visit = (id: string, path: string) => {
    if (addresses.has(id)) throw new Error(`${path}: recursive or duplicate member ${id}`);
    const child = sound.compounds?.[id];
    addresses.set(id, id === root ? "root" : `${child ? "group" : "node"}-${addresses.size}`);
    if (child) {
      if (child.instrument) throw new Error(`${path}: ${id} already references Library instrument ${child.instrument.id}`);
      compounds[id] = child;
      child.members.forEach((member, index) => visit(member, `${path}.${id}.members[${index}]`));
    } else if (sound.modules[id] && !["video", "master"].includes(sound.modules[id].module)) modules[id] = sound.modules[id];
    else throw new Error(`${path}: ${id} depends on a scene node or destination`);
  };
  visit(root, "compounds");
  const candidates = new Map(instrumentPorts(sound, root).map(port => [port.id, port]));
  for (const id of Object.keys(group.interface)) {
    if (!candidates.has(id)) throw new Error(`compounds.${root}.interface.${id}: unresolved port or missing sound provider`);
  }
  const chosen = candidates.get(output);
  if (chosen?.spec.signal !== "audio" || chosen.spec.direction !== "out") throw new Error("Choose one public audio output.");
  for (const id of Object.keys(labels)) {
    const candidate = candidates.get(id);
    if (candidate?.spec.signal !== "control" || candidate.spec.direction === "out") throw new Error(`controls.${id}: choose a control inlet`);
  }
  const publicPorts = new Map([...candidates].filter(([id, { spec }]) => id === output || Object.hasOwn(labels, id)
    || (spec.signal === "event" && spec.direction !== "out")));
  const endpoint = (port: SoundPort, at: string) => {
    const end = resolveSoundPort(port, sound.compounds);
    if (!end) throw new Error(`${at}: unresolved compound port ${port.at}.${port.item}`);
    return end;
  };
  const aliasFor = (port: SoundPort, path: string): SoundPort => {
    const key = portKey(endpoint(port, path));
    const same = ([, candidate]: [string, NonNullable<ReturnType<typeof candidates.get>>]) => portKey(candidate.target) === key;
    const selected = [...publicPorts].find(same);
    if (selected) return { at: root, item: selected[0] };
    const other = [...candidates].find(same);
    if (other && (other[1].spec.signal === "audio" && other[1].spec.direction !== "out"
      || other[1].spec.signal === "control" && other[1].spec.direction === "out")) {
      publicPorts.set(...other);
      return { at: root, item: other[0] };
    }
    throw new Error(`${path}: ${port.at}.${port.item} leaves the group. Expose its control or choose its audio output to keep the link.`);
  };
  const internal: SoundLink[] = [];
  const scenePorts = new Set(Array.from(outsidePorts, portKey));
  const known = (port: SoundPort, path: string) => {
    const module = sound.modules[port.at]?.module ?? (port.at === "page" ? "bus" : port.at === "master" ? "master" : undefined);
    if (scenePorts.has(portKey(port)) || (module && Object.hasOwn(soundModuleSpec(module)?.interface ?? {}, port.item))) return;
    throw new Error(`${path}: unresolved scene dependency ${port.at}.${port.item}`);
  };
  const links = sound.links.map((link, index) => {
    const path = `links[${index}]`;
    const from = "event" in link.from ? undefined : endpoint(link.from, `${path}.from`);
    const to = endpoint(link.to, `${path}.to`);
    const insideFrom = !!from && addresses.has(from.at), insideTo = addresses.has(to.at);
    if (insideFrom && insideTo) {
      internal.push({ ...link, from: link.from.at === root ? from! : link.from, to: link.to.at === root ? to : link.to });
      return internal.at(-1)!;
    }
    if (insideFrom) {
      known(to, `${path}.to`);
      return { ...link, from: aliasFor(link.from as SoundPort, `${path}.from`) };
    }
    if (insideTo) {
      if (from) known(from, `${path}.from`);
      return { ...link, to: aliasFor(link.to, `${path}.to`) };
    }
    return link;
  });
  const draftCompounds = { ...sound.compounds };
  for (const [id, parent] of entries(sound.compounds)) if (parent.members.includes(root)) {
    draftCompounds[id] = { ...parent, interface: Object.fromEntries(entries(parent.interface).map(([key, port]) =>
      [key, port.at === root ? aliasFor(port, `compounds.${id}.interface.${key}`) : port])) };
  }
  compounds[root] = { ...group, interface: Object.fromEntries([...publicPorts].map(([id, entry]) => [id, entry.port])) };
  const address = (id: string) => {
    const result = addresses.get(id);
    if (!result) throw new Error(`graph: ${id} is outside the selected group`);
    return result;
  };
  const graph = remapGraph({ modules, compounds, links: internal }, address);
  const definition: InstrumentDefinition = { name: name.trim(), graph, root: "root", output,
    controls: Object.fromEntries(entries(labels).map(([id, label]) => {
      const { target, spec, value } = candidates.get(id)!;
      return [id, { label: label.trim(), target: { ...target, at: address(target.at) },
        spec: { ...spec, defaultFrom: undefined, signal: "control", min: spec.min ?? 0, max: spec.max ?? 1, default: value } }];
    })) };
  const [problem] = instrumentProblems(definition);
  if (problem) throw new Error(problem);
  return { definition, fold: (ref: InstrumentRef): SoundData => ({ ...sound, links, compounds: {
    ...draftCompounds, [root]: { ...compounds[root], instrument: binding(ref, definition, id => [...addresses].find(([, local]) => local === id)?.[0] ?? id) },
  } }) };
}

/** Each materialization shares the definition ID, while every graph address and setting belongs to the placement. */
export function placeInstrument(sound: SoundData, ref: InstrumentRef, definition: InstrumentDefinition, reserved: Iterable<string> = [], parent?: string) {
  const [problem] = instrumentProblems(definition);
  if (problem) throw new Error(problem);
  const used = new Set([...Object.keys(sound.modules), ...Object.keys(sound.compounds ?? {}), ...reserved]);
  let root = `instrument-${crypto.randomUUID()}`;
  while ([...used].some(id => id === root || id.startsWith(`${root}~`))) root = `instrument-${crypto.randomUUID()}`;
  const translated = remapGraph(definition.graph, id => id === definition.root ? root : `${root}~${id}`);
  const compounds = { ...sound.compounds, ...translated.compounds };
  compounds[root].instrument = binding(ref, definition, id => id === definition.root ? root : `${root}~${id}`);
  // Every placement's buses are buses of their own (#435): a fresh identity each, never the definition's
  for (const module of Object.values(translated.modules)) if (module.module === "bus" && module.id !== undefined) module.id = newBusId();
  for (const control of Object.values(definition.controls)) {
    const module = translated.modules[`${root}~${control.target.at}`];
    module.values = { ...module.values, [control.target.item]: control.spec.default };
  }
  if (parent) {
    const ancestor = sound.compounds?.[parent];
    if (!ancestor || ancestor.instrument) throw new Error(`compounds.${parent}: choose an ordinary compound to hold the placement`);
    compounds[parent] = { ...ancestor, members: [...ancestor.members, root] };
  }
  return { at: root, sound: { modules: { ...sound.modules, ...translated.modules }, compounds, links: [...sound.links, ...translated.links] } };
}

export function setInstrumentValue(sound: SoundData, at: string, id: string, value: number | null): SoundData | undefined {
  const group = sound.compounds?.[at], instrument = group?.instrument, control = instrument?.controls[id];
  const end = control && resolveSoundPort({ at, item: id }, sound.compounds);
  const module = end && sound.modules[end.at];
  if (!instrument || !group || !control || !end || !module) return;
  if (instrument.preset) return;
  const spec = soundModuleSpec(module.module)?.interface[end.item];
  if (value !== null && (!spec || !Number.isFinite(value) || value < (spec.min ?? 0) || value > (spec.max ?? 1)
    || spec.integer && !Number.isInteger(value))) return;
  const values = { ...instrument.values };
  if (value === null) delete values[id];
  else values[id] = value;
  return { ...sound, compounds: { ...sound.compounds, [at]: { ...group, instrument: { ...instrument, values } } },
    modules: { ...sound.modules, [end.at]: { ...module, values: { ...module.values, [end.item]: value ?? control.default } } } };
}
