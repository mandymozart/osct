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
): { at: string; item: string } | undefined {
  const ray = new Raycaster();
  ray.setFromCamera(point, camera);
  let best: { at: string; item: string; distance: number } | undefined;
  for (const node of nodes) {
    const object = node.pores.length ? objectOf(node) : undefined;
    if (!object) continue;
    object.updateWorldMatrix(true, true);
    const hits = ray.intersectObject(object, true);
    for (const hit of hits) {
      if (!hit.object.visible || (best && best.distance <= hit.distance)) continue;
      const local = object.worldToLocal(hit.point.clone());
      const pore = node.pores.find(pore => soundModuleSpec(node.module.module)?.interface[pore.item]?.signal === "event" && (
        pore.meshes?.includes(hit.object.name) ||
        (pore.point && pore.radius && local.distanceTo(new Vector3(...pore.point)) <= pore.radius)));
      if (pore) best = { at: node.address, item: pore.item, distance: hit.distance };
    }
  }
  return best;
}
