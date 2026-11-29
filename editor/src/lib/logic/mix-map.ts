/**
 * The Mix's spatial map (#474, design M15 – `agents/design/mix-face.html#map`): pure geometry from the engine's poses
 * (`soundSpatialPoses`, `soundSpatialDistanceModel`) to a top-down picture – the listener in the middle facing up, each
 * spatial source at its bearing and ground distance, its Width as the line between its two emitters and as the arc it
 * takes up for the listener. Nothing here reads the stage or writes anything; `MixMap.svelte` draws it.
 */
import type { SpatialSourcePose } from "@engine/scene/scene-sound";
import { resolveSoundPort, soundModuleSpec, type SoundData } from "@shared/types/sound";
import { spatialSourceBuses } from "./mix";

/** The renderer's distance law (`CLAW_DISTANCE_MODEL`, the panner's own names) */
export interface DistanceModel {
  readonly model: string;
  readonly refDistanceMetres: number;
  readonly rolloff: number;
}

/**
 * The level the distance law leaves at `metres` (dB, 0 inside the reference distance) – Web Audio's PannerNode formulas,
 * so the rings say what the renderer does and are not a copy of its numbers
 */
export function distanceLossDb(model: DistanceModel, metres: number): number {
  const ref = model.refDistanceMetres, d = Math.max(metres, ref), k = model.rolloff;
  const gain = model.model === "linear" ? 1 - k * (d - ref) / Math.max(1e-9, 10000 - ref)
    : model.model === "exponential" ? Math.pow(d / ref, -k)
      : ref / (ref + k * (d - ref));
  return gain > 0 ? Math.min(0, 20 * Math.log10(gain)) : -Infinity;
}

/** A loss as the rings write it: `0 dB`, `−6`, `−12` (a true minus sign) */
export function lossText(db: number, unit = false): string {
  if (!Number.isFinite(db)) return "−∞";
  const value = Math.round(db);
  return (value < 0 ? "−" + -value : "0") + (unit || value === 0 ? " dB" : "");
}

/** A point on the ground seen from above: metres to the listener's right (`x`) and in front of it (`f`) */
export type GroundPoint = readonly [x: number, f: number];

export interface MapPlacement {
  /** The source's place on the ground, and its distance and bearing (radians, 0 ahead, clockwise) on the ground */
  at: GroundPoint;
  ground: number;
  bearing: number;
  /** The full 3D distance the renderer's law applies to */
  distance: number;
  /** The L and R emitters (±Width/2 along the source's own X axis), when it has a Width */
  emitters?: readonly [GroundPoint, GroundPoint];
  /** The angle the Width takes up for the listener: from, to (radians, clockwise, `to` ≥ `from`) */
  arc?: readonly [number, number];
}

const bearingOf = ([x, f]: GroundPoint) => Math.atan2(x, f);

/** A live pose to the map: the ground point, its bearing and distance, the emitters and the arc of its Width */
export function mapPlacement(relative: NonNullable<SpatialSourcePose["relative"]>, widthMetres: number): MapPlacement {
  const [x, , z] = relative.positionMetres;
  const at: GroundPoint = [x, -z];
  const placement: MapPlacement = { at, ground: Math.hypot(x, z), bearing: bearingOf(at), distance: relative.distanceMetres };
  if (!(widthMetres > 0)) return placement;
  const half = widthMetres / 2, dx = Math.cos(relative.axisRadians) * half, df = Math.sin(relative.axisRadians) * half;
  const emitters: [GroundPoint, GroundPoint] = [[x - dx, -z - df], [x + dx, -z + df]];
  let [a1, a2] = emitters.map(bearingOf);
  if (a2 < a1) [a1, a2] = [a2, a1];
  // the short way round (an arc behind the listener crosses ±π)
  if (a2 - a1 > Math.PI) [a1, a2] = [a2, a1 + 2 * Math.PI];
  return { ...placement, emitters, arc: [a1, a2] };
}

/** The draft's place on the target, seen from above the page (target widths): the fallback without a live pose */
export function authoredPlacement(authored: NonNullable<SpatialSourcePose["authored"]>, widthMetres: number): {
  at: GroundPoint; emitters?: readonly [GroundPoint, GroundPoint];
} {
  const [x, y] = authored.positionTargetWidths;
  const at: GroundPoint = [x, y];
  if (!(widthMetres > 0)) return { at };
  const half = widthMetres / 2 / authored.metresPerTargetWidth, dx = Math.cos(authored.axisRadians) * half, dy = Math.sin(authored.axisRadians) * half;
  return { at, emitters: [[x - dx, y - dy], [x + dx, y + dy]] };
}

/**
 * The rings: 0.25, 0.5 and 1 m as the design draws them, the edge the smallest of 0.5, 1, 2, 4 … m that holds every
 * source – in the editor the listener is the stage's orbit camera, close to a small target or metres away. The outer ring
 * is the map's edge; a ring too small to read beside it is left out.
 */
export function mapRings(farthest: number): { rings: number[]; edge: number } {
  let edge = .5;
  while (edge < farthest * 1.08 && edge < 64) edge *= 2;
  const rings = [.25, .5, 1];
  for (let r = 2; r <= edge; r *= 2) rings.push(r);
  return { rings: rings.filter(r => r <= edge && r / edge >= .06), edge };
}

/** A sound module that makes sound (an audio out, no audio in): a source the map lists, placed or direct */
export function isSoundSource(type: string | undefined): boolean {
  const spec = type ? soundModuleSpec(type) : undefined;
  if (!spec) return false;
  const items = Object.values(spec.interface);
  return items.some(item => item.signal === "audio" && item.direction === "out") && !items.some(item => item.signal === "audio" && item.direction !== "out");
}

/** Where a source goes first: its first buses' names, Master when it is wired straight there, null when not wired */
export function sourceRoute(sound: SoundData | undefined, address: string): string[] | null {
  if (!sound) return null;
  const buses = [...spatialSourceBuses(sound, [address]).get(address) ?? []].map(bus => bus === "page" ? "Scene" : bus);
  if (buses.length) return buses;
  const wired = sound.links.some(link => !("event" in link.from) && resolveSoundPort(link.from, sound.compounds)?.at === address);
  return wired ? ["Master"] : null;
}

/** A source on the map's lists and dots: its number (the key – identity is a number, not a hue), name and route */
export interface MapSource {
  address: string;
  /** 1, 2, 3 … in the scene's order: the dot's number and its row's */
  number: number;
  name: string;
  /** The buses it reaches first, `Master`, or null (not wired) */
  route: string[] | null;
  /** Its card's colour (`stripColour` → `boxColour`: the node type's, as on the canvas and the strips) */
  colour?: string;
  pose?: SpatialSourcePose;
}

/** The map's three groups: placed with a pose now, spatial without one, and direct (not placed in the room) */
export function mapGroups(poses: readonly SpatialSourcePose[], direct: readonly Omit<MapSource, "number">[],
  describe: (address: string) => Omit<MapSource, "number" | "address" | "pose">): {
  placed: MapSource[]; unplaced: MapSource[]; direct: MapSource[]; live: boolean;
} {
  const spatial = poses.map((pose, i) => ({ ...describe(pose.address), address: pose.address, number: i + 1, pose }));
  const live = spatial.some(source => source.pose.relative);
  return {
    placed: spatial.filter(source => source.pose.relative),
    unplaced: spatial.filter(source => !source.pose.relative),
    direct: direct.map((source, i) => ({ ...source, number: spatial.length + i + 1 })),
    live,
  };
}

/** Two pose lists the same to the map's eye (1 mm, a tenth of a degree): no redraw while nothing moves */
export function samePoses(a: readonly SpatialSourcePose[], b: readonly SpatialSourcePose[]): boolean {
  if (a.length !== b.length) return false;
  const close = (p: number, q: number, step: number) => Math.round(p / step) === Math.round(q / step);
  return a.every((pose, i) => {
    const other = b[i];
    if (pose.address !== other.address || pose.widthMetres !== other.widthMetres || !pose.relative !== !other.relative) return false;
    if (pose.relative && other.relative) {
      return pose.relative.positionMetres.every((v, k) => close(v, other.relative!.positionMetres[k], .001)) &&
        close(pose.relative.axisRadians, other.relative.axisRadians, .0017);
    }
    const p = pose.authored, q = other.authored;
    if (!p || !q) return !p === !q;
    return p.positionTargetWidths.every((v, k) => close(v, q.positionTargetWidths[k], .001)) && close(p.axisRadians, q.axisRadians, .0017);
  });
}

/**
 * Where each dot's words go (px): beside the dot on its outer side where there is room, pushed down past a label already
 * placed so two sources close together stay readable (their numbers still sit on the dots)
 */
export function layoutLabels(points: readonly { key: string; x: number; y: number }[], size: number, box = { width: 76, height: 30 }):
  Map<string, { x: number; y: number; anchor: "start" | "end" }> {
  const placed: { x0: number; x1: number; y0: number; y1: number }[] = [];
  const out = new Map<string, { x: number; y: number; anchor: "start" | "end" }>();
  for (const point of [...points].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const room = { left: point.x - 11, right: size - point.x - 11 };
    const anchor = point.x < size / 2 ? (room.left >= box.width ? "end" : "start") : (room.right >= box.width ? "start" : "end");
    const x = point.x + (anchor === "end" ? -11 : 11);
    const x0 = anchor === "end" ? x - box.width : x, x1 = x0 + box.width;
    let y = point.y - 1;
    for (let i = 0; i < 12 && placed.some(r => r.x0 < x1 && x0 < r.x1 && r.y0 < y + box.height - 9 && y - 9 < r.y1); i++) y += 10;
    placed.push({ x0, x1, y0: y - 9, y1: y + box.height - 9 });
    out.set(point.key, { x, y, anchor });
  }
  return out;
}
