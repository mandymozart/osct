import { soundModuleSpec, type SoundData, type SoundEvent, type SoundLink, type SoundPort } from "@shared/types/sound";
import { soundNodes } from "@engine/scene/sound-nodes";
import type { LogicContent } from "./project";
import type { GraphEdge, GraphNode, PortSpec, View } from "./types";

const portKey = (port: SoundPort | SoundEvent) => JSON.stringify("event" in port ? [port.event, port.at] : [port.at, port.item]);

export function projectSound(view: View, content: LogicContent): View {
  const context = view.context;
  const scene = context.level === "scene" || context.level === "entity" ? content.scenes.find(item => item.id === context.scene) : undefined;
  const sound = scene ? scene.sound : content.sound;
  if (!sound) return view;
  const cards = new Map(view.nodes.map(node => [node.id, node]));
  const ports = new Map<string, [string, PortSpec]>();
  const add = (id: string, at: string, type: string, label: string, far = false) => {
    const spec = soundModuleSpec(type);
    if (!spec) return;
    const original = cards.get(id);
    const items = Object.entries(spec.interface).map(([item, definition]): PortSpec => ({
      id: `sound:${item}`, label: item, signal: definition.signal, dir: definition.direction ?? "in",
      many: definition.accepts !== "one", sound: { at, item },
    }));
    cards.set(id, original ? { ...original, ports: [...original.ports, ...items] }
      : { id, kind: "node", label, detail: type, ports: items, pick: null, far, soundAddress: at });
    for (const item of items) ports.set(portKey(item.sound!), [id, item]);
  };
  for (const target of scene?.targets ?? []) {
    if (!target.entity) continue;
    for (const node of soundNodes(target.id, target.entity)) {
      const path = node.path ? node.path.split(".").map(Number) : [];
      const id = `node:${target.id}/${node.path}`;
      add(id, node.address, node.module.module, node.data.name ?? node.module.module);
      const card = cards.get(id);
      if (card && !card.pick) cards.set(id, { ...card, pick: { kind: "node", target: target.id, path } });
    }
  }
  for (const [id, module] of Object.entries(sound.modules)) add(`sound:${id}`, id, module.module, id);
  if (scene) add("sound:page", "page", "bus", scene.label || "Page", true);
  add("sound:master", "master", "master", "Master", !!scene);
  const edges: GraphEdge[] = [];
  sound.links.forEach((link, index) => {
    const key = portKey(link.from);
    if ("event" in link.from && !ports.has(key)) {
      const id = `sound:event:${key}`;
      const port: PortSpec = { id: "out", label: link.from.event, signal: "event", dir: "out", sound: link.from };
      const detail = link.from.at ?? "";
      ports.set(key, [id, port]);
      cards.set(id, { id, label: link.from.event, kind: "event", detail, ports: [port], pick: null });
    }
    const from = ports.get(key);
    const to = ports.get(portKey(link.to));
    if (!from || !to) return;
    edges.push({
      id: `sound:link:${index}`, from: [from[0], from[1].id], to: [to[0], to[1].id],
      signal: to[1].signal, label: to[1].signal === "control" ? String(link.depth ?? 1) : "",
      home: null, sound: link,
    });
  });
  return { ...view, nodes: [...cards.values()], edges: [...view.edges, ...edges] };
}

export function connectSound(sound: SoundData, source: PortSpec, target: PortSpec): SoundData | undefined {
  const to = target.sound;
  if (!source.sound || !to || "event" in to || source.dir !== "out" || target.dir !== "in" || source.signal !== target.signal) return;
  const from = source.sound;
  const link: SoundLink = { from, to, ...(target.signal === "control" ? { depth: 1 } : {}) };
  if (sound.links.some(prior => portKey(prior.from) === portKey(from) && portKey(prior.to) === portKey(to))) return sound;
  const links = target.many ? sound.links : sound.links.filter(prior => portKey(prior.to) !== portKey(to));
  return { ...sound, links: [...links, link] };
}
