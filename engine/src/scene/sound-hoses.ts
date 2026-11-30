import { Group, Mesh, MeshBasicMaterial, Object3D, QuadraticBezierCurve3, SphereGeometry, TubeGeometry, Vector3 } from "three";
import { resolveSoundPort, soundModuleSpec, type SoundData } from "@shared/types/sound";
import { SIGNAL_STYLES } from "../utils/signal-styles";
import type { SoundNode } from "./sound-nodes";
import { eventInlets, lastOnset, PULSE_SECONDS, prefersReducedMotion, soundAnchor, soundPulses, type SoundReadout } from "./sound-pulses";

const forward = new Vector3(0, 0, 1);
const SHELL_OPACITY = .66;

/**
 * Draw only links whose two modules have physical sockets, and a pulse when a module on the stage fires (#385, in
 * sound-pulses.ts – it loads where the hoses load). Geometry and materials are shared across frames; colours are the
 * signal table's night colours (`utils/signal-styles.ts`, the Logic canvas's source).
 */
export function soundHoses(scene: Object3D, nodes: SoundNode[], data: SoundData, options: { reducedMotion?: boolean } = {}) {
  const reduced = options.reducedMotion ?? prefersReducedMotion();
  const curve = new QuadraticBezierCurve3(new Vector3(), new Vector3(0, .22, .5), forward);
  const tube = new TubeGeometry(curve, 20, .012, 8, false);
  const sphere = new SphereGeometry(.023, 10, 8);
  // The light a firing source sends along its hose: the event signal's colour, one material for every hose
  const spark = new MeshBasicMaterial({ color: SIGNAL_STYLES.event.night, transparent: true, depthWrite: false });
  const start = new Vector3(), end = new Vector3();
  const pulses = soundPulses(scene, nodes, { reducedMotion: reduced });
  const cables = data.links.flatMap(link => {
    if (!("item" in link.from)) return [];
    const source = resolveSoundPort(link.from,data.compounds);
    const dest = resolveSoundPort(link.to,data.compounds);
    if (!source || !dest) return [];
    const sourceNode = nodes.find(node => node.address === source.at);
    const destNode = nodes.find(node => node.address === dest.at);
    const sourcePore = sourceNode?.pores.find(pore => pore.item === source.item);
    const destPore = destNode?.pores.find(pore => pore.item === dest.item);
    if (!sourceNode || !destNode || !sourcePore || !destPore) return [];
    const from = soundAnchor(sourceNode, sourcePore), to = soundAnchor(destNode, destPore);
    const signal = soundModuleSpec(sourceNode.module.module)?.interface[source.item]?.signal;
    if (!signal) return [];
    const shell = new MeshBasicMaterial({ color: SIGNAL_STYLES[signal].night, transparent: true, opacity: SHELL_OPACITY, depthWrite: false });
    const light = new MeshBasicMaterial({ color: SIGNAL_STYLES[signal].night });
    const group = new Group();
    group.name = "Sound hose";
    const hose = new Mesh(tube, shell), bubble = new Mesh(sphere, light), socket = new Mesh(sphere, light), flash = new Mesh(sphere, spark);
    socket.position.copy(forward);
    flash.name = "Sound hose pulse";
    flash.scale.setScalar(1.4);
    flash.visible = false;
    for (const mesh of [hose, bubble, socket, flash]) mesh.raycast = () => {};
    group.add(hose, bubble, socket, flash);
    scene.add(group);
    // The hose lights when its source module fires; an event hose also when the inlet it feeds fires
    const fires = eventInlets(sourceNode);
    const feeds = signal === "event" ? [dest.item] : [];
    return [{ from, to, source, dest, group, bubble, socket, flash, shell, light, fires, feeds, destFires: eventInlets(destNode), phase: 0 }];
  });
  return {
    pulses,
    update(objectOf: (node: SoundNode) => Object3D | undefined, sound: SoundReadout | undefined, dt: number, now: number) {
      pulses.update(objectOf, sound, dt, now);
      for (const cable of cables) {
        cable.group.visible = cable.from(objectOf, start) !== false && cable.to(objectOf, end) !== false;
        if (!cable.group.visible) continue;
        const direction = end.sub(start);
        cable.group.position.copy(start);
        cable.group.scale.setScalar(direction.length());
        cable.group.quaternion.setFromUnitVectors(forward, direction.normalize());
        const state = sound?.live.get(cable.source.at);
        const value = Math.abs(state?.values[cable.source.item] ?? 0);
        cable.bubble.visible = value > .001 && dt > 0;
        cable.phase = (cable.phase + dt * (.4 + Math.min(value, 1))) % 1;
        curve.getPoint(cable.phase, cable.bubble.position);
        // A pulse along the hose (#385): a light travels from the source to the socket; reduced motion brightens the hose
        const fired = sound && dt > 0
          ? Math.max(lastOnset(sound, cable.source.at, cable.fires, now), lastOnset(sound, cable.dest.at, cable.feeds, now)) : -Infinity;
        const age = (now - fired) / PULSE_SECONDS;
        const lit = age < 1;
        cable.flash.visible = lit && !reduced;
        if (cable.flash.visible) curve.getPoint(age, cable.flash.position);
        cable.shell.opacity = lit && reduced ? SHELL_OPACITY + (1 - SHELL_OPACITY) * (1 - age) : SHELL_OPACITY;
        // The socket swells when the module it feeds fires (not under reduced motion: the pulse ring brightens instead)
        const landed = sound && dt > 0 && !reduced ? lastOnset(sound, cable.dest.at, cable.destFires, now) : -Infinity;
        cable.socket.scale.setScalar(1 + 3 * Math.max(0, 1 - (now - landed) / .35));
      }
    },
    dispose() {
      pulses.dispose();
      for (const cable of cables) {
        cable.group.removeFromParent();
        cable.shell.dispose();
        cable.light.dispose();
      }
      spark.dispose();
      tube.dispose();
      sphere.dispose();
    },
  };
}
