import { Raycaster, Vector2, Vector3, type Camera, type Object3D } from "three";
import type { EntityData } from "@shared/types/game-config";
import { soundModuleSpec } from "@shared/types/sound";
import type { SoundComponentData, SoundModuleData, SoundPore } from "@shared/types/sound";

export interface SoundNode {
  address: string;
  target: string;
  path: string;
  data: EntityData;
  module: SoundModuleData;
  pores: readonly SoundPore[];
}

/** The first Spatial Source placed directly inside this node, in authored order. */
export function spatialSourceOf(parent: EntityData) {
  const index = parent.children?.findIndex(child => child.type === "group" && !!child.spatialAudio) ?? -1;
  const settings = parent.children?.[index]?.spatialAudio;
  return settings && { index, settings };
}

/** The clips removed from model autoplay and driven by the sound component's pores. */
export function soundDriveClips(data: EntityData): (string | undefined)[] | undefined {
  const component = data.components?.find(part => part.type === "sound") as SoundComponentData | undefined;
  return component?.body?.pores.map(pore => pore.clip);
}

export function soundNodes(target: string, data: EntityData, path = ""): SoundNode[] {
  const component = data.components?.find(item => item.type === "sound") as SoundComponentData | undefined;
  const address = path ? `${target}/${path}` : target;
  const children = (data.children ?? []).flatMap((child, i) => soundNodes(target, child, path ? `${path}.${i}` : String(i)));
  return component ? [{ address, target, path, data, module: component, pores: component.body?.pores ?? [] }, ...children] : children;
}

export function hitSoundPore(
  nodes: readonly SoundNode[],
  objectOf: (node: SoundNode) => Object3D | undefined,
  camera: Camera,
  point: Vector2,
  mode: "press" | "drag" = "press",
): { at: string; item: string; point: Vector3; pore: SoundPore; node: SoundNode } | undefined {
  const ray = new Raycaster();
  ray.setFromCamera(point, camera);
  let best: { at: string; item: string; point: Vector3; pore: SoundPore; node: SoundNode; distance: number } | undefined;
  for (const node of nodes) {
    const object = node.pores.length ? objectOf(node) : undefined;
    if (!object) continue;
    object.updateWorldMatrix(true, true);
    const hits = ray.intersectObject(object, true);
    for (const hit of hits) {
      if (!hit.object.visible || (best && best.distance <= hit.distance)) continue;
      const local = object.worldToLocal(hit.point.clone());
      const pore = node.pores.find(pore => {
        const event = soundModuleSpec(node.module.module)?.interface[pore.item]?.signal === "event";
        const gesture = pore.gesture ?? (event ? "press" : undefined);
        if (!gesture || (gesture === "press") !== (mode === "press")) return false;
        return (pore.meshes?.includes(hit.object.name) || pore.meshes?.includes(hit.object.userData.name)) ||
          (!!pore.point && !!pore.radius && local.distanceTo(new Vector3(...pore.point)) <= pore.radius);
      });
      if (pore) best = { at: node.address, item: pore.item, point:hit.point.clone(), pore, node, distance: hit.distance };
    }
  }
  return best;
}
