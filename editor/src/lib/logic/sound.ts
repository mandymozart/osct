import { resolveSoundPort, soundModuleSpec, type SoundData, type SoundModuleData, type SoundEvent, type SoundLink, type SoundPort } from "@shared/types/sound";
import { numericPassInputs, numericPluginInputs } from "@shared/types/plugin-inputs";
import type { EntityData } from "@shared/types/game-config";
import { soundNodes } from "@engine/scene/sound-nodes";
import type { LogicContent } from "./project";
import type { GraphEdge, GraphNode, PortSpec, View } from "./types";
import { PRESET_INLET } from "@shared/types/sound-presets";

const portKey = (port: SoundPort | SoundEvent) => JSON.stringify("event" in port ? [port.event, port.at] : [port.at, port.item]);

export function projectSound(view: View, content: LogicContent): View {
  const context = view.context;
  const scene = context.level === "scene" || context.level === "entity" ? content.scenes.find(item => item.id === context.scene) : undefined;
  const sound = scene ? scene.sound : content.sound;
  if (!sound) return view;
  const cards = new Map(view.nodes.map(node => [node.id, node]));
  const ports = new Map<string, [string, PortSpec]>();
  const add = (id: string, at: string, module: SoundModuleData, label: string, far = false) => {
    const type = module.module;
    const spec = soundModuleSpec(type);
    if (!spec) return;
    const original = cards.get(id);
    const face = (scene ? scene.canvas : content.canvas)?.faces?.[id]?.node;
    const items = Object.entries(spec.interface).map(([item, definition]): PortSpec => ({
      id: `sound:${item}`, label: item, signal: definition.signal, dir: definition.direction ?? "in",
      many: definition.accepts !== "one", sound: { at, item },
    }));
    items.sort((a,b) => (face?.[a.label]?.order ?? Object.keys(spec.interface).indexOf(a.label)) - (face?.[b.label]?.order ?? Object.keys(spec.interface).indexOf(b.label)));
    cards.set(id, original ? { ...original, soundAddress: at, soundModule: module, face, ports: [...original.ports, ...items] }
      : { id, kind: "node", label, detail: type, ports: items, pick: null, far, soundAddress: at, soundModule: module, face });
    for (const item of items) ports.set(portKey(item.sound!), [id, item]);
  };
  for (const target of scene?.targets ?? []) {
    if (!target.entity) continue;
    for (const node of soundNodes(target.id, target.entity)) {
      const path = node.path ? node.path.split(".").map(Number) : [];
      const id = `node:${target.id}/${node.path}`;
      add(id, node.address, node.module, node.data.name ?? node.module.module);
      const card = cards.get(id);
      if (card && !card.pick) cards.set(id, { ...card, pick: { kind: "node", target: target.id, path } });
    }
  }
  const addPluginInputs = (target: string, node: EntityData, path: number[]) => {
    const params = numericPluginInputs(node,content.plugins);
    const id = "node:" + target + "/" + path.join(".");
    const address = target + (path.length ? "/" + path.join(".") : "");
    if (Object.keys(params).length) {
      const card: GraphNode = cards.get(id) ?? {id,kind:"node",label:node.name ?? node.type,detail:node.type,ports:[],pick:{kind:"node",target,path}};
      const pins = [...card.ports];
      for (const [name,item] of Object.entries(params)) {
        const pinId = "p:" + name, index = pins.findIndex(p=>p.id===pinId);
        const end = {at:address+"@params",item:name};
        const port: PortSpec = { ...pins[index],id:pinId,label:pins[index]?.label ?? name,dir:"in",signal:"control",
          kind:"param",type:{kind:item.integer?"integer":"number",min:item.min!,max:item.max!},sound:end,many:true };
        if (index < 0) pins.push(port); else pins[index] = port;
        ports.set(portKey(end),[id,port]);
      }
      cards.set(id,{...card,ports:pins});
    }
    node.children?.forEach((child,i)=>addPluginInputs(target,child,[...path,i]));
  };
  for (const target of scene?.targets ?? []) if (target.entity) addPluginInputs(target.id,target.entity,[]);
  for (const [at, pass] of numericPassInputs(scene?.passes ?? content.passes, content.plugins)) {
    const id = "sound:" + at;
    const pins = Object.keys(pass.items).map((item): PortSpec => ({
      id: "p:" + item, label: item, signal: "control", dir: "in", many: true, sound: { at, item }
    }));
    cards.set(id, { id, label: pass.type, kind: "node", detail: "Post-processing", pick: null, ports: pins });
    for (const pin of pins) ports.set(portKey(pin.sound!), [id, pin]);
  }
  for (const [id, module] of Object.entries(sound.modules)) if (id !== "master") add(`sound:${id}`, id, module, id);
  if (scene) add("sound:page", "page", { module: "bus" }, scene.label || "Page", true);
  // The graph's own Master (#446): its authored gain and ceiling, else the defaults
  const master = sound.modules.master?.module === "master" ? sound.modules.master : { module: "master" };
  add("sound:master", "master", master, "Master", !!scene);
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
  if (scene) for (const [event, item] of [["targetFound","resume"],["targetLost","hold"]]) {
    if (sound.links.some(link => link.to.at === "page" && link.to.item === item)) continue;
    const id = "sound:default:" + item;
    cards.set(id,{id,kind:"event",label:event,detail:"Tracking",pick:null,ports:[{id:"out",dir:"out",label:event,signal:"event",sound:{event}}]});
    edges.push({id,from:[id,"out"],to:["sound:page","sound:"+item],signal:"event",label:"default",home:null});
  }
  return { ...view, nodes: [...cards.values()], edges: [...view.edges, ...edges] };
}

export function connectSound(sound: SoundData, source: PortSpec, target: PortSpec): SoundData | undefined {
  const to = target.sound;
  if (!source.sound || !to || "event" in to || source.dir !== "out" || target.dir !== "in" || source.signal !== target.signal) return;
  const from = source.sound;
  const link: SoundLink = { from, to, ...(target.signal === "control" ? { depth: 1 } : {}) };
  if (sound.links.some(prior => portKey(prior.from) === portKey(from) && portKey(prior.to) === portKey(to))) return sound;
  if (to.item === PRESET_INLET && sound.compounds?.[to.at]?.instrument) {
    return { ...sound, links: [...sound.links.filter(prior => portKey(prior.to) !== portKey(to)), link] };
  }
  const destination = resolveSoundPort(to, sound.compounds);
  if (!destination) return;
  const links = target.many ? sound.links : sound.links.filter(prior => {
    const end = resolveSoundPort(prior.to, sound.compounds);
    return end?.at !== destination.at || end.item !== destination.item;
  });
  return { ...sound, links: [...links, link] };
}

/** Change one assigned wire's mapping. An absent patch disconnects it. */
export function editSoundLink(sound: SoundData, link: SoundLink, patch?: Partial<Pick<SoundLink, "depth" | "range" | "curve">>): SoundData {
  const links = patch === undefined ? sound.links.filter(item => item !== link)
    : sound.links.map(item => item === link ? { ...item, ...patch } : item);
  return { ...sound, links };
}

/** Editable cards backed by this document's module map. Compound members keep their owning face intact. */
export function graphSoundCard(sound: SoundData | undefined, node: GraphNode | null | undefined) {
  const at = node?.soundAddress;
  if (!sound || !at || !node?.soundModule || node.pick || node.far || node.id !== `sound:${at}` ||
    at === "master" || at === "page" || !Object.hasOwn(sound.modules, at)) return;
  const owner = Object.entries(sound.compounds ?? {}).find(([, group]) =>
    group.members.includes(at) || Object.values(group.interface).some(port => port.at === at));
  return { at, owner: owner?.[0] };
}

export function deleteSoundSelection(sound: SoundData, nodes: readonly GraphNode[], cut: ReadonlySet<SoundLink>) {
  const removed = new Map<string, string>();
  for (const node of nodes) {
    const card = graphSoundCard(sound, node);
    if (card && card.owner === undefined) removed.set(card.at, node.id);
  }
  const links = sound.links.filter(link => !cut.has(link) && !removed.has(link.to.at) &&
    !("item" in link.from && removed.has(link.from.at)));
  if (!removed.size && links.length === sound.links.length) return;
  const modules = { ...sound.modules };
  for (const at of removed.keys()) delete modules[at];
  return { sound: { ...sound, modules, links }, removed };
}
