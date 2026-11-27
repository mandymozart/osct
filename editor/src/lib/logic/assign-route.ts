import type { SoundLink } from "@shared/types/sound";

/** Candidate editor model only. The persistence contract is gated on #387. */
export interface AssignRoute extends SoundLink { readonly routeId: string }
export interface RouteSelection { readonly owner: string; readonly routeId: string }

export function isAssignRoute(link: SoundLink): link is AssignRoute {
  return "routeId" in link && typeof link.routeId === "string" && link.routeId.length > 0;
}

/** Change just the identified member; ambiguous or stale commands leave the graph intact. */
export function editAssignRoute(owner: string, links: SoundLink[], selection: RouteSelection, depth: number | null) {
  if (owner !== selection.owner || (depth !== null && (!Number.isFinite(depth) || Math.abs(depth) > 1))) return links;
  const matches = links.filter(link => isAssignRoute(link) && link.routeId === selection.routeId);
  if (matches.length !== 1) return links;
  const target = matches[0];
  if (depth === null) return links.filter(link => link !== target);
  return links.map(link => link === target ? {...link, depth} : link);
}
