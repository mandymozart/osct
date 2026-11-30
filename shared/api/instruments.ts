import { isObject } from "../guards/primitives";
import { resolveSoundPort, soundModuleSpec, soundProblems } from "../types/sound";
import type { InterfaceItem, SoundData, SoundPort } from "../types/sound";

export interface InstrumentControl {
  label: string;
  target: SoundPort;
  spec: InterfaceItem & { signal: "control"; min: number; max: number; default: number };
}

/** Stored in the instrument asset. The Library's asset ID is the instrument ID. */
export interface InstrumentDefinition {
  name: string;
  graph: SoundData;
  root: string;
  output: string;
  controls: Record<string, InstrumentControl>;
  /** Internal event inlets a public event inlet also fires, e.g. Sama's trigger → filter envelope and LFO reset (#472). */
  triggerTargets?: Record<string, SoundPort[]>;
}

const has = (object: object | undefined, key: string): boolean => !!object && Object.prototype.hasOwnProperty.call(object, key);
export const instrumentKey = (value: string): boolean => /^[A-Za-z0-9_-]{1,96}$/.test(value)
  && !["master", "page", "constructor", "prototype", "__proto__"].includes(value);

function portOf(graph: SoundData, port: SoundPort): { target: SoundPort; spec: InterfaceItem } | undefined {
  const target = resolveSoundPort(port, graph.compounds);
  const module = target && has(graph.modules, target.at) && graph.modules[target.at];
  const spec = module && soundModuleSpec(module.module)?.interface;
  if (target && spec && has(spec, target.item)) return { target, spec: spec[target.item] };
}

/** Check a complete, portable graph against the effective provider Interface. */
export function instrumentProblems(value: unknown, path = "instrument"): string[] {
  if (!isObject(value) || typeof value.name !== "string" || !value.name.trim() || value.name.length > 100) return [`${path}.name: enter a name of 1–100 characters`];
  if (!isObject(value.graph) || !isObject(value.controls) || typeof value.root !== "string" || typeof value.output !== "string") {
    return [`${path}: expected graph, root, output and controls`];
  }
  const invalidGraph = soundProblems(value.graph, `${path}.graph`, { addresses: new Set(), modules: new Map() });
  if (invalidGraph.length) return invalidGraph;
  const graph = value.graph as unknown as SoundData;
  const root = value.root, output = value.output;
  const compounds = graph.compounds ?? {};
  if (!has(compounds, root)) return [`${path}.root: unknown compound ${root}`];
  const reached = new Set<string>();
  const visit = (id: string, at: string): string[] => {
    if (!instrumentKey(id) || reached.has(id)) return [`${at}: invalid, recursive or repeated address ${id}`];
    reached.add(id);
    const group = has(compounds, id) ? compounds[id] : undefined;
    if (group?.instrument) return [`${at}: nested Library instrument reference ${group.instrument.id}`];
    if (group) return group.members.flatMap((member, index) => visit(member, `${path}.graph.compounds.${id}.members[${index}]`));
    if (!has(graph.modules, id)) return [`${at}: ${id} is outside the instrument graph`];
    if (graph.modules[id].module === "video" || graph.modules[id].module === "master") return [`${at}: ${graph.modules[id].module} requires a scene destination or node`];
    return [];
  };
  const issues = visit(root, `${path}.root`);
  if (reached.size !== Object.keys(compounds).length + Object.keys(graph.modules).length) issues.push(`${path}.graph: all modules and compounds must belong to ${root}`);
  graph.links.forEach((link, index) => {
    if ("event" in link.from || !portOf(graph, link.from) || !portOf(graph, link.to)) issues.push(`${path}.graph.links[${index}]: link needs two internal ports`);
  });
  const controls = value.controls;
  const outlets: string[] = [];
  const controlTargets = new Set<string>();
  for (const id of Object.keys(compounds[root].interface)) {
    const port = portOf(graph, { at: root, item: id });
    const key = `${path}.graph.compounds.${root}.interface.${id}`;
    if (!id || !port) { issues.push(`${key}: unresolved public port`); continue; }
    if (port.spec.signal === "audio" && port.spec.direction === "out") outlets.push(id);
  }
  if (outlets.length !== 1 || outlets[0] !== output) issues.push(`${path}.output: choose exactly one public audio output`);
  for (const [id, control] of Object.entries(controls)) {
    const at = `${path}.controls.${id}`;
    const port = portOf(graph, { at: root, item: id });
    if (!isObject(control) || typeof control.label !== "string" || !control.label.trim() || control.label.length > 100) {
      issues.push(`${at}.label: enter a label of 1–100 characters`); continue;
    }
    if (!port || port.spec.signal !== "control" || port.spec.direction === "out" || !isObject(control.target)
      || port.target.at !== control.target.at || port.target.item !== control.target.item) {
      issues.push(`${at}.target: expected the resolved public control inlet`); continue;
    }
    const targetKey = JSON.stringify([port.target.at, port.target.item]);
    if (controlTargets.has(targetKey)) issues.push(`${at}.target: the control inlet already has a public identity`);
    controlTargets.add(targetKey);
    const spec = control.spec;
    if (!isObject(spec) || spec.signal !== "control" || spec.min !== (port.spec.min ?? 0) || spec.max !== (port.spec.max ?? 1)
      || (spec.integer ?? false) !== (port.spec.integer ?? false) || typeof spec.default !== "number" || !Number.isFinite(spec.default)
      || spec.default < Number(spec.min) || spec.default > Number(spec.max) || (spec.integer && !Number.isInteger(spec.default))) {
      issues.push(`${at}.spec: expected the provider's control type and range with a valid default`);
    }
  }
  if (value.triggerTargets !== undefined) {
    if (!isObject(value.triggerTargets)) issues.push(`${path}.triggerTargets: expected event targets by public inlet`);
    else for (const [id, ports] of Object.entries(value.triggerTargets)) {
      const at = `${path}.triggerTargets.${id}`;
      const primary = portOf(graph, { at: root, item: id });
      if (!primary || primary.spec.signal !== "event" || primary.spec.direction === "out" || !Array.isArray(ports) || !ports.length) {
        issues.push(`${at}: expected internal event inlets for a public event inlet`); continue;
      }
      const seen = new Set([JSON.stringify([primary.target.at, primary.target.item])]);
      ports.forEach((port: unknown, index: number) => {
        const target = isObject(port) && typeof port.at === "string" && typeof port.item === "string" && has(graph.modules, port.at)
          ? portOf(graph, { at: port.at, item: port.item }) : undefined;
        const key = target && JSON.stringify([target.target.at, target.target.item]);
        if (!target || !key || seen.has(key) || target.spec.signal !== "event" || target.spec.direction === "out") {
          issues.push(`${at}[${index}]: expected another internal event inlet`);
        }
        if (key) seen.add(key);
      });
    }
  }
  return issues;
}
