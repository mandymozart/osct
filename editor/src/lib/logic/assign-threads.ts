import { resolveSoundPort, type SoundData, type SoundLink, type SoundPort } from "@shared/types/sound";
import type { GraphEdge, View } from "./types";

export interface AssignMember {
  readonly link: SoundLink;
  /** Display endpoints for this level and authored endpoints on link can differ at a compound. */
  readonly edge: GraphEdge;
  readonly source: SoundPort;
  readonly leaf: SoundPort;
}

export interface AssignThread {
  readonly id: string;
  readonly label: string;
  readonly members: readonly AssignMember[];
  /** Visible knob handles to light together, once per handle. */
  readonly targets: readonly GraphEdge["to"][];
}

/** A read-only projection of one Logic level. Assign membership is supplied by the caller. */
export function projectAssignThreads(view: View, sound: SoundData, assigned: ReadonlySet<SoundLink>) {
  type Group = { members: AssignMember[]; targets: Map<string, GraphEdge["to"]> };
  const groups = new Map<string, Group>();
  const cables: GraphEdge[] = [];
  for (const edge of view.edges) {
    const link = edge.sound;
    if (!link || !assigned.has(link) || edge.signal !== "control" || !("item" in link.from)) {
      cables.push(edge);
      continue;
    }
    const source = resolveSoundPort(link.from, sound.compounds);
    const leaf = resolveSoundPort(link.to, sound.compounds);
    if (!source || !leaf) {
      cables.push(edge);
      continue;
    }
    const id = JSON.stringify([view.context, source.at, source.item, edge.from[0], edge.to[0]]);
    let group = groups.get(id);
    if (!group) {
      group = {members:[], targets:new Map()};
      groups.set(id, group);
    }
    group.members.push({edge, link, source, leaf});
    group.targets.set(JSON.stringify(edge.to), edge.to);
  }
  const threads: AssignThread[] = Array.from(groups, ([id, group]) => ({
    id, label: group.targets.size === 1 ? "1 knob" : group.targets.size + " knobs",
    members: group.members, targets: [...group.targets.values()],
  }));
  return { threads, cables };
}
