import { describe, expect, it, vi } from "vitest";
import type { SoundData } from "@shared/types/sound";
import { masterCeiling, mixStrips, ownBus, spatialBuses } from "../mix";
import { MixMeters } from "../mix-meters.svelte";
import type { PeakMeter, StereoPeakReading } from "@engine/audio/peak-meter";

/** The design's scene (`agents/design/mix.html#a`): Sama, Claw (a placed spatial source), Screen, the group Space (Hall, Echo, its own bus) */
const sound: SoundData = {
  modules: {
    sama: { module: "bus", id: "bus-sama", values: { gain: .5 } },
    claw: { module: "bus", id: "bus-claw" },
    screen: { module: "bus", id: "bus-screen" },
    drive: { module: "vca" },
    hall: { module: "bus", id: "bus-hall" },
    echo: { module: "bus", id: "bus-echo" },
    space: { module: "bus", id: "bus-space" },
  },
  compounds: { Space: { members: ["hall", "echo", "space"], interface: { in: { at: "hall", item: "in" }, out: { at: "space", item: "out" } } } },
  links: [
    { from: { at: "target-a/0", item: "out" }, to: { at: "drive", item: "in" } },
    { from: { at: "drive", item: "out" }, to: { at: "claw", item: "in" } },
    { from: { at: "target-b", item: "out" }, to: { at: "Space", item: "in" } },
    { from: { at: "hall", item: "out" }, to: { at: "space", item: "in" } },
    { from: { at: "echo", item: "out" }, to: { at: "space", item: "in" } },
    { from: { at: "claw", item: "out" }, to: { at: "page", item: "in" } },
    { from: { at: "Space", item: "out" }, to: { at: "page", item: "in" } },
    { from: { event: "targetFound" }, to: { at: "page", item: "resume" } },
  ],
};

describe("the Mix's strips (#435)", () => {
  it("lists the level's buses in canvas order, a group with its own bus as one strip, the scene's bus last", () => {
    const strips = mixStrips(sound, ["screen", "Space", "sama", "drive", "claw", "page", "master"], { scene: "lab" });
    expect(strips.map(s => [s.label, s.bus, s.word ?? ""])).toEqual([
      ["screen", "screen", ""], ["Space", "space", "group"], ["sama", "sama", ""], ["claw", "claw", ""], ["Scene", "page", "bus"],
    ]);
    expect(strips[1]).toMatchObject({ enter: "Space", select: "Space" });
    expect(strips.at(-1)!.select).toBeUndefined();
  });

  it("shows a group's inner buses inside it, its own bus last", () => {
    expect(ownBus(sound, "Space")).toBe("space");
    const strips = mixStrips(sound, ["space", "echo", "hall"], { inside: "Space", scene: "lab" });
    expect(strips.map(s => [s.label, s.word ?? ""])).toEqual([["echo", ""], ["hall", ""], ["space", "bus"]]);
  });

  it("has no strip on the experience level without buses and only the scene's bus on an empty scene", () => {
    expect(mixStrips({ modules: {}, links: [] }, [], {})).toEqual([]);
    expect(mixStrips(undefined, [], { scene: "lab" }).map(s => s.label)).toEqual(["Scene"]);
  });

  it("keeps twelve buses in order", () => {
    const many: SoundData = { modules: Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`b${i}`, { module: "bus" }])), links: [] };
    const order = Array.from({ length: 12 }, (_, i) => `b${11 - i}`);
    expect(mixStrips(many, order, {}).map(s => s.bus)).toEqual(order);
  });

  it("marks the first bus a spatial source reaches – through effects, through a group – and not the buses after it", () => {
    expect([...spatialBuses(sound, ["target-a/0"])]).toEqual(["claw"]);
    expect([...spatialBuses(sound, ["target-b"])]).toEqual(["hall"]);
    const strips = mixStrips(sound, ["screen", "Space", "sama", "claw"], { scene: "lab", spatial: ["target-a/0", "target-b"] });
    expect(Object.fromEntries(strips.map(s => [s.label, s.spatial]))).toEqual({ screen: false, Space: true, sama: false, claw: true, Scene: false });
    expect(mixStrips(sound, ["claw"], { scene: "lab" })[0].spatial).toBe(false);
  });

  it("reads the limiter's ceiling as the engine does: the experience's Master first, −1 dB without one", () => {
    expect(masterCeiling(undefined, sound)).toBe(-1);
    expect(masterCeiling({ modules: { master: { module: "master", values: { ceiling: -6 } } }, links: [] }, sound)).toBe(-6);
  });
});

describe("the Mix's one meter reader (#435)", () => {
  function harness() {
    const frames: Array<(now: number) => void> = [];
    const meters: Array<PeakMeter & { closed: boolean; reads: number; resets: number }> = [];
    const open = vi.fn(async () => {
      const meter = {
        closed: false, reads: 0, resets: 0,
        read: async (): Promise<StereoPeakReading | undefined> => {
          meter.reads++;
          return meter.closed ? undefined : { frameEnd: 1024, current: [.5, .25], held: [1.2, .3] };
        },
        resetHeld() { meter.resets++; },
        close() { meter.closed = true; },
      };
      meters.push(meter);
      return meter;
    });
    const reader = new MixMeters(open, step => frames.push(step), () => frames.splice(0));
    const tick = async (now: number) => { frames.splice(0).forEach(step => step(now)); await new Promise(r => setTimeout(r, 0)); };
    return { frames, meters, open, reader, tick };
  }

  it("opens one meter per strip, reads them per frame and stops for good", async () => {
    const { frames, meters, open, reader, tick } = harness();
    reader.set([{ key: "lab|sama", at: "sama", experience: false }, { key: "master", at: null, experience: false }]);
    await tick(16);
    expect(open).toHaveBeenCalledTimes(2);
    expect(open).toHaveBeenCalledWith("sama", false, 1024);
    expect(open).toHaveBeenCalledWith(null, false, 1024);
    await tick(32);
    expect(reader.openCount).toBe(2);
    expect(reader.readings["lab|sama"]).toEqual({ current: [.5, .25], peak: [.5, .25], max: [1.2, .3] });
    reader.clear("lab|sama");
    expect(meters[0].resets).toBe(1);
    expect(reader.readings["lab|sama"].max).toEqual([0, 0]);
    reader.stop();
    expect(meters.every(m => m.closed)).toBe(true);
    expect(frames).toHaveLength(0);
    const reads = meters.map(m => m.reads);
    await tick(48);
    expect(meters.map(m => m.reads)).toEqual(reads);
    expect(reader.readings).toEqual({});
  });

  it("closes the meters of strips that left (another scene) and reopens one its graph closed", async () => {
    const { meters, open, reader, tick } = harness();
    reader.set([{ key: "lab|sama", at: "sama", experience: false }]);
    await tick(16);
    reader.set([{ key: "other|page", at: "page", experience: false }]);
    expect(meters[0].closed).toBe(true);
    await tick(32);
    expect(open).toHaveBeenCalledTimes(2);
    meters[1].close();
    await tick(48);
    expect(reader.openCount).toBe(0);
    reader.stop();
  });
});
