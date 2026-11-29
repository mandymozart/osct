import { describe, expect, it } from "vitest";
import { soundModuleProblems, soundProblems } from "@shared/types/sound";

const nodes = {
  addresses: new Set(["screen", "screen/0", "screen/1"]),
  modules: new Map([["screen", "video"], ["screen/0", "lfo"], ["screen/1", "sampler"]]),
};
const weave = {
  modules: { voice: { module: "follower" }, duck: { module: "vca" } },
  links: [
    { from: { at: "screen/0", item: "out" }, to: { at: "screen/1", item: "pitch" }, depth: .4 },
    { from: { event: "tap", at: "screen/1" }, to: { at: "screen/1", item: "trigger" } },
    { from: { at: "screen", item: "out" }, to: { at: "voice", item: "in" } },
    { from: { at: "voice", item: "out" }, to: { at: "duck", item: "gain" }, depth: -.8 },
    { from: { at: "screen/1", item: "out" }, to: { at: "duck", item: "in" } },
    { from: { at: "duck", item: "out" }, to: { at: "page", item: "in" } },
    { from: { at: "screen", item: "out" }, to: { at: "page", item: "in" } },
  ],
};

describe("sound content", () => {
  it("accepts a bus's stable id (6.18, #435) and refuses one on another module, a malformed one or a repeated one", () => {
    expect(soundProblems({ modules: { bed: { module: "bus", id: "bus-bed1" }, rest: { module: "bus" } }, links: [] }, "sound")).toEqual([]);
    expect(soundModuleProblems({ module: "vca", id: "bus-x" }, "m")).toEqual(["m.id: expected a bus identity (a bus module only)"]);
    expect(soundModuleProblems({ module: "bus", id: "9 lives" }, "m")).toEqual(["m.id: expected a bus identity (a bus module only)"]);
    expect(soundProblems({ modules: { a: { module: "bus", id: "bus-same" }, b: { module: "bus", id: "bus-same" } }, links: [] }, "sound"))
      .toEqual(['sound.modules.b.id: another bus of this graph has the identity "bus-same"']);
  });
  it("accepts a bus's mute and solo switches (7.0, #435) and refuses a number for them or the values on another module", () => {
    expect(soundModuleProblems({ module: "bus", values: { gain: .5, mute: true, solo: false } }, "m")).toEqual([]);
    expect(soundModuleProblems({ module: "bus", values: { mute: 1 } }, "m")).toEqual(["m.values.mute: unknown setting"]);
    expect(soundModuleProblems({ module: "vca", values: { solo: true } }, "m")).toEqual(["m.values.solo: unknown setting"]);
  });
  it("accepts a bus's pan as a control from −1 to 1 (7.0, #435 slice 3: the Mix's balance) and refuses it out of range", () => {
    expect(soundModuleProblems({ module: "bus", values: { pan: -.2 } }, "m")).toEqual([]);
    expect(soundModuleProblems({ module: "bus", values: { pan: 1.5 } }, "m")).toEqual(["m.values.pan: expected a number from -1 to 1"]);
    expect(soundModuleProblems({ module: "bus", values: { pan: "L20" } }, "m")).toEqual(["m.values.pan: expected a number from -1 to 1"]);
  });
  it("accepts a bus's strip colour 1–6 (7.0, #435 slice 3: the SCUTOONS six) and refuses it elsewhere", () => {
    expect(soundModuleProblems({ module: "bus", id: "bus-a", strip: 6 }, "m")).toEqual([]);
    expect(soundModuleProblems({ module: "bus", strip: 7 }, "m")).toEqual(["m.strip: expected a strip colour from 1 to 6 (a bus module only)"]);
    expect(soundModuleProblems({ module: "bus", strip: 1.5 }, "m")).toEqual(["m.strip: expected a strip colour from 1 to 6 (a bus module only)"]);
    expect(soundModuleProblems({ module: "lfo", strip: 1 }, "m")).toEqual(["m.strip: expected a strip colour from 1 to 6 (a bus module only)"]);
  });
  it("checks the proof weave with addressed nodes, events, a page bus, and several inputs", () => {
    expect(soundProblems(weave, "sound", nodes)).toEqual([]);
  });

  it("reports a mismatched wire and a missing address once each", () => {
    const links = [
      { from: { at: "screen", item: "out" }, to: { at: "duck", item: "gain" } },
      { from: { at: "screen/2", item: "out" }, to: { at: "page", item: "in" } },
    ];
    expect(soundProblems({ ...weave, links }, "sound", nodes)).toEqual([
      "sound.links[0]: signals must match",
      'sound.links[1].from.at: unknown sound module "screen/2"',
    ]);
  });

  it("accepts a physical socket for a control output", () => {
    const body = { pores: [{ item: "out", point: [0, 0, 0], radius: .05 }] };
    expect(soundModuleProblems({ type: "sound", module: "lfo", body }, "cross")).toEqual([]);
  });

  it("checks event pores against known model meshes", () => {
    const component = { type: "sound", module: "sampler", body: { pores: [{ item: "trigger", meshes: ["jaw"] }] } };
    expect(soundModuleProblems(component, "claw", new Set(["jaw"]))).toEqual([]);
    expect(soundModuleProblems(component, "claw", new Set(["body"]))).toEqual([
      'claw.body.pores[0].meshes: unknown mesh "jaw"',
    ]);
  });
});
