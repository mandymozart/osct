import { soundModuleSpec, resolveSoundPort, type SoundCompound, type SoundData, type SoundPort } from "@shared/types/sound";
import { soundKnobSetting } from "./sound-face";
import { PRESET_INLET } from "@shared/types/sound-presets";
import type { GraphEdge, GraphNode, PortSpec, View } from "./types";

/** Keep the model-node addresses intact. Crossing links use the compound's public interface. */
export function wrapSound(sound: SoundData, cards: GraphNode[], parent?: string): { sound: SoundData; id: string } | undefined {
  const selected = cards.filter(n => n.soundAddress && !n.far && !["master","page"].includes(n.soundAddress));
  if (!selected.length) return;
  const members = selected.map(n => n.soundAddress!);
  const owners = Object.entries(sound.compounds ?? {});
  if (members.some(m => owners.find(([,g]) => g.members.includes(m))?.[0] !== parent)) return;
  let id = "module";
  for (let n=2; sound.compounds?.[id] || sound.modules[id] || members.includes(id); n++) id = "module-" + n;
  const ports: SoundCompound["interface"] = Object.create(null);
  const names = new Map<string,string>();
  for (const card of selected) for (const pin of card.ports) {
    if (!pin.sound || !("item" in pin.sound) || pin.sound.at !== card.soundAddress || pin.sound.item === PRESET_INLET) continue;
    const port = pin.sound;
    const stem = port.item;
    let name = stem;
    for (let i=2; Object.prototype.hasOwnProperty.call(ports,name); i++) name = stem + "-" + i;
    ports[name] = port;
    names.set(JSON.stringify([port.at,port.item]),name);
  }
  const outside = (port: SoundPort): SoundPort => {
    const item = names.get(JSON.stringify([port.at,port.item]));
    return item ? {at:id,item} : port;
  };
  const links = sound.links.map(link => {
    const src = "item" in link.from && members.includes(link.from.at);
    const dst = members.includes(link.to.at);
    if (src === dst) return link;
    return { ...link, from:src && "item" in link.from ? outside(link.from) : link.from, to:dst ? outside(link.to) : link.to };
  });
  const groups = { ...sound.compounds,[id]:{ members,interface:ports } };
  if (parent) groups[parent] = {
    members:[...groups[parent].members.filter(m => !members.includes(m)),id],
    interface:Object.fromEntries(Object.entries(groups[parent].interface).map(([k,p])=>[k,outside(p)])),
  };
  return { id, sound:{ ...sound,links,compounds:groups } };
}

export function compoundView(view: View, sound: SoundData, inside?: string): View {
  const groups = sound.compounds;
  if (!groups || !Object.keys(groups).length) return view;
  const key = (p: SoundPort | {event:string;at?:string}) => JSON.stringify("item" in p ? [p.at,p.item] : [p.event,p.at,null]);
  const cards = [...view.nodes];
  const original = new Map(cards.filter(n => n.soundAddress).map(n => [n.soundAddress!,n]));
  const parent = new Map(Object.entries(groups).flatMap(([id,g]) => g.members.map(m => [m,id] as const)));
  const memberPort = (port: SoundPort) => {
    const end = resolveSoundPort(port,groups);
    return end && original.get(end.at)?.ports.find(p => p.sound && "item" in p.sound && p.sound.item === end.item);
  };
  // Plugin inlets already have a public runtime address. Project them through each
  // enclosing card and border while leaving the serialized link at that address.
  const pluginPins = new Map<string, PortSpec[]>();
  for (const card of original.values()) {
    if (!card.soundAddress) continue;
    const pins = card.ports.filter(p => p.sound?.at === card.soundAddress + "@params");
    if (!pins.length) continue;
    const seen = new Set<string>();
    for (let id = parent.get(card.soundAddress); id && !seen.has(id); id = parent.get(id)) {
      seen.add(id);
      pluginPins.set(id, [...(pluginPins.get(id) ?? []), ...pins.map(pin => ({
        ...pin, id: "plugin:" + key(pin.sound!), label: card.label + " · " + pin.label,
      }))]);
    }
  }
  for (const [id,group] of Object.entries(groups)) {
    const ports: PortSpec[] = [];
    const exposedItems: NonNullable<GraphNode["exposedItems"]> = {};
    for (const [item,port] of Object.entries(group.interface)) {
      const member = memberPort(port);
      const end = resolveSoundPort(port,groups);
      const leaf = end && original.get(end.at);
      const spec = leaf?.soundModule && end && soundModuleSpec(leaf.soundModule.module)?.interface[end.item];
      if (end && spec && leaf) {
        const setting = soundKnobSetting(leaf.soundModule, end.item, spec);
        const control = group.instrument?.controls[item];
        exposedItems[item] = { spec, port: end, ...setting, reset: control?.default ?? setting.reset, pick: leaf.pick };
      }
      if (member) ports.push({ ...member,id:"sound:"+item,label:group.instrument?.controls[item]?.label ?? item,sound:{at:id,item} });
    }
    if (group.instrument) ports.push({
      id: "sound:" + PRESET_INLET, label: PRESET_INLET, signal: "control", dir: "in", many: false,
      sound: { at: id, item: PRESET_INLET },
    });
    ports.push(...pluginPins.get(id) ?? []);
    cards.push({ id:"compound:"+id,kind:"node",label:group.instrument?.name ?? id,detail:group.instrument ? "instrument" : "module",ports,exposedItems,soundAddress:id,pick:null });
  }
  const visible = cards.filter(n => n.soundAddress ? parent.get(n.soundAddress) === inside : !inside);
  const pins = new Map<string,[string,string]>();
  for (const card of visible) for (const pin of card.ports) if (pin.sound) pins.set(key(pin.sound),[card.id,pin.id]);
  const ids = new Set(visible.map(n=>n.id));
  const edges = view.edges.filter(e => !e.sound && ids.has(e.from[0]) && ids.has(e.to[0]));
  for (const [i,link] of sound.links.entries()) {
    const from = pins.get(key(link.from)), to = pins.get(key(link.to));
    if (!from || !to) continue;
    const kind = visible.find(n=>n.id===to[0])?.ports.find(p=>p.id===to[1])?.signal ?? "control";
    edges.push({id:"sound:link:"+i,from,to,signal:kind,label:kind==="control"?String(link.depth??1):"",home:null,sound:link});
  }
  if (inside && groups[inside]) {
    for (const dir of ["in","out"] as const) {
      const box: GraphNode = { id:"border:"+dir,kind:"node",label:dir==="in"?"Interface inputs":"Interface outputs",detail:inside,pick:null,ports:[] };
      for (const [name,port] of Object.entries(groups[inside].interface)) {
        const spec = memberPort(port), dest = pins.get(key(port));
        if (!spec || spec.dir !== dir || !dest) continue;
        box.ports.push({...spec,id:name,label:name,dir:dir==="in"?"out":"in",sound:undefined});
        const border: [string,string] = [box.id,name];
        const edge: GraphEdge = {id:"expose:"+name,from:dir==="in"?border:dest,to:dir==="in"?dest:border,signal:spec.signal,label:"",home:null};
        edges.push(edge);
      }
      if (dir === "in") for (const pin of pluginPins.get(inside) ?? []) {
        const dest = pins.get(key(pin.sound!));
        if (!dest) continue;
        box.ports.push({ ...pin, dir: "out", sound: undefined });
        edges.push({ id: "expose:" + pin.id, from: [box.id, pin.id], to: dest, signal: pin.signal, label: "", home: null });
      }
      visible.push(box);
    }
  }
  return {...view,nodes:visible,edges,stubs:inside?[]:view.stubs.filter(s=>ids.has(s.side==="in"?s.edge.to[0]:s.edge.from[0])),refs:view.refs.filter(r=>ids.has(r.from[0])&&ids.has(r.to))};
}
