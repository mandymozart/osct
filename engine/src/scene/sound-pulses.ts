import { Box3, DoubleSide, Mesh, MeshBasicMaterial, Object3D, Quaternion, RingGeometry, Vector3, type Camera } from "three";
import { soundModuleSpec, type SoundPore } from "@shared/types/sound";
import type { SoundLive } from "../audio/sound";
import { SIGNAL_STYLES } from "../utils/signal-styles";
import type { SoundNode } from "./sound-nodes";

/** How long a pulse lasts, in seconds of audio time (#385) */
export const PULSE_SECONDS = .3;

/** What the stage reads of a scene graph: its live table and the onset readback (#450 – a scheduled event's audio onset). */
export interface SoundReadout {
  readonly live: ReadonlyMap<string, SoundLive>;
  onset(at: string, item: string): number | undefined;
}

/** `prefers-reduced-motion: reduce` – a pulse then brightens in place, without growing or travelling. */
export const prefersReducedMotion = (): boolean =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A module's event inlets (trigger, play, stop, gateOn, gateOff, retrigger …): what makes it fire. */
export function eventInlets(node: SoundNode): string[] {
  const spec = soundModuleSpec(node.module.module);
  return Object.entries(spec?.interface ?? {}).filter(([, item]) => item.signal === "event" && item.direction !== "out").map(([name]) => name);
}

/**
 * The latest onset among `items` of `at` that has sounded by `now` (a scheduled event pulses at its audio onset, not
 * when it was scheduled; a rejected batch never reports one, #475). Returns -Infinity when none did. Allocation-free.
 */
export function lastOnset(sound: SoundReadout, at: string, items: readonly string[], now: number): number {
  let latest = -Infinity;
  for (const item of items) {
    const time = sound.onset(at, item);
    if (time !== undefined && time <= now && time > latest) latest = time;
  }
  return latest;
}

/**
 * Where a pore sits on its node's object – or, without a pore, the node's object itself – in world space. The returned
 * reader writes the place into `position` and returns its world radius, or false while the object is missing or hidden.
 * The local place and radius are measured once per object (no allocation per frame).
 */
export function soundAnchor(node: SoundNode, pore?: SoundPore) {
  const local = new Vector3(), scale = new Vector3();
  let radius = 0;
  let cached: Object3D | undefined;
  return (objectOf: (node: SoundNode) => Object3D | undefined, position: Vector3): number | false => {
    const object = objectOf(node);
    if (!object) return false;
    for (let parent: Object3D | null = object; parent; parent = parent.parent) if (!parent.visible) return false;
    if (cached !== object) {
      object.updateWorldMatrix(true, true);
      const bounds = new Box3();
      if (pore?.point) local.set(...pore.point);
      else if (pore) {
        for (const name of pore.meshes ?? []) {
          const mesh = object.getObjectByName(name) ?? object.getObjectsByProperty("type", "Mesh").find(m => m.userData.name === name);
          if (mesh) bounds.expandByObject(mesh);
        }
        if (bounds.isEmpty()) return false;
        object.worldToLocal(bounds.getCenter(local));
      }
      // A mesh pore measures its meshes; a point pore and a bare node measure the whole object
      if (!pore || pore.point) bounds.setFromObject(object);
      if (!pore) {
        if (bounds.isEmpty()) local.set(0, 0, 0);
        else object.worldToLocal(bounds.getCenter(local));
      }
      const size = bounds.isEmpty() ? 0 : bounds.getSize(scale).length() / 2 / Math.max(object.getWorldScale(scale).x, 1e-6);
      // A pore's own radius; else a fifth of its body (a point pore) or a ring well inside its meshes' or node's bounds
      radius = pore?.radius ?? size * (pore?.point ? .2 : .35);
      cached = object;
    }
    object.localToWorld(position.copy(local));
    object.getWorldScale(scale);
    return Math.max(radius * Math.max(scale.x, scale.y, scale.z), .01);
  };
}

const facing = new Quaternion();
/** Turn a ring to the camera just before it draws (its world matrix is already computed by then). */
function billboard(this: Mesh, _renderer: unknown, _scene: unknown, camera: Camera): void {
  camera.getWorldQuaternion(facing);
  this.quaternion.copy(facing);
  this.updateMatrixWorld();
}

/**
 * A pulse on a module's pore (or its node, without one) when the module fires an event (#385): a ring in the event
 * signal's colour that grows and fades over PULSE_SECONDS. One pooled ring and material per firing module, created here;
 * nothing is drawn while nothing fires, while the clock is held (dt 0) or without a graph.
 */
export function soundPulses(scene: Object3D, nodes: readonly SoundNode[], options: { reducedMotion?: boolean } = {}) {
  const reduced = options.reducedMotion ?? prefersReducedMotion();
  const geometry = new RingGeometry(.72, 1, 40);
  const position = new Vector3();
  const sources = nodes.flatMap(node => {
    const items = eventInlets(node);
    if (!items.length) return [];
    // An item's own pore, else the module's first pore, else its node
    const fallback = soundAnchor(node, node.pores[0]);
    const anchors = items.map(item => {
      const pore = node.pores.find(pore => pore.item === item);
      return pore && pore !== node.pores[0] ? soundAnchor(node, pore) : fallback;
    });
    const material = new MeshBasicMaterial({ color: SIGNAL_STYLES.event.night, transparent: true, opacity: 0, depthWrite: false, side: DoubleSide });
    const ring = new Mesh(geometry, material);
    ring.name = "Sound pulse";
    ring.visible = false;
    ring.renderOrder = 2;
    ring.raycast = () => {};
    ring.onBeforeRender = billboard;
    scene.add(ring);
    return [{ node, items, anchors, ring, material }];
  });
  return {
    /** The rings currently shown – for tests and debugging */
    get active(): number { return sources.reduce((count, source) => count + (source.ring.visible ? 1 : 0), 0); },
    update(objectOf: (node: SoundNode) => Object3D | undefined, sound: SoundReadout | undefined, dt: number, now: number): void {
      for (const source of sources) {
        source.ring.visible = false;
        if (!sound || dt <= 0) continue;
        let latest = -Infinity, which = -1;
        for (let i = 0; i < source.items.length; i++) {
          const time = sound.onset(source.node.address, source.items[i]);
          if (time !== undefined && time <= now && time > latest) { latest = time; which = i; }
        }
        const age = (now - latest) / PULSE_SECONDS;
        if (which < 0 || age >= 1) continue;
        const radius = source.anchors[which](objectOf, position);
        if (radius === false) continue;
        // Motion: the ring grows from the pore outwards (ease-out) as it fades; reduced motion: it brightens in place
        const grow = reduced ? 1.4 : 1 + 1.6 * (1 - (1 - age) * (1 - age));
        source.ring.position.copy(position);
        source.ring.scale.setScalar(radius * grow);
        source.material.opacity = .9 * (1 - age);
        source.ring.visible = true;
      }
    },
    dispose(): void {
      for (const source of sources) {
        source.ring.removeFromParent();
        source.material.dispose();
      }
      geometry.dispose();
    },
  };
}
