import type { EntityData } from "@shared/types/game-config";

/** Resolve a stable node witness in its selected placed tree; reject ambiguous media. */
export function selectedVideoAsset(root: EntityData | undefined, nodeId: string) {
  if (!root || !nodeId) return;
  let matches = 0;
  let assetId: string | undefined;
  function visit(node: EntityData) {
    if (node.id === nodeId) {
      matches++;
      const videos = node.assets.filter(asset => asset.assetType === "video");
      if (node.type === "video" && videos.length === 1) assetId = videos[0].id;
    }
    node.children?.forEach(visit);
  }
  visit(root);
  return matches === 1 ? assetId : undefined;
}

const inactive = ["waiting", "seeking", "pause", "ended", "error", "emptied"] as const;
const available = (video: HTMLVideoElement) =>
  !video.paused && !video.ended && !video.seeking && !video.error && video.readyState >= 3;

/** Per-graph media subscription. The resolver may replace or withdraw an element during a visit. */
export function playbackBinding(resolve: () => HTMLVideoElement | undefined) {
  let element: HTMLVideoElement | undefined;
  let detach: (() => void) | undefined;
  let active = false;
  let retired = false;
  let generation = 0;
  function clear() {
    if (!element) return;
    generation++;
    detach?.();
    detach = undefined;
    element = undefined;
    active = false;
  }
  return {
    read() {
      if (retired) return false;
      const next = resolve();
      if (next !== element) {
        clear();
        element = next;
        if (next) {
          const own = generation;
          const playing = () => { if (own === generation) active = available(next); };
          const stopped = () => { if (own === generation) active = false; };
          playing();
          next.addEventListener("playing", playing);
          for (const event of inactive) next.addEventListener(event, stopped);
          detach = () => {
            next.removeEventListener("playing", playing);
            for (const event of inactive) next.removeEventListener(event, stopped);
          };
        }
      }
      return active && !!element && available(element);
    },
    clear,
    dispose() { retired = true; clear(); },
  };
}
