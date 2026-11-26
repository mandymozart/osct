import { describe, expect, it } from "vitest";
import type { SoundData } from "@shared/types/sound";
import { connectSound } from "../sound";
import { project } from "../project";
import type { PortSpec } from "../types";

describe("sound in the Logic canvas", () => {
  it("projects same-card sound ports and control depth", () => {
    const sound: SoundData = {
      modules: { voice: { module: "follower" }, duck: { module: "vca" } },
      links: [{ from: { at: "voice", item: "out" }, to: { at: "duck", item: "gain" }, depth: -.8 }],
    };
    const view = project({ scenes: [{ id: "lab", label: "Lab", targets: [], sound }] }, { level: "scene", scene: "lab" });
    expect(view.nodes.find(node => node.id === "sound:voice")?.ports).toContainEqual(expect.objectContaining({ signal: "audio", dir: "in" }));
    expect(view.edges.find(edge => edge.sound)).toMatchObject({ signal: "control", label: "-0.8" });
  });

  it("rejects mismatched signals and replaces a single inlet's wire", () => {
    const sound: SoundData = {
      modules: {}, links: [{ from: { at: "old", item: "out" }, to: { at: "duck", item: "gain" } }],
    };
    const from: PortSpec = { signal: "control", dir: "out", id: "out", label: "out", sound: { at: "cross", item: "out" } };
    const to: PortSpec = { signal: "control", dir: "in", id: "gain", label: "gain", sound: { at: "duck", item: "gain" } };
    expect(connectSound(sound, { ...from, signal: "audio" }, to)).toBeUndefined();
    expect(connectSound(sound, from, to)?.links).toEqual([{ from: from.sound, to: to.sound, depth: 1 }]);
  });
});
