import { afterEach, describe, expect, it, vi } from "vitest";
import type { SoundData, SoundEvent, SoundPort } from "@shared/types/sound";
import { conflictingFoundWires, findCueLeaf, findCueProblems, listensToFound } from "@shared/types/find-cue";
import type { EntityData, Target } from "../../types";
import { emitCoreEvent } from "../plugin-runtime";
import { routeFeedback } from "../feedback-route";
import { SceneSound } from "../scene-sound";
import { assertGameConfiguration, GameConfigurationError } from "@shared/guards/game-config";
import { CONTENT_SCHEMA_VERSION } from "@shared/types/game-config";

/**
 * #439: a target's own find cue. The marker resolves per placed target in its effective entity, the stage's sound picks
 * one branch per admitted occurrence (placed → authored ui.found → default) and a raw found wire into the marked inlet
 * does not play it a second time.
 */

const { graph, unlock } = vi.hoisted(() => ({ graph: vi.fn(), unlock: { next: Promise.resolve() } }));
vi.mock("../../audio/context", () => ({
  acquireAudio: () => ({ graph, context: { sampleRate: 48000, currentTime: 0 }, running: true, graphReady: true,
    unlock: () => unlock.next, release: () => {}, sample: vi.fn() }),
}));

const sampler = (replaces?: "found") => ({ type: "sound" as const, module: "sampler", values: { sample: "a.wav" }, ...replaces && { replaces } });
const poster = (marked: boolean): EntityData => ({
  type: "image", assets: [], components: [],
  children: [{ type: "group", assets: [], components: [sampler(marked ? "found" : undefined)] }],
} as unknown as EntityData);
/** A and C place one shared definition (C by reference), B has no marker */
const shared = poster(true);
const entities: Record<string, EntityData> = { A: shared, B: poster(false), C: shared };

type Wire = { source: SoundEvent; fire: () => void; to?: SoundPort; stop: () => void };

function stage(options: { authored?: boolean; haptic?: boolean; visit?: { current: unknown } } = {}) {
  const wires: Wire[] = [];
  const graphs: Array<{ fire: ReturnType<typeof vi.fn>; experience: boolean; listen: (...args: unknown[]) => () => void }> = [];
  graph.mockImplementation((_data: SoundData, opts: { listen: (...args: unknown[]) => () => void; nodes?: unknown }) => {
    const instance = { fire: vi.fn(), mute: vi.fn(), hold: vi.fn(), resume: vi.fn(), dispose: vi.fn(), syncPresets: vi.fn(), tick: vi.fn() };
    graphs.push({ fire: instance.fire, experience: !opts.nodes, listen: opts.listen });
    return instance;
  });
  const found = new Set<string>(["A", "B", "C"]);
  const content = { sceneId: "s", anchors: Object.keys(entities).map(id => ({ target: { id } as Target, group: {}, entity: null })), targets: [] };
  const sound = new SceneSound({
    content: content as never, view: null, found, clockHeld: false, running: true,
    container: document.createElement("div"), asset: () => undefined, passesOf: () => [], soundEnabled: () => true,
    entityOf: target => entities[target.id], visit: options.visit && (() => options.visit!.current),
  });
  const experience: SoundData = { modules: { cue: { module: "sampler", values: { sample: "x.wav" } },
    ...options.haptic && { buzz: { module: "haptic", values: { pattern: "12,35,24" } } } },
    links: [...options.authored ? [{ from: { event: "ui.found" }, to: { at: "cue", item: "trigger" } }] : [],
      ...options.haptic ? [{ from: { event: "ui.tap" }, to: { at: "buzz", item: "trigger" } }] : []] };
  const scene: SoundData = { modules: {}, links: [{ from: { event: "targetFound" }, to: { at: "A/0", item: "trigger" } }] };
  sound.syncSound("s", scene, experience);
  /** Subscribe a compiled wire the way applySound does */
  const subscribe = (experienceGraph: boolean, source: SoundEvent, to?: SoundPort) => {
    const owner = graphs.find(item => item.experience === experienceGraph)!;
    const fire = vi.fn();
    const stop = owner.listen(source, fire, undefined, undefined, to);
    wires.push({ source, fire, to, stop });
    return fire;
  };
  return { sound, graphs, subscribe, found, scene: () => graphs.find(item => !item.experience)!, wires };
}

afterEach(() => {
  graph.mockReset();
  unlock.next = Promise.resolve();
});

describe("the find cue marker (#439)", () => {
  it("resolves per placed target: two placements of one shared entity give two addresses", () => {
    expect(findCueLeaf("A", entities.A)).toEqual({ leaf: { at: "A/0", item: "trigger" } });
    expect(findCueLeaf("C", entities.C)).toEqual({ leaf: { at: "C/0", item: "trigger" } });
    expect(findCueLeaf("B", entities.B)).toEqual({});
  });

  it("refuses two markers in one target, naming both, and a marker without a play inlet", () => {
    const twice = { ...poster(true), components: [sampler("found")] } as unknown as EntityData;
    expect(findCueProblems("A", twice)).toEqual([expect.stringMatching(/2 sound components replace the find cue \(root and children 0\)/)]);
    const vca = { type: "group", assets: [], components: [{ type: "sound", module: "vca", replaces: "found" }] } as unknown as EntityData;
    expect(findCueProblems("V", vca)).toEqual([expect.stringMatching(/no play inlet/)]);
    expect(findCueLeaf("V", vca).problem).toMatch(/no play inlet/);
  });

  it("finds the wires that would play the marked inlet again on the same found transition", () => {
    const leaf = { at: "A/0", item: "trigger" };
    const sound: SoundData = {
      modules: {},
      compounds: {
        outer: { members: ["inner"], interface: { hit: { at: "inner", item: "go" } } },
        inner: { members: ["A/0"], interface: { go: { at: "A/0", item: "trigger" } } },
      },
      links: [
        { from: { event: "found", at: "A" }, to: leaf },                         // 0 direct, scoped
        { from: { event: "targetFound" }, to: { at: "outer", item: "hit" } },     // 1 wildcard raw through nested aliases
        { from: { event: "found", at: "A/0" }, to: leaf },                       // 2 scoped child source
        { from: { event: "found", at: "B" }, to: leaf },                         // near miss: another target
        { from: { event: "found" }, to: leaf },                                  // near miss: unscoped custom "found"
        { from: { event: "found", at: "A" }, to: { at: "A/0", item: "reverse" } }, // near miss: another inlet
        { from: { event: "lost", at: "A" }, to: leaf },                          // near miss: another transition
        { from: { event: "found", at: "A" }, to: { at: "C/0", item: "trigger" } }, // near miss: another placement
      ],
    };
    expect(conflictingFoundWires(sound, "A", leaf)).toEqual([0, 1, 2]);
    expect(listensToFound({ event: "found" }, "A")).toBe(false);
  });
});

describe("the stage's feedback branch (#439)", () => {
  it("plays the declared cue once for its target, the experience's ui.found for another, the default without one", async () => {
    const { sound, subscribe, scene } = stage({ authored: true });
    await sound.unlockSound();
    const authored = subscribe(true, { event: "ui.found" });
    expect(sound.feedback.route("found", "A")).toBe("placed");
    expect(scene().fire.mock.calls).toEqual([["A/0", "trigger"]]);
    expect(authored).not.toHaveBeenCalled();
    expect(sound.feedback.route("found", "C")).toBe("placed");
    expect(scene().fire.mock.calls).toEqual([["A/0", "trigger"], ["C/0", "trigger"]]);
    expect(sound.feedback.route("found", "B")).toBe("authored");
    expect(authored).toHaveBeenCalledOnce();
    expect(scene().fire).toHaveBeenCalledTimes(2);
    // First discovery is the unlock cue: the marker does not replace it
    expect(sound.feedback.route("unlock", "A")).toBeNull();
    expect(scene().fire).toHaveBeenCalledTimes(2);

    const bare = stage();
    await bare.sound.unlockSound();
    expect(bare.sound.feedback.route("found", "B")).toBeNull();
    expect(bare.sound.feedback.route("found", "A")).toBe("placed");
  });

  it("never subscribes a ui.* haptic wire in the audio graph, and a haptic-only cue keeps its default sound (#443)", async () => {
    const { sound, subscribe } = stage({ haptic: true });
    await sound.unlockSound();
    const buzz = subscribe(true, { event: "ui.tap" }, { at: "buzz", item: "trigger" });
    expect(sound.feedback.route("tap", "")).toBeNull();
    expect(buzz).not.toHaveBeenCalled();
    // A remount (another unlock and graph) subscribes nothing either
    sound.syncSound("s", undefined, undefined);
    await sound.unlockSound();
    expect(sound.feedback.route("tap", "")).toBeNull();
  });

  it("binds the router while the stage listens and releases it after", async () => {
    const { sound, scene } = stage();
    await sound.unlockSound();
    const target = document.createElement("div");
    expect(routeFeedback("found", "A")).toBeNull();
    sound.listen(target);
    expect(routeFeedback("found", "A")).toBe("placed");
    expect(scene().fire).toHaveBeenCalledOnce();
    sound.unlisten(target);
    expect(routeFeedback("found", "A")).toBeNull();
  });

  it("skips a raw found wire into the marked inlet for that target only and keeps other listeners", async () => {
    const { sound, subscribe } = stage();
    await sound.unlockSound();
    const wildcard = subscribe(false, { event: "targetFound" }, { at: "A/0", item: "trigger" });
    const other = subscribe(false, { event: "targetFound" }, { at: "B/0", item: "trigger" });
    const scoped = subscribe(false, { event: "found", at: "A" }, { at: "A/0", item: "reverse" });
    emitCoreEvent("targetFound", { targetId: "A" });
    expect(wildcard).not.toHaveBeenCalled();
    expect(other).toHaveBeenCalledOnce();
    expect(scoped).toHaveBeenCalledOnce();
    emitCoreEvent("targetFound", { targetId: "B" });
    expect(wildcard).toHaveBeenCalledOnce();
  });

  it("keeps ui.* off the public bus and diagnoses a target-qualified feedback source", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { sound, subscribe } = stage({ authored: true });
    await sound.unlockSound();
    const qualified = subscribe(true, { event: "ui.found", at: "A" });
    const inScene = subscribe(false, { event: "ui.found" });
    expect(sound.feedback.route("found", "B")).toBe("authored");
    expect(qualified).not.toHaveBeenCalled();
    expect(inScene).not.toHaveBeenCalled();
    expect(warn.mock.calls.flat().join(" ")).toMatch(/feedback cue is an unqualified source/);
    warn.mockRestore();
  });

  it("drops a pending placed cue when the reader's visit changed before the audio was ready", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const visit = { current: { sceneId: "s", generation: 1 } as unknown };
    let release!: () => void;
    unlock.next = new Promise<void>(resolve => { release = resolve; });
    const { sound, scene } = stage({ visit });
    expect(sound.feedback.route("found", "A")).toBe("placed");
    visit.current = { sceneId: "s", generation: 2 };
    release();
    await new Promise(resolve => setTimeout(resolve));
    expect(scene().fire).not.toHaveBeenCalled();
    expect(warn.mock.calls.flat().join(" ")).toMatch(/dropped: its visit ended/);

    // The same visit still owes it: one start after readiness
    let again!: () => void;
    unlock.next = new Promise<void>(resolve => { again = resolve; });
    const fresh = stage({ visit });
    expect(fresh.sound.feedback.route("found", "A")).toBe("placed");
    again();
    await new Promise(resolve => setTimeout(resolve));
    expect(fresh.scene().fire.mock.calls).toEqual([["A/0", "trigger"]]);
    warn.mockRestore();
  });

  it("reports a failure after the choice once and does not fall back", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { sound, scene } = stage({ authored: true });
    await sound.unlockSound();
    scene().fire.mockImplementation(() => { throw new Error("provider refused"); });
    expect(sound.feedback.route("found", "A")).toBe("placed");
    expect(warn.mock.calls.flat().join(" ")).toMatch(/failed after it was chosen \(not replayed\)/);
    warn.mockRestore();
  });

  it("takes the experience or default branch when saved content marks two cues in one target", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    entities.B = { ...poster(true), components: [sampler("found")] } as unknown as EntityData;
    try {
      const { sound, scene } = stage();
      await sound.unlockSound();
      expect(sound.feedback.route("found", "B")).toBeNull();
      expect(scene().fire).not.toHaveBeenCalled();
      expect(warn.mock.calls.flat().join(" ")).toMatch(/experience's find cue plays instead/);
    } finally {
      entities.B = poster(false);
      warn.mockRestore();
    }
  });
});

describe("publish refuses an ambiguous or duplicated find cue (#439)", () => {
  const surface = { id: "surface", widthMm: 230, heightMm: 320, place: { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0 } };
  const node = (marks: number, module = "sampler") => ({
    type: "group", assets: [],
    children: Array.from({ length: marks }, () => ({ type: "group", assets: [], components: [{ type: "sound", module, values: { sample: "a.wav" }, replaces: "found" }] })),
  });
  const config = (entity: object, links: object[] = []) => ({
    version: { version: "1.0.0", timestamp: "2026-11-29T00:00:00.000Z", hash: "abc", schema: CONTENT_SCHEMA_VERSION },
    experience: { id: "b", title: "B", book: { author: "A" } },
    initialScene: "s",
    scenes: [{ id: "s", label: "S", surfaces: [surface], logic: { rules: [], sound: { modules: {}, links } } }],
    entries: ["A", "C"].map(id => ({ id, category: "glossary", title: id, scene: "s", body: "", tags: [],
      target: { id, imageSrc: `/assets/content/entries/${id}/target.jpg`, place: { x: 10, y: 10, width: 50 }, entity: { ref: "poster" } } })),
    entities: { poster: entity },
  });
  const problems = (value: object) => {
    try { assertGameConfiguration(value); return []; }
    catch (error) { if (error instanceof GameConfigurationError) return error.problems; throw error; }
  };

  it("accepts one marker per placement of a shared entity", () => {
    expect(problems(config(node(1)))).toEqual([]);
  });

  it("names both component paths of competing markers, for each placement", () => {
    const found = problems(config(node(2))).filter(problem => problem.includes("replace the find cue"));
    expect(found).toHaveLength(2);
    expect(found[0]).toMatch(/target "A".*children 0 and children 1/);
  });

  it("refuses a marker on a module without a play inlet", () => {
    expect(problems(config(node(1, "vca"))).join(" ")).toMatch(/no play inlet/);
  });

  it("refuses a found wire into the marked inlet and keeps a distinct placement's", () => {
    const listed = problems(config(node(1), [
      { from: { event: "targetFound" }, to: { at: "A/0", item: "trigger" } },
      { from: { event: "found", at: "C" }, to: { at: "A/0", item: "trigger" } },
    ]));
    expect(listed.filter(problem => problem.includes("already replaces the find cue"))).toEqual([
      expect.stringMatching(/links\[0\]: plays A\/0.trigger on target "A"'s find/),
    ]);
  });
});
