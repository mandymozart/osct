import { describe, expect, it, vi } from "vitest";
import type { SoundData } from "@shared/types/sound";
import { flowOf, boxColour } from "../flow";
import { project } from "../project";
import { compoundView } from "../sound-compound";
import { addMixBus, balanceText, stripColour, closesLoop, gainDriven, gainFromDb, masterCeiling, mixOutChoices, mixRoute, mixStrips, mixStripValues, ownBus, panFromBalance, parseBalance, parseDb, spatialBuses, spatialSourceBuses, withBusValue, withMixRoute } from "../mix";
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

  it("maps each spatial source to the first buses it reaches (#474's map colours a dot by its bus)", () => {
    const map = spatialSourceBuses(sound, ["target-a/0", "target-b", "nowhere"]);
    expect(Object.fromEntries([...map].map(([source, buses]) => [source, [...buses]]))).toEqual({
      "target-a/0": ["claw"], "target-b": ["hall"], nowhere: [],
    });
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

describe("the Mix edits the graph (#435, slice 2)", () => {
  const level = mixStrips(sound, ["sama", "claw", "screen", "Space"], { scene: "lab" });
  const byLabel = (label: string) => level.find(strip => strip.label === label)!;

  it("reads and types dB: 0.5 is −6.0 dB, -inf is silence, the fader ends at 0 dB", () => {
    expect(gainFromDb(-6.0206)).toBeCloseTo(.5, 4);
    expect(gainFromDb(-Infinity)).toBe(0);
    expect(gainFromDb(3)).toBe(1);
    expect(parseDb("−6")).toBe(-6);
    expect(parseDb("-inf")).toBe(-Infinity);
    expect(parseDb("-12.5 dB")).toBe(-12.5);
    expect(parseDb("loud")).toBeNull();
  });

  it("offers Master, the scene's bus and every bus that would not close a loop as out", () => {
    const space = mixOutChoices(sound, byLabel("Space"), level, { scene: "lab" }).map(choice => choice.label);
    expect(space).toEqual(["Master", "Scene", "sama", "claw", "screen"]);
    const looped = withMixRoute(sound, { at: "sama", item: "out" }, { at: "Space", item: "in" });
    expect(mixOutChoices(looped, byLabel("Space"), level, { scene: "lab" }).map(choice => choice.label)).not.toContain("sama");
    expect(closesLoop(looped, { at: "Space", item: "out" }, { at: "sama", item: "in" })).toBe(true);
    expect(mixOutChoices(sound, byLabel("Scene"), level, { scene: "lab" })).toEqual([]);
  });

  it("replaces the bus's one plain route and keeps its sends", () => {
    const sent = { ...sound, links: [...sound.links, { from: { at: "claw", item: "out" }, to: { at: "Space", item: "in" } }] };
    const moved = withMixRoute(sent, { at: "claw", item: "out" }, { at: "master", item: "in" });
    expect(moved.links.filter(link => "at" in link.from && link.from.at === "claw").map(link => link.to.at)).toEqual(["master", "Space"]);
    expect(mixRoute(moved, { at: "claw", item: "out" })?.to.at).toBe("master");
    const added = withMixRoute(sound, { at: "screen", item: "out" }, { at: "page", item: "in" });
    expect(added.links.at(-1)).toEqual({ from: { at: "screen", item: "out" }, to: { at: "page", item: "in" } });
  });

  it("writes gain, mute and solo on the bus module and clears a switch back to its default", () => {
    const muted = withBusValue(sound, "claw", "mute", true);
    expect(muted.modules.claw.values).toEqual({ mute: true });
    expect(withBusValue(muted, "claw", "mute", null).modules.claw).toEqual({ module: "bus", id: "bus-claw" });
    expect(withBusValue(sound, "drive", "gain", .2)).toBe(sound);
    const values = mixStripValues(withBusValue(sound, "sama", "solo", true), byLabel("sama"), level, { scene: "lab" });
    expect(values).toMatchObject({ controls: true, gain: .5, solo: true, mute: false, driven: false });
    expect(mixStripValues(sound, byLabel("Scene"), level, { scene: "lab" })).toMatchObject({ controls: false, fixedOut: "Master" });
  });

  it("knows a gain a wire drives (M12)", () => {
    const driven = { ...sound, links: [...sound.links, { from: { at: "lfo", item: "out" }, to: { at: "Space", item: "gain" } }],
      compounds: { Space: { ...sound.compounds!.Space, interface: { ...sound.compounds!.Space.interface, gain: { at: "space", item: "gain" } } } } };
    expect(gainDriven(driven, "space")).toBe(true);
    expect(gainDriven(sound, "space")).toBe(false);
  });

  it("adds a bus with a fresh id wired to the level's end: the scene's bus, Master, a group's own bus", () => {
    const scene = addMixBus(sound, "bus-new1", { scene: "lab" });
    expect(scene.at).toBe("bus");
    expect(scene.sound.modules.bus).toEqual({ id: "bus-new1", module: "bus" });
    expect(scene.sound.links.at(-1)).toEqual({ from: { at: "bus", item: "out" }, to: { at: "page", item: "in" } });
    expect(addMixBus(scene.sound, "bus-new2", {}).at).toBe("bus-2");
    expect(addMixBus({ modules: {}, links: [] }, "bus-x", {}).sound.links[0].to.at).toBe("master");
    const inner = addMixBus(sound, "bus-in", { inside: "Space" });
    expect(inner.sound.compounds!.Space.members).toContain("bus");
    expect(inner.sound.links.at(-1)!.to).toEqual({ at: "space", item: "in" });
  });
});

describe("the Mix's balance bar (#435, slice 3, M14)", () => {
  it("reads and types TotalMix's letters", () => {
    expect([balanceText(-20), balanceText(0), balanceText(35), balanceText(-0.4)]).toEqual(["L20", "<C>", "R35", "<C>"]);
    expect([parseBalance("L20"), parseBalance("r35"), parseBalance("C"), parseBalance("<C>"), parseBalance("−20"), parseBalance("35")]).toEqual([-20, 35, 0, 0, -20, 35]);
    expect(parseBalance("left")).toBeNull();
  });

  it("writes the bus's pan in whole steps, centre as no value", () => {
    expect([panFromBalance(-20), panFromBalance(35.4), panFromBalance(0), panFromBalance(140)]).toEqual([-.2, .35, null, 1]);
    const bus = { modules: { room: { module: "bus" as const, values: { pan: .35 } } }, links: [] };
    const strip = { bus: "room", select: "room", label: "room", spatial: false };
    expect(mixStripValues(bus, strip, [strip]).pan).toBe(.35);
    expect(withBusValue(bus, "room", "pan", null).modules.room).toEqual({ module: "bus" });
  });
});

describe("a strip has its card's colour (#435 slice 4 – Tilman: \"I want that to be in sync\")", () => {
  // The scene as the canvas projects it: buses, the group Space with its own bus, the scene's bus and Master as cards
  const level = { level: "scene", scene: "lab" } as const;
  const boxes = (graph: SoundData, inside?: string) =>
    flowOf(compoundView(project({ scenes: [{ id: "lab", label: "Lab", targets: [], sound: graph }] }, level), graph, inside)).boxes;
  const synced = (graph: SoundData, inside?: string) => {
    const shown = boxes(graph, inside);
    const order = shown.flatMap(box => box.node?.soundAddress && !box.stub ? [box.node.soundAddress] : []);
    const strips = mixStrips(graph, order, { inside, scene: "lab" });
    const card = (at: string) => shown.find(box => !box.stub && box.node?.soundAddress === at)!;
    return { strips, card, shown };
  };

  it("gives every strip – a bus, a group, the scene's bus, Master – exactly its card's colour", () => {
    const graph: SoundData = { ...sound, links: [...sound.links, { from: { at: "page", item: "out" }, to: { at: "master", item: "in" } }] };
    const { strips, card, shown } = synced(graph);
    const kinds = new Set<string>();
    for (const strip of strips) {
      const at = strip.select ?? strip.bus;
      expect(card(at), at).toBeTruthy();
      expect(stripColour(shown, at)).toBe(boxColour(card(at)));
      kinds.add(strip.word ?? "bus");
    }
    expect([...kinds].sort()).toEqual(["bus", "group"]);
    expect(strips.some(strip => strip.bus === "page")).toBe(true);
    expect(stripColour(shown, "master")).toBe(boxColour(card("master")));
    // inside the group: its inner buses and its own bus
    const inner = synced(graph, "Space");
    for (const strip of inner.strips) expect(stripColour(inner.shown, strip.select ?? strip.bus)).toBe(boxColour(inner.card(strip.select ?? strip.bus)));
  });

  it("moves with the card: a node type's colour changes both, and no card means neutral", () => {
    const { card, shown } = synced(sound);
    const bus = card("sama");
    const moved = shown.map(box => (box === bus ? { ...box, colour: "control" as const } : box));
    expect(stripColour(moved, "sama")).toBe("var(--signal-control)");
    expect(stripColour(moved, "sama")).toBe(boxColour({ ...bus, colour: "control" }));
    expect(stripColour(shown, "nowhere")).toBeUndefined();
    // a stub (a far end of a wire) is not the card
    expect(stripColour([{ node: bus.node, stub: { id: "x" } as never, colour: "far" }], "sama")).toBeUndefined();
  });
});
