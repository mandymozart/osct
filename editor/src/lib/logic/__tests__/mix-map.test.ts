import { describe, expect, it, vi } from "vitest";
import type { SpatialSourcePose } from "@engine/scene/scene-sound";
import type { SoundData } from "@shared/types/sound";
import { authoredPlacement, distanceLossDb, isSoundSource, layoutLabels, lossText, mapGroups, mapPlacement, mapRings, samePoses, sourceRoute } from "../mix-map";
import { MapReader } from "../mix-map-reader.svelte";

const LAW = { model: "inverse", refDistanceMetres: .25, rolloff: 1 };
const pose = (address: string, relative: SpatialSourcePose["relative"], widthMetres = 0): SpatialSourcePose => ({
  address, origin: "content", widthMetres, target: address.split("/")[0], sourcePath: [0, 0], relative,
  authored: relative ? null : { positionTargetWidths: [.25, .1, 0], axisRadians: 0, metresPerTargetWidth: .5 },
});
const ahead = (x: number, z: number, axisRadians = 0) => ({ positionMetres: [x, 0, z] as const, distanceMetres: Math.hypot(x, z), bearingRadians: Math.atan2(x, -z), axisRadians });

describe("the spatial map's geometry (#474)", () => {
  it("rings say the renderer's law: 0 dB inside the reference, −6 per doubling", () => {
    expect(distanceLossDb(LAW, .1)).toBe(0);
    expect(distanceLossDb(LAW, .25)).toBe(0);
    expect(distanceLossDb(LAW, .5)).toBeCloseTo(-6.02, 2);
    expect(distanceLossDb(LAW, 1)).toBeCloseTo(-12.04, 2);
    expect(lossText(distanceLossDb(LAW, 1))).toBe("−12");
    expect(lossText(0)).toBe("0 dB");
    expect(lossText(-6.02, true)).toBe("−6 dB");
  });

  it("places a source at its bearing and ground distance, its Width as two emitters and an arc", () => {
    // half a metre ahead, a little to the right; Width 0.3 m across the line of sight
    const at = mapPlacement(ahead(.2, -.5), .3);
    expect(at.at).toEqual([.2, .5]);
    expect(at.bearing).toBeCloseTo(Math.atan2(.2, .5));
    expect(at.ground).toBeCloseTo(Math.hypot(.2, .5));
    expect(at.emitters![0][0]).toBeCloseTo(.05);
    expect(at.emitters![1][0]).toBeCloseTo(.35);
    expect(at.arc![0]).toBeLessThan(at.bearing);
    expect(at.arc![1]).toBeGreaterThan(at.bearing);
    // a mono source has neither
    expect(mapPlacement(ahead(0, -1), 0).emitters).toBeUndefined();
    // an axis pointing at the listener takes up no angle
    const endOn = mapPlacement(ahead(0, -1, Math.PI / 2), .4);
    expect(endOn.arc![1] - endOn.arc![0]).toBeCloseTo(0);
  });

  it("an arc behind the listener goes the short way round", () => {
    const behind = mapPlacement(ahead(0, 1), .4);
    expect(behind.arc![1] - behind.arc![0]).toBeLessThan(Math.PI / 2);
  });

  it("draws the draft's place on the target, the Width at the target's scale", () => {
    const at = authoredPlacement({ positionTargetWidths: [.25, .1, 0], axisRadians: 0, metresPerTargetWidth: .5 }, .2);
    expect(at.at).toEqual([.25, .1]);
    expect(at.emitters![0][0]).toBeCloseTo(.05);
    expect(at.emitters![1][0]).toBeCloseTo(.45);
  });

  it("keeps the design's rings and doubles the edge for a far source", () => {
    expect(mapRings(.3)).toEqual({ rings: [.25, .5], edge: .5 });
    expect(mapRings(.6)).toEqual({ rings: [.25, .5, 1], edge: 1 });
    expect(mapRings(3)).toEqual({ rings: [.25, .5, 1, 2, 4], edge: 4 });
    expect(mapRings(12).rings[0]).toBe(1);
  });

  it("groups placed, without a place now and direct, numbered in that order", () => {
    const groups = mapGroups([pose("a/0", ahead(0, -.5)), pose("b/0", null)], [{ address: "drum", name: "drum", route: ["Room"] }],
      address => ({ name: address, route: ["Claw"] }));
    expect(groups.live).toBe(true);
    expect(groups.placed.map(s => [s.number, s.address])).toEqual([[1, "a/0"]]);
    expect(groups.unplaced.map(s => [s.number, s.address])).toEqual([[2, "b/0"]]);
    expect(groups.direct.map(s => [s.number, s.address])).toEqual([[3, "drum"]]);
    expect(mapGroups([pose("b/0", null)], [], () => ({ name: "", route: null })).live).toBe(false);
  });

  it("knows a source and where it goes first", () => {
    expect(isSoundSource("sampler")).toBe(true);
    expect(isSoundSource("bus")).toBe(false);
    expect(isSoundSource("vca")).toBe(false);
    const sound: SoundData = { modules: { Claw: { module: "bus" }, tick: { module: "sampler" }, idle: { module: "sampler" } }, links: [
      { from: { at: "screen/0", item: "out" }, to: { at: "Claw", item: "in" } },
      { from: { at: "tick", item: "out" }, to: { at: "master", item: "in" } },
    ] };
    expect(sourceRoute(sound, "screen/0")).toEqual(["Claw"]);
    expect(sourceRoute(sound, "tick")).toEqual(["Master"]);
    expect(sourceRoute(sound, "idle")).toBeNull();
  });

  it("keeps two close sources' words apart, on the side with room", () => {
    const words = layoutLabels([{ key: "a", x: 130, y: 80 }, { key: "b", x: 132, y: 82 }, { key: "c", x: 20, y: 100 }], 224);
    expect(words.get("a")!.anchor).toBe("start");
    expect(words.get("b")!.y - words.get("a")!.y).toBeGreaterThanOrEqual(30);
    // too close to the left edge for its words to go left
    expect(words.get("c")!.anchor).toBe("start");
  });

  it("sees no change below a millimetre and a tenth of a degree", () => {
    const a = [pose("a/0", ahead(.2, -.5))];
    expect(samePoses(a, [pose("a/0", ahead(.2002, -.5))])).toBe(true);
    expect(samePoses(a, [pose("a/0", ahead(.21, -.5))])).toBe(false);
    expect(samePoses(a, [pose("a/0", null)])).toBe(false);
    expect(samePoses(a, [])).toBe(false);
  });
});

describe("the map's pose reader: the meters' lifetime rule (#474)", () => {
  it("reads once per frame while running, and not once after stop", () => {
    const frames: (() => void)[] = [];
    const cancel = vi.fn();
    const read = vi.fn(() => [pose("a/0", ahead(0, -.5))]);
    const reader = new MapReader(read, step => frames.push(step), cancel);
    expect(read).not.toHaveBeenCalled();
    reader.start();
    expect(read).toHaveBeenCalledTimes(1);
    expect(reader.poses).toHaveLength(1);
    const first = reader.poses;
    frames.shift()!();
    frames.shift()!();
    expect(read).toHaveBeenCalledTimes(3);
    // nothing moved: the same list, no redraw
    expect(reader.poses).toBe(first);
    reader.start();
    expect(read).toHaveBeenCalledTimes(3);
    reader.stop();
    expect(cancel).toHaveBeenCalledOnce();
    expect(reader.running).toBe(false);
    // a frame already queued when it stopped reads nothing and asks for no other
    const queued = frames.length;
    frames.at(-1)?.();
    expect(read).toHaveBeenCalledTimes(3);
    expect(frames.length).toBe(queued);
    expect(reader.reads).toBe(3);
  });
});
