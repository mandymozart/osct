import { isObject } from "@shared/guards/primitives";
import type { KnownFeatures, SkippedKind } from "./forward-compatible";

type Skip = (path: string, kind: SkippedKind, name: string) => void;

/** Work on the compatibility copy, before the ordinary configuration guard. */
export function skipUnknownSound(config: Record<string, unknown>, known: KnownFeatures, skip: Skip): void {
  const dropped = new WeakSet<object>();
  const gestures = ["press", "slide", "turn", "tilt", "pull"];
  const curves = ["linear", "ease-in", "ease-out"];
  const legacy = known.schema === "6.5";
  function node(value: unknown, path: string) {
    if (!isObject(value)) return;
    if (Array.isArray(value.components)) {
      value.components = value.components.filter((part, index) => {
        if (!isObject(part) || part.type !== "sound") return true;
        const at = `${path}.components[${index}]`;
        if (typeof part.module === "string" && !known.soundModules.includes(part.module)) {
          dropped.add(value);
          skip(at, "sound module", part.module);
          return false;
        }
        if (isObject(part.body) && Array.isArray(part.body.pores)) part.body.pores.forEach((pore, i) => {
          if (isObject(pore) && typeof pore.gesture === "string" && (legacy || !gestures.includes(pore.gesture))) {
            skip(`${at}.body.pores[${i}].gesture`, "gesture", pore.gesture);
            delete pore.gesture;
            delete pore.yItem;
          }
        });
        return true;
      });
    }
    if (Array.isArray(value.children)) value.children.forEach((child, i) => node(child, `${path}.children[${i}]`));
  }
  const entities = isObject(config.entities) ? config.entities : {};
  for (const [id, entity] of Object.entries(entities)) node(entity, "entities." + id);
  const all = new Set<string>();
  const byScene = new Map<string, Set<string>>();
  if (Array.isArray(config.entries)) config.entries.forEach((entry, i) => {
    if (!isObject(entry) || !isObject(entry.target)) return;
    const target = entry.target;
    let entity = target.entity;
    if (isObject(entity) && typeof entity.ref === "string") entity = entities[entity.ref];
    else node(entity, `entries[${i}].target.entity`);
    if (typeof entry.scene !== "string" || typeof target.id !== "string") return;
    const removed = byScene.get(entry.scene) ?? new Set<string>();
    byScene.set(entry.scene, removed);
    const id = target.id;
    function collect(child: unknown, path: number[]) {
      if (!isObject(child)) return;
      if (dropped.has(child)) {
        const address = path.length ? id + "/" + path.join(".") : id;
        removed.add(address);
        all.add(address);
      }
      if (Array.isArray(child.children)) child.children.forEach((c, i) => collect(c, [...path, i]));
    }
    collect(entity, []);
  });

  function graph(logic: unknown, path: string, missing?: Set<string>) {
    if (!isObject(logic)) return;
    if (legacy && isObject(logic.canvas) && logic.canvas.faces !== undefined) {
      delete logic.canvas.faces;
      skip(path + ".canvas.faces", "field", "faces");
    }
    const sound = logic.sound;
    if (!isObject(sound)) return;
    const removed = new Set(missing);
    if (isObject(sound.modules)) for (const [id, part] of Object.entries(sound.modules)) {
      if (isObject(part) && typeof part.module === "string" && !known.soundModules.includes(part.module)) {
        skip(path + ".sound.modules." + id, "sound module", part.module);
        removed.add(id);
        delete sound.modules[id];
      }
    }
    const groups = isObject(sound.compounds) ? sound.compounds : {};
    const destination = (end: unknown): unknown => {
      const seen = new Set<string>();
      while (isObject(end) && typeof end.at === "string" && typeof end.item === "string") {
        const group = groups[end.at];
        if (!isObject(group) || !isObject(group.interface) || seen.has(end.at)) break;
        seen.add(end.at);
        end = group.interface[end.item];
      }
      return end;
    };
    if (Array.isArray(sound.links)) sound.links = sound.links.filter((link, i) => {
      if (!isObject(link)) return true;
      const at = `${path}.sound.links[${i}]`;
      for (const key of ["from", "to"]) {
        const end = destination(link[key]);
        if (!isObject(end) || typeof end.at !== "string" || typeof end.item !== "string") continue;
        if (removed.has(end.at) || (legacy && end.at.endsWith("@params"))) {
          skip(at, "sound link", end.at);
          return false;
        }
        if (legacy) link[key] = end;
      }
      if (typeof link.curve === "string" && (legacy || !curves.includes(link.curve))) {
        skip(at + ".curve", "curve", link.curve);
        delete link.curve;
      }
      return true;
    });
    if (legacy && sound.compounds !== undefined) {
      delete sound.compounds;
      skip(path + ".sound.compounds", "field", "compounds");
    } else if (removed.size) {
      // Remove aliases first, while every nested binding can still be followed.
      const aliases: [Record<string, unknown>, string][] = [];
      for (const group of Object.values(groups)) if (isObject(group) && isObject(group.interface)) {
        for (const [name, binding] of Object.entries(group.interface)) {
          const end = destination(binding);
          if (isObject(end) && typeof end.at === "string" && removed.has(end.at)) aliases.push([group.interface, name]);
        }
      }
      for (const [ports, name] of aliases) delete ports[name];
      let count: number;
      do {
        count = removed.size;
        for (const [id, group] of Object.entries(groups)) if (isObject(group) && Array.isArray(group.members)) {
          const kept = group.members.filter(member => !removed.has(member));
          if (kept.length === group.members.length) continue;
          group.members = kept;
          if (!kept.length) { delete groups[id]; removed.add(id); }
        }
      } while (removed.size !== count);
    }
  }
  if (isObject(config.experience)) graph(config.experience.logic, "experience.logic", all);
  if (Array.isArray(config.scenes)) config.scenes.forEach((scene, i) => {
    if (isObject(scene)) graph(scene.logic, `scenes[${i}].logic`, byScene.get(String(scene.id)));
  });
}
