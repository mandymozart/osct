import { Box3, Group, Mesh, MeshBasicMaterial, Object3D, QuadraticBezierCurve3, SphereGeometry, TubeGeometry, Vector3 } from "three";
import { resolveSoundPort, soundModuleSpec, type SoundData, type SoundPort } from "@shared/types/sound";
import type { SoundLive } from "../audio/sound";
import type { SoundNode } from "./sound-nodes";

const colors = { control: 0x46d36a, audio: 0x19b8d8, event: 0xf3f3f0 };
const forward = new Vector3(0, 0, 1);

function endpoint(nodes: SoundNode[], port: SoundPort) {
  const node = nodes.find(node => node.address === port.at);
  const pore = node?.pores.find(pore => pore.item === port.item);
  if (!node || !pore) return;
  const local = new Vector3();
  let cached: Object3D | undefined;
  return (objectOf: (node: SoundNode) => Object3D | undefined, position: Vector3) => {
    const object = objectOf(node);
    if (!object) return false;
    for (let parent: Object3D | null = object; parent; parent = parent.parent) if (!parent.visible) return false;
    if (cached !== object) {
      if (pore.point) local.set(...pore.point);
      else {
        const bounds = new Box3();
        for (const name of pore.meshes ?? []) {
          const mesh = object.getObjectByName(name) ?? object.getObjectsByProperty("type","Mesh").find(m=>m.userData.name===name);
          if (mesh) bounds.expandByObject(mesh);
        }
        if (bounds.isEmpty()) return false;
        object.worldToLocal(bounds.getCenter(local));
      }
      cached = object;
    }
    object.localToWorld(position.copy(local));
    return true;
  };
}

/** Draw only links whose two modules have physical sockets. Geometry is shared across frames. */
export function soundHoses(scene: Object3D, nodes: SoundNode[], data: SoundData) {
  const curve = new QuadraticBezierCurve3(new Vector3(), new Vector3(0, .22, .5), forward);
  const tube = new TubeGeometry(curve, 20, .012, 8, false);
  const sphere = new SphereGeometry(.023, 10, 8);
  const start = new Vector3(), end = new Vector3();
  const cables = data.links.flatMap(link => {
    if (!("item" in link.from)) return [];
    const source = resolveSoundPort(link.from,data.compounds);
    const dest = resolveSoundPort(link.to,data.compounds);
    if (!source || !dest) return [];
    const from = endpoint(nodes, source), to = endpoint(nodes, dest);
    if (!from || !to) return [];
    const module = nodes.find(node => node.address === source.at)!;
    const signal = soundModuleSpec(module.module.module)?.interface[source.item]?.signal;
    if (!signal) return [];
    const shell = new MeshBasicMaterial({ color: colors[signal], transparent: true, opacity: .66, depthWrite: false });
    const light = new MeshBasicMaterial({ color: colors[signal] });
    const group = new Group();
    group.name = "Sound hose";
    const hose = new Mesh(tube, shell), bubble = new Mesh(sphere, light), socket = new Mesh(sphere, light);
    socket.position.copy(forward);
    for (const mesh of [hose, bubble, socket]) mesh.raycast = () => {};
    group.add(hose, bubble, socket);
    scene.add(group);
    return [{ from, to, source, dest, group, bubble, socket, shell, light, phase: 0 }];
  });
  return {
    update(objectOf: (node: SoundNode) => Object3D | undefined, live: ReadonlyMap<string, SoundLive> | undefined, dt: number, now: number) {
      for (const cable of cables) {
        cable.group.visible = cable.from(objectOf, start) && cable.to(objectOf, end);
        if (!cable.group.visible) continue;
        const direction = end.sub(start);
        cable.group.position.copy(start);
        cable.group.scale.setScalar(direction.length());
        cable.group.quaternion.setFromUnitVectors(forward, direction.normalize());
        const state = live?.get(cable.source.at);
        const value = Math.abs(state?.values[cable.source.item] ?? 0);
        cable.bubble.visible = value > .001 && dt > 0;
        cable.phase = (cable.phase + dt * (.4 + Math.min(value, 1))) % 1;
        curve.getPoint(cable.phase, cable.bubble.position);
        const fired = Math.max(-Infinity, ...Object.values(live?.get(cable.dest.at)?.fired ?? {}));
        cable.socket.scale.setScalar(1 + 3 * Math.max(0, 1 - (now - fired) / .35));
      }
    },
    dispose() {
      for (const cable of cables) {
        cable.group.removeFromParent();
        cable.shell.dispose();
        cable.light.dispose();
      }
      tube.dispose();
      sphere.dispose();
    },
  };
}
