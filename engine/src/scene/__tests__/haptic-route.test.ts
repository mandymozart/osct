import { describe, expect, it, vi } from "vitest";
import vectors from "../../../../fixtures/haptics/pattern-vectors.json";
import { hapticRoutes, soundProblems, SOUND_MODULES, type SoundData } from "@shared/types/sound";
import { authoredHaptic } from "../feedback-route";
import { bindHapticSink, haptic } from "../../audio/haptic";

const graph = (pattern?: unknown, extra: Partial<SoundData> = {}): SoundData => ({
  modules: { buzz: { module: "haptic", ...(pattern === undefined ? {} : { values: { pattern } as unknown as Record<string, string> }) } },
  links: [{ from: { event: "ui.tap" }, to: { at: "buzz", item: "trigger" } }],
  ...extra,
});

describe("haptic module (#443)", () => {
  it("is built in: one event inlet, no output, the vibration pattern field", () => {
    expect(SOUND_MODULES.haptic).toEqual({ description: "Vibrates the device on each trigger",
      fields: { pattern: { kind: "vibrationPattern", label: "Pattern" } }, interface: { trigger: { signal: "event" } } });
  });

  it("validates values.pattern with the shared vectors on the write path (soundProblems)", () => {
    for (const [values, expected] of vectors as [Record<string, unknown>, number[] | null][]) {
      const sound = { modules: { buzz: { module: "haptic", values } }, links: [] };
      expect(soundProblems(sound, "logic.sound").length === 0, JSON.stringify(values)).toBe(expected !== null);
    }
  });

  it("compiles each ui.<cue> haptic wire once, through compound aliases; omission is the 10 ms default", () => {
    expect(hapticRoutes(graph("12,35,24")).routes.get("ui.tap")).toEqual({ at: "buzz", pattern: [12, 35, 24] });
    expect(hapticRoutes(graph()).routes.get("ui.tap")).toEqual({ at: "buzz", pattern: [10] });
    expect(hapticRoutes(graph("010")).routes.get("ui.tap")).toEqual({ at: "buzz", pattern: null });
    const aliased = graph("30", { compounds: { pad: { members: ["buzz"], interface: { hit: { at: "buzz", item: "trigger" } } } },
      links: [{ from: { event: "ui.found" }, to: { at: "pad", item: "hit" } }] });
    expect([...hapticRoutes(aliased).routes]).toEqual([["ui.found", { at: "buzz", pattern: [30] }]]);
    // Qualified, non-reserved and non-haptic wires are not feedback haptics
    const other: SoundData = { modules: { buzz: { module: "haptic" }, s: { module: "sampler" } }, links: [
      { from: { event: "ui.tap", at: "T" }, to: { at: "buzz", item: "trigger" } },
      { from: { event: "targetFound" }, to: { at: "buzz", item: "trigger" } },
      { from: { event: "ui.tick" }, to: { at: "s", item: "trigger" } }] };
    expect(hapticRoutes(other).routes.size).toBe(0);
  });

  it("refuses two haptic wires for one cue after alias resolution, and a reader vibrates none of them", () => {
    const two = graph("20", {
      modules: { buzz: { module: "haptic", values: { pattern: "20" } as Record<string, string> }, b2: { module: "haptic" } },
      compounds: { pad: { members: ["b2"], interface: { hit: { at: "b2", item: "trigger" } } } },
      links: [{ from: { event: "ui.tap" }, to: { at: "buzz", item: "trigger" } }, { from: { event: "ui.tap" }, to: { at: "pad", item: "hit" } }],
    });
    expect(soundProblems(two, "logic.sound")).toContain("logic.sound.links: ui.tap has more than one haptic wire – one replaces the cue's vibration");
    expect(hapticRoutes(two).ambiguous).toEqual(new Set(["ui.tap"]));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(authoredHaptic("tap", two)).toEqual({ at: "", pattern: null });
    expect(authoredHaptic("tick", two)).toBeUndefined();
    warn.mockRestore();
    expect(soundProblems(graph("20"), "logic.sound")).toEqual([]);
  });

  it("caches the compiled routes per graph document", () => {
    const sound = graph("12,35,24");
    const first = authoredHaptic("tap", sound);
    expect(authoredHaptic("tap", sound)).toBe(first);
    expect(authoredHaptic("tap", undefined)).toBeUndefined();
  });

  it("in a running sound graph, a trigger hands the pattern parsed at build to the bound sink – nothing without one", () => {
    const sink = vi.fn();
    const runtime = haptic({ settings: { pattern: "12,35,24" } } as unknown as Parameters<typeof haptic>[0]);
    runtime.fire!("trigger");
    expect(sink).not.toHaveBeenCalled(); // the editor binds no sink: an author's Fire never vibrates the device
    const unbind = bindHapticSink(sink);
    runtime.fire!("trigger");
    runtime.fire!("other");
    unbind();
    runtime.fire!("trigger");
    expect(sink.mock.calls).toEqual([[[12, 35, 24]]]);
  });
});
