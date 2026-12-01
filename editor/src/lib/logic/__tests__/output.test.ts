import { describe, expect, it } from "vitest";
import { soundProblems, type SoundData } from "@shared/types/sound";
import { project } from "../project";
import { flowOf } from "../flow";
import { connectOutput, inletBus, outputCard, outputFaceView, outputInlets, withOutputValue, DEVICE_CARD, LIMITER_CARD, OUTPUT_CARD } from "../output";

/** Two buses (one with an id written by + Bus, one older without), a sampler straight into Master, a follower → VCA */
const graph = (): SoundData => ({
  modules: {
    Claw: { id: "bus-claw", module: "bus" },
    Room: { module: "bus" },
    voice: { module: "sampler" },
    tone: { module: "sampler" },
    level: { module: "follower" },
    duck: { module: "vca" },
  },
  links: [
    { from: { at: "voice", item: "out" }, to: { at: "Claw", item: "in" } },
    { from: { at: "Claw", item: "out" }, to: { at: "master", item: "in" } },
    { from: { at: "Room", item: "out" }, to: { at: "master", item: "in" } },
    { from: { at: "tone", item: "out" }, to: { at: "master", item: "in" } },
    { from: { at: "Claw", item: "out" }, to: { at: "level", item: "in" } },
    { from: { at: "level", item: "out" }, to: { at: "duck", item: "gain" }, depth: 1 },
  ],
});
const experience = (sound: SoundData) => project({ sound, scenes: [] }, { level: "experience" });
const card = (sound: SoundData) => outputCard(experience(sound), sound, "speakers").nodes.find(node => node.id === OUTPUT_CARD)!;

describe("the experience's Output (#446)", () => {
  it("has one named inlet per actual bus, keyed by the bus's id (its key without one), plus direct, gain and ceiling", () => {
    expect(outputInlets(graph())).toEqual([
      { port: "output:bus-claw", id: "bus-claw", bus: "Claw" },
      { port: "output:Room", id: "Room", bus: "Room" },
    ]);
    const output = card(graph());
    expect(output.label).toBe("Output");
    expect(output.output).toBe("card");
    expect(output.ports.map(port => [port.id, port.label])).toEqual([
      ["sound:in", "direct"], ["output:bus-claw", "Claw"], ["output:Room", "Room"], ["sound:gain", "gain"], ["sound:ceiling", "ceiling"],
    ]);
    expect(output.rows?.map(row => row.id)).toEqual(["meter", "mode"]);
  });

  it("draws a bus's route at its own inlet and every other wire into Master at direct", () => {
    const sound = graph();
    const view = outputCard(experience(sound), sound, "headphones");
    const into = view.edges.filter(edge => edge.to[0] === OUTPUT_CARD).map(edge => [edge.from[0], edge.to[1]]);
    expect(into).toEqual(expect.arrayContaining([["sound:Claw", "output:bus-claw"], ["sound:Room", "output:Room"], ["sound:tone", "sound:in"]]));
    expect(view.nodes.find(node => node.id === OUTPUT_CARD)?.rows?.[1].names).toEqual(["Headphones"]);
  });

  it("keeps a renamed bus at its inlet and takes only a removed bus's inlet away", () => {
    const sound = graph();
    const { Claw, ...rest } = sound.modules;
    const renamed: SoundData = {
      modules: { ...rest, Lead: Claw },
      links: sound.links.map(link => ({ ...link, ...("item" in link.from && link.from.at === "Claw" ? { from: { at: "Lead", item: link.from.item } } : {}),
        to: link.to.at === "Claw" ? { ...link.to, at: "Lead" } : link.to })),
    };
    expect(inletBus(renamed, "output:bus-claw")).toBe("Lead");
    expect(card(renamed).ports.find(port => port.id === "output:bus-claw")?.label).toBe("Lead");
    const removed: SoundData = { modules: rest, links: sound.links.filter(link => link.to.at !== "Claw" && !("item" in link.from && link.from.at === "Claw")) };
    expect(outputInlets(removed).map(inlet => inlet.port)).toEqual(["output:Room"]);
    expect(inletBus(removed, "output:bus-claw")).toBeUndefined();
    expect(connectOutput(removed, { at: "voice", item: "out" }, "output:bus-claw")).toBeUndefined();
  });

  it("wires into a named inlet: the bus's own out becomes its route, any other out enters that bus", () => {
    const sound = graph();
    // Room's route goes to Claw first; wiring Room's out to its own inlet takes the route back to Master, nothing else
    const viaClaw: SoundData = { ...sound, links: sound.links.map(link => "item" in link.from && link.from.at === "Room" ? { ...link, to: { at: "Claw", item: "in" } } : link) };
    const back = connectOutput(viaClaw, { at: "Room", item: "out" }, "output:Room")!;
    expect(back.links.filter(link => "item" in link.from && link.from.at === "Room")).toEqual([{ from: { at: "Room", item: "out" }, to: { at: "master", item: "in" } }]);
    // A sampler into Claw's inlet enters Claw – never another bus, never Master directly
    const entered = connectOutput(sound, { at: "tone", item: "out" }, "output:bus-claw")!;
    expect(entered.links.at(-1)).toEqual({ from: { at: "tone", item: "out" }, to: { at: "Claw", item: "in" } });
    expect(entered.links.slice(0, -1)).toEqual(sound.links);
    // Claw into Room's inlet is a sub-bus route; Room back into Claw would close a loop
    const sub = connectOutput(sound, { at: "Claw", item: "out" }, "output:Room")!;
    expect(sub.links.at(-1)).toEqual({ from: { at: "Claw", item: "out" }, to: { at: "Room", item: "in" } });
    expect(connectOutput(sub, { at: "Room", item: "out" }, "output:bus-claw")).toBeUndefined();
  });

  it("writes the master gain and the ceiling into the graph's own Master, which the contract accepts", () => {
    const sound = withOutputValue(withOutputValue(graph(), "ceiling", -30), "gain", 0.8);
    expect(sound.modules.master).toEqual({ module: "master", values: { ceiling: -24, gain: 0.8 } });
    expect(soundProblems(sound, "sound")).toEqual([]);
    expect(withOutputValue(sound, "ceiling", null).modules.master).toEqual({ module: "master", values: { gain: 0.8 } });
    expect(soundProblems({ modules: { master: { module: "bus" } }, links: [] }, "sound")).toEqual(["sound.modules.master: duplicate or reserved module address"]);
    expect(soundProblems({ modules: { master: { module: "master", values: { ceiling: 1 } } }, links: [] }, "sound")[0]).toMatch(/ceiling: expected a number from -24 to 0/);
    // The card's knobs read the authored values
    expect(card(sound).soundModule?.values).toEqual({ ceiling: -24, gain: 0.8 });
  });

  it("stands at the right edge of the level", () => {
    const sound = graph();
    const flow = flowOf(outputCard(experience(sound), sound, "speakers"), { positions: { [OUTPUT_CARD]: { x: -500, y: 0 } } });
    const output = flow.boxes.find(box => box.id === OUTPUT_CARD)!;
    expect(Math.max(...flow.boxes.filter(box => box !== output).map(box => box.x + box.w))).toBeLessThan(output.x);
  });

  it("opens the face: the real bus graph, follower → VCA, direct sources, then Master → limiter → device out", () => {
    const sound = withOutputValue(graph(), "ceiling", -3);
    const face = outputFaceView(experience(sound), sound, "headphones", -3);
    expect(face.nodes.map(node => node.id).sort()).toEqual([
      "output:device", "output:limiter", "sound:Claw", "sound:Room", "sound:duck", "sound:level", "sound:master", "sound:tone",
    ]);
    expect(face.nodes.find(node => node.id === LIMITER_CARD)?.rows?.[0].names[0]).toMatch(/^-3\.0 dB/);
    expect(face.nodes.find(node => node.id === DEVICE_CARD)?.rows).toEqual([{ id: "mode", names: ["Headphones"] }]);
    const wires = face.edges.map(edge => `${edge.from[0]}>${edge.to[0]}:${edge.to[1]}`);
    expect(wires).toEqual(expect.arrayContaining([
      "sound:Claw>sound:master:output:bus-claw", "sound:tone>sound:master:sound:in", "sound:Claw>sound:level:sound:in",
      "sound:level>sound:duck:sound:gain", "sound:master>output:limiter:in", "output:limiter>output:device:in",
    ]));
    // One final chain: exactly one limiter and one device out, whatever the graph holds
    expect(face.nodes.filter(node => node.output === "limiter" || node.output === "device")).toHaveLength(2);
  });

  it("reads an older graph with no Master module and no bus ids: direct only, the defaults", () => {
    const old: SoundData = { modules: { voice: { module: "sampler" } }, links: [{ from: { at: "voice", item: "out" }, to: { at: "master", item: "in" } }] };
    const output = card(old);
    expect(output.ports.map(port => port.id)).toEqual(["sound:in", "sound:gain", "sound:ceiling"]);
    expect(outputCard(experience(old), old, "speakers").edges.filter(edge => edge.to[0] === OUTPUT_CARD).map(edge => edge.to[1])).toEqual(["sound:in"]);
  });
});
