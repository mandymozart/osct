import { ASSIGN_ROUTE_PATTERN, resolveSoundPort, type SoundData, type SoundLink } from "@shared/types/sound";

/** An Assign route (#444/#445): a sound link with its persisted, immutable route ID (`SoundLink.assign`, schema 7.0). */
export type AssignRoute = SoundLink & { readonly assign: string };
/** Selection and commands address a route by its graph owner and route ID – never by array index or number. */
export interface RouteSelection { readonly owner: string; readonly routeId: string }
/** What a route edit changes; null removes the route. */
export interface AssignPatch { depth?: number; phase?: number; offset?: number }

export function isAssignRoute(link: SoundLink): link is AssignRoute {
  return typeof link.assign === "string" && ASSIGN_ROUTE_PATTERN.test(link.assign);
}

/** A route ID not yet used in these links. */
export function newRouteId(links: readonly SoundLink[]): string {
  const used = new Set(links.flatMap(link => isAssignRoute(link) ? [link.assign] : []));
  for (;;) {
    const id = "r" + Math.random().toString(36).slice(2, 10);
    if (!used.has(id)) return id;
  }
}

const valid = (patch: AssignPatch) =>
  (patch.depth === undefined || (Number.isFinite(patch.depth) && Math.abs(patch.depth) <= 1)) &&
  (patch.offset === undefined || (Number.isFinite(patch.offset) && Math.abs(patch.offset) <= 1)) &&
  (patch.phase === undefined || (Number.isFinite(patch.phase) && patch.phase >= 0 && patch.phase <= 1));

/** Change just the identified route; ambiguous, stale or out-of-range commands leave the links as they are. A default
 * value (depth 1, phase 0, offset 0) is left out of the saved link. */
export function editAssignRoute(owner: string, links: SoundLink[], selection: RouteSelection, patch: AssignPatch | null) {
  if (owner !== selection.owner || (patch && !valid(patch))) return links;
  const matches = links.filter(link => isAssignRoute(link) && link.assign === selection.routeId);
  if (matches.length !== 1) return links;
  const target = matches[0];
  if (patch === null) return links.filter(link => link !== target);
  const next: SoundLink = { ...target, ...patch };
  if (next.depth === 1) delete next.depth;
  if (next.phase === 0 || next.phase === 1) delete next.phase;
  if (next.offset === 0) delete next.offset;
  return links.map(link => link === target ? next : link);
}

/** The Assign route that already joins this link's resolved outlet and inlet, through any compound aliases. */
export function assignedLeaf(sound: SoundData, link: SoundLink): AssignRoute | undefined {
  if (!("item" in link.from)) return;
  const resolve = (l: SoundLink) => {
    const src = "item" in l.from && resolveSoundPort(l.from, sound.compounds);
    const dst = resolveSoundPort(l.to, sound.compounds);
    return src && dst ? JSON.stringify([src.at, src.item, dst.at, dst.item]) : undefined;
  };
  const key = resolve(link);
  return key ? sound.links.find((l): l is AssignRoute => isAssignRoute(l) && resolve(l) === key) : undefined;
}
