import type { EntityData } from "@shared/types/game-config";
import type { VideoPlacement } from "@shared/types/sound";

export interface VideoChoice { placement: VideoPlacement; label: string }
export function videoChoices(scene: string, target: string, root?: EntityData | null): VideoChoice[] {
  const counts = new Map<string, number>();
  const choices: VideoChoice[] = [];
  function visit(node: EntityData) {
    if (node.id) {
      counts.set(node.id, (counts.get(node.id) ?? 0) + 1);
      if (node.type === "video" && node.assets.filter(a => a.assetType === "video").length === 1) {
        choices.push({placement:{scene,target,nodeId:node.id},label:[scene,target,node.name ?? node.id].join(" › ")});
      }
    }
    node.children?.forEach(visit);
  }
  if (root) visit(root);
  return choices.filter(choice => counts.get(choice.placement.nodeId) === 1);
}
export const videoKey = (p?: VideoPlacement) => p ? JSON.stringify([p.scene,p.target,p.nodeId]) : "";
