import type { EntityData } from "@shared/types/game-config";

/** Resolve the authoring identity in one placed tree. The old positional path is never a fallback. */
export function witnessedAddress(placements: ReadonlyMap<string, EntityData>, target: string, nodeId: string): string {
  const tree = placements.get(target);
  if (!tree || !nodeId) throw new Error(`Missing placement or node identity for ${target}`);
  const matches: string[] = [];
  function walk(node: EntityData, path: string) {
    if (node.id === nodeId) matches.push(path);
    node.children?.forEach((child, index) => walk(child, path ? `${path}.${index}` : String(index)));
  }
  walk(tree, "");
  if (matches.length !== 1) throw new Error(`${target}: expected one node named by ID ${nodeId}, found ${matches.length}`);
  return "scene:" + target + (matches[0] ? "/" + matches[0] : "");
}
