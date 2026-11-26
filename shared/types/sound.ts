import { isObject } from "../guards/primitives";

export type SoundSignal = "control" | "audio" | "event";
export interface InterfaceItem {
  signal: SoundSignal;
  direction?: "in" | "out";
  min?: number;
  max?: number;
  default?: number;
  unit?: string;
  accepts?: "one" | "many";
}
export interface SoundModuleSpec {
  description: string;
  interface: Record<string, InterfaceItem>;
}
export interface SoundPore {
  item: string;
  meshes?: string[];
  point?: [number, number, number];
  normal?: [number, number, number];
  radius?: number;
}
export interface SoundModuleData {
  module: string;
  values?: Record<string, number | string | boolean>;
}
export interface SoundComponentData extends SoundModuleData {
  type: "sound";
  body?: { pores: SoundPore[] };
}
export interface SoundPort { at: string; item: string }
export interface SoundEvent { event: string; at?: string }
export interface SoundLink {
  from: SoundPort | SoundEvent;
  to: SoundPort;
  depth?: number;
}
export interface SoundData {
  modules: Record<string, SoundModuleData>;
  links: SoundLink[];
}

const control = (min: number, max: number, fallback: number, unit?: string): InterfaceItem =>
  ({ signal: "control", min, max, default: fallback, unit });
const event: InterfaceItem = { signal: "event" };
const input: InterfaceItem = { signal: "audio" };
const output: InterfaceItem = { signal: "audio", direction: "out" };
const numberOutput: InterfaceItem = { signal: "control", direction: "out" };

export const SOUND_MODULES: Readonly<Record<string, SoundModuleSpec>> = {
  lfo: { description: "Low-frequency oscillator", interface: {
    freq: control(.05, 4, .6, "Hz"), amp: control(0, 1, .6), phase: control(0, 1, 0),
    offset: control(-1, 1, 0), rate: control(.05, 4, .6, "Hz"), out: numberOutput,
  } },
  sampler: { description: "Plays a sample on each trigger", interface: {
    pitch: control(-24, 24, 0, "st"), start: control(0, 1, 0), length: control(.05, 4, 1.8, "s"),
    pan: control(-1, 1, 0), volume: control(0, 1, .7), attack: control(.002, 1, .01, "s"),
    release: control(.01, 2, .15, "s"), trigger: event, reverse: event, out: output,
  } },
  video: { description: "Audio from a video node", interface: { out: output } },
  follower: { description: "Follows the incoming audio level", interface: {
    in: input, attack: control(.002, 1, .02, "s"), release: control(.01, 2, .15, "s"), out: numberOutput,
  } },
  vca: { description: "Controls the gain of incoming audio", interface: {
    in: input, gain: control(0, 1, 1), out: output,
  } },
  bus: { description: "Mixes incoming audio and holds playback", interface: {
    in: input, gain: control(0, 1, 1), hold: event, resume: event, out: output,
  } },
  master: { description: "Experience output with limiting", interface: {
    in: input, gain: control(0, 1, 1),
  } },
};

export const soundModuleSpec = (type: string): SoundModuleSpec | undefined =>
  Object.prototype.hasOwnProperty.call(SOUND_MODULES, type) ? SOUND_MODULES[type] : undefined;
const text = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const vector = (value: unknown): boolean => Array.isArray(value) && value.length === 3 && value.every(finite);
const itemSpec = (spec: SoundModuleSpec | undefined, item: string): InterfaceItem | undefined =>
  spec && Object.prototype.hasOwnProperty.call(spec.interface, item) ? spec.interface[item] : undefined;

export function soundModuleProblems(value: unknown, at: string, meshes?: ReadonlySet<string>): string[] {
  if (!isObject(value) || !text(value.module)) return [`${at}.module: expected a module type`];
  const spec = soundModuleSpec(value.module);
  if (!spec) return [`${at}.module: unknown sound module "${value.module}"`];
  const problems: string[] = [];
  if (value.values !== undefined) {
    if (!isObject(value.values)) problems.push(`${at}.values: expected an object`);
    else for (const [name, setting] of Object.entries(value.values)) {
      const item = itemSpec(spec, name);
      if (value.module === "sampler" && name === "sample" && text(setting)) continue;
      if (value.module === "lfo" && name === "wave" && ["sine", "square", "saw", "random"].includes(String(setting))) continue;
      if (value.module === "lfo" && name === "invert" && typeof setting === "boolean") continue;
      if (item?.signal !== "control" || item.direction === "out") problems.push(`${at}.values.${name}: unknown setting`);
      else if (!finite(setting) || setting < item.min! || setting > item.max!) {
        problems.push(`${at}.values.${name}: expected a number from ${item.min} to ${item.max}`);
      }
    }
  }
  if (value.body === undefined) return problems;
  if (value.type !== "sound" || !isObject(value.body) || !Array.isArray(value.body.pores)) {
    return [...problems, `${at}.body: expected node sound component pores`];
  }
  value.body.pores.forEach((pore: unknown, index: number) => {
    const path = `${at}.body.pores[${index}]`;
    if (!isObject(pore) || !text(pore.item) || itemSpec(spec, pore.item)?.signal !== "event") {
      problems.push(`${path}.item: expected an event item`);
      return;
    }
    if (pore.meshes !== undefined) {
      if (!Array.isArray(pore.meshes) || !pore.meshes.length || !pore.meshes.every(text)) {
        problems.push(`${path}.meshes: expected a list of mesh names`);
      } else if (meshes) {
        for (const name of new Set<string>(pore.meshes)) if (!meshes.has(name)) {
          problems.push(`${path}.meshes: unknown mesh "${name}"`);
        }
      }
    }
    if ((pore.meshes === undefined || pore.point !== undefined) && !vector(pore.point)) problems.push(`${path}.point: expected a 3D point`);
    if (pore.normal !== undefined && !vector(pore.normal)) problems.push(`${path}.normal: expected a 3D vector`);
    if ((pore.meshes === undefined || pore.radius !== undefined) && (!finite(pore.radius) || pore.radius <= 0)) {
      problems.push(`${path}.radius: expected a positive radius`);
    }
  });
  return problems;
}

export interface SoundNodes {
  modules: ReadonlyMap<string, string>;
  addresses: ReadonlySet<string>;
}

export function soundProblems(value: unknown, at: string, nodes?: SoundNodes): string[] {
  if (!isObject(value)) return [`${at}: expected { modules, links }`];
  const problems: string[] = [];
  const modules = new Map(nodes?.modules);
  modules.set("master", "master");
  modules.set("page", "bus");
  if (!isObject(value.modules)) problems.push(`${at}.modules: expected an object`);
  else for (const [id, module] of Object.entries(value.modules)) {
    const path = `${at}.modules.${id}`;
    if (!id || modules.has(id) || nodes?.addresses.has(id)) problems.push(`${path}: duplicate or reserved module address`);
    else if (isObject(module) && text(module.module)) modules.set(id, module.module);
    problems.push(...soundModuleProblems(module, path));
  }
  if (!Array.isArray(value.links)) return [...problems, `${at}.links: expected a list`];
  const incoming = new Set<string>();
  const resolve = (end: unknown, path: string, direction: "in" | "out"): InterfaceItem | undefined => {
    if (!isObject(end) || !text(end.at) || !text(end.item)) {
      problems.push(`${path}: expected { at, item }`);
      return;
    }
    const type = modules.get(end.at);
    if (!type) {
      if (nodes) problems.push(`${path}.at: unknown sound module "${end.at}"`);
      return;
    }
    const spec = soundModuleSpec(type);
    if (!spec) return;
    const item = itemSpec(spec, end.item);
    if (!item || (item.direction ?? "in") !== direction) problems.push(`${path}.item: unknown ${direction} item "${end.item}"`);
    else return item;
  };
  value.links.forEach((link, index) => {
    const path = `${at}.links[${index}]`;
    if (!isObject(link)) {
      problems.push(`${path}: expected { from, to, depth? }`);
      return;
    }
    let source: InterfaceItem | undefined;
    if (isObject(link.from) && "event" in link.from) {
      if (!text(link.from.event)) problems.push(`${path}.from.event: expected an event name`);
      else source = event;
      if (link.from.at !== undefined && (!text(link.from.at) || (nodes && !nodes.addresses.has(link.from.at)))) {
        problems.push(`${path}.from.at: unknown event node`);
      }
    } else source = resolve(link.from, `${path}.from`, "out");
    const target = resolve(link.to, `${path}.to`, "in");
    if (source && target && source.signal !== target.signal) problems.push(`${path}: signals must match`);
    if (link.depth !== undefined && (!finite(link.depth) || Math.abs(link.depth) > 1 || (target && target.signal !== "control"))) {
      problems.push(`${path}.depth: expected control depth from -1 to 1`);
    }
    if (target?.accepts === "one" && isObject(link.to)) {
      const key = JSON.stringify([link.to.at, link.to.item]);
      if (incoming.has(key)) problems.push(`${path}.to: item accepts one link`);
      incoming.add(key);
    }
  });
  return problems;
}
