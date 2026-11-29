import type { EntityData } from "./game-config";
import { resolveSoundPort, soundModuleSpec, type SoundComponentData, type SoundData, type SoundEvent, type SoundPort } from "./sound";

/**
 * A target's own find cue (#439, schema 7.0): a sound component that carries `replaces: "found"` replaces the reader's
 * experience find cue for the target it is placed on. On a known target's find the reader plays that placement's play
 * inlet instead of the experience's authored `ui.found` route or the default WAV – once per admitted find, with the same
 * cooldown and haptics. First discovery still plays the unlock cue; a loss plays nothing.
 */
export const FIND_CUE_REPLACES = "found";

/** The event inlet a marked component plays: its provider's declared play inlet (a sampler's `trigger`). */
export function findCuePlayInlet(module: string): string | undefined {
  const item = soundModuleSpec(module)?.interface.trigger;
  return item?.signal === "event" && item.direction !== "out" ? "trigger" : undefined;
}

/** A marked component in one target's effective entity: its placed address (`target` or `target/0.1`) and play inlet. */
export interface FindCueMarker {
  address: string;
  /** Child indices from the entity root ("" = the root), as the editor and the validator name it */
  path: string;
  module: string;
  inlet: string | undefined;
}

export function findCueMarkers(target: string, entity: EntityData | undefined, path = ""): FindCueMarker[] {
  // Also read by the configuration guard before the entity's own shape is checked
  if (!entity || typeof entity !== "object") return [];
  const component = (Array.isArray(entity.components) ? entity.components : [])
    .find(part => part && typeof part === "object" && part.type === "sound") as SoundComponentData | undefined;
  const own: FindCueMarker[] = component?.replaces === FIND_CUE_REPLACES
    ? [{ address: path ? `${target}/${path}` : target, path, module: component.module, inlet: findCuePlayInlet(component.module) }]
    : [];
  return [...own, ...(Array.isArray(entity.children) ? entity.children : []).flatMap((child, i) => findCueMarkers(target, child, path ? `${path}.${i}` : String(i)))];
}

const componentPath = (marker: FindCueMarker) => marker.path ? `children ${marker.path.split(".").join(" › ")}` : "root";

/** Zero or one playable marker per target (the effective entity: a shared entity's definition counts for each placement). */
export function findCueProblems(target: string, entity: EntityData | undefined): string[] {
  const markers = findCueMarkers(target, entity);
  const problems = markers.filter(marker => !marker.inlet)
    .map(marker => `target "${target}": the find cue at ${componentPath(marker)} (${marker.module}) has no play inlet to replace the find cue with`);
  if (markers.length > 1) {
    problems.push(`target "${target}": ${markers.length} sound components replace the find cue (${markers.map(componentPath).join(" and ")}) – keep one`);
  }
  return problems;
}

/** The leaf a marked target's find plays, or why it plays the experience/default cue instead (legacy content). */
export function findCueLeaf(target: string, entity: EntityData | undefined): { leaf?: SoundPort; problem?: string } {
  const problems = findCueProblems(target, entity);
  if (problems.length) return { problem: problems.join("; ") };
  const marker = findCueMarkers(target, entity)[0];
  return marker ? { leaf: { at: marker.address, item: marker.inlet! } } : {};
}

/**
 * Whether a wire's source listens to the found transition of `target`, as the scene graph subscribes it: a scoped
 * `found` maps to `targetFound` for its placement's target; an explicit raw `targetFound` is a wildcard when unqualified.
 * An unscoped custom event "found" is not the core broadcast.
 */
export function listensToFound(source: SoundEvent, target: string): boolean {
  if (source.at) return (source.event === "found" || source.event === "targetFound") && source.at.split("/")[0] === target;
  return source.event === "targetFound";
}

/**
 * The authored wires that would play a marked target's find cue a second time on the same transition: a found wire for
 * that target whose destination resolves (through every compound alias) to the marked play inlet. Publish refuses them;
 * a reader skips their delivery for that target only (saved content from before the check).
 */
export function conflictingFoundWires(sound: SoundData | undefined, target: string, leaf: SoundPort): number[] {
  const conflicts: number[] = [];
  if (!sound || !Array.isArray(sound.links)) return conflicts;
  sound.links.forEach((link, index) => {
    if (!link?.from || !link.to || typeof link.from !== "object" || !("event" in link.from) || !listensToFound(link.from, target)) return;
    const to = resolveSoundPort(link.to, sound.compounds);
    if (to && to.at === leaf.at && to.item === leaf.item) conflicts.push(index);
  });
  return conflicts;
}

export function foundWireProblems(sound: SoundData | undefined, target: string, entity: EntityData | undefined, at: string): string[] {
  const { leaf } = findCueLeaf(target, entity);
  if (!leaf || !sound) return [];
  return conflictingFoundWires(sound, target, leaf).map(index => {
    const link = sound.links[index];
    const via = link.to.at === leaf.at && link.to.item === leaf.item ? "" : ` via ${link.to.at}.${link.to.item}`;
    return `${at}.links[${index}]: plays ${leaf.at}.${leaf.item}${via} on target "${target}"'s find, which already replaces the find cue – remove the wire or the marker`;
  });
}
