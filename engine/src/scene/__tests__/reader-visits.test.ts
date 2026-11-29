import { expect, it, vi } from "vitest";
import { Group, Matrix4 } from "three";
import { ArScene } from "../ar-scene";
import { ReaderVisits } from "../reader-visits";
import { runtimeApi } from "../plugin-runtime";

vi.mock("../../content/game-config", () => ({
  getScene: (id: string) => ({ logic: { rules: [{ on: "sceneChanged", do: [{ hide: "target:poster/mark" }, { emit: "sceneCue" }] }, ...(id === "B" ? [{ on: "targetLost", do: { emit: "lossOnB" } }] : []),
    ...(id === "P" ? [{ on: "sceneChanged", do: { "@preset": { at: "voice", preset: null } } }] : [])] } }),
  getExperience: () => ({ logic: { rules: [{ on: "sceneChanged", do: { emit: "bookCue" } },
    { on: "presetCue", do: { "@preset": { at: "book", preset: null } } }] } }),
  getVariableTypes: () => new Map(),
  getTargets: (id: string) => id.startsWith("visual") ? [{ id: "poster", entity: { type:"group", children:[{name:"mark", type:"group"}] } }] : [], getAssets: () => [], getPlugins: () => [], getPasses: () => [], getScenes: () => [],
}));

it("opens each committed visit once across camera remount and stale completion", () => {
  const visits = new ReaderVisits();
  const { events, vars } = runtimeApi("visitProof");
  const transitions: unknown[] = [];
  const sceneCue = vi.fn();
  const bookCue = vi.fn();
  const off = [
    events.on("sceneChanged", event => transitions.push(event)),
    events.on("sceneCue", sceneCue),
    events.on("bookCue", bookCue),
  ];
  try {
    const first = visits.enter("A");
    const second = visits.enter("B");
    vars.set("marker", 42, "scene");
    const detach = visits.attach(second, () => ({}));
    expect(visits.enter("B")).toBe(second);
    detach();
    expect(vars.get("marker")).toBe(42);
    const third = visits.enter("A");
    visits.attach(second, () => ({}));
    expect([first.generation, second.generation, third.generation]).toEqual([1, 2, 3]);
    expect(vars.get("marker")).not.toBe(42);
    expect(transitions).toEqual([
      { previous: null, sceneId: "A" }, { previous: "A", sceneId: "B" }, { previous: "B", sceneId: "A" },
    ]);
    expect(sceneCue).toHaveBeenCalledTimes(3);
    expect(bookCue).toHaveBeenCalledTimes(3);
  } finally {
    visits.dispose();
    off.forEach(unsubscribe => unsubscribe());
  }
});


it("holds reader @preset recalls until the visit's sound owner is bound and attached", () => {
  const visits = new ReaderVisits();
  const recalls: unknown[] = [];
  try {
    const visit = visits.enter("P");
    runtimeApi("presetProof").events.emit("presetCue");
    expect(recalls).toEqual([]);
    const unbind = visits.bindPresets((experience, at, pin) => { recalls.push([experience, at, pin]); });
    expect(recalls).toEqual([[true, "book", null]]);
    const detach = visits.attach(visit, () => ({}));
    expect(recalls).toEqual([[true, "book", null], [false, "voice", null]]);
    runtimeApi("presetProof").events.emit("presetCue");
    expect(recalls).toHaveLength(3);
    detach();
    unbind();
  } finally {
    visits.dispose();
  }
});

it("opens an editor stage once and ignores a reader attachment that completes after navigation", async () => {
  const visits = new ReaderVisits();
  const heard = vi.fn();
  const off = runtimeApi("stageProof").events.on("sceneCue", heard);
  const stage = (reader?: ReaderVisits) => {
    const ar = new ArScene(document.createElement("div"), {
      readerVisits: reader, createTracker: () => { throw Error("unexpected camera"); },
    });
    const inner = ar as unknown as {
      wantedScene: string; wantedGeneration?: number;
      ensureView(): Promise<unknown>; changeScene(id: string): Promise<void>;
    };
    return { ar, inner };
  };
  const graphics = { view: {}, tracker: { stopTracking() {} } };
  try {
    const editor = stage();
    vi.spyOn(editor.inner, "ensureView").mockResolvedValue(graphics);
    await editor.inner.changeScene("A");
    expect(heard).toHaveBeenCalledTimes(1);
    await editor.ar.dispose();
    const b = visits.enter("B");
    const reader = stage(visits);
    reader.inner.wantedScene = "B";
    reader.inner.wantedGeneration = b.generation;
    let ready!: (value: unknown) => void;
    vi.spyOn(reader.inner, "ensureView").mockImplementation(() => new Promise(resolve => { ready = resolve; }));
    const pending = reader.inner.changeScene("B");
    visits.enter("A");
    ready(graphics);
    await pending;
    expect(reader.ar.sceneId).toBeNull();
    expect(heard).toHaveBeenCalledTimes(3);
    await reader.ar.dispose();
  } finally {
    visits.dispose();
    off();
  }
});

it("does not replay a cold visit to a cue recipient bound after unlock", () => {
  const visits = new ReaderVisits();
  visits.enter("A");
  const cue = vi.fn();
  const off = runtimeApi("unlockedRecipient").events.on("sceneCue", cue);
  try {
    visits.attach(visits.current!, () => ({}));
    visits.enter("A");
    expect(cue).not.toHaveBeenCalled();
    visits.enter("B");
    expect(cue).toHaveBeenCalledTimes(1);
  } finally {
    off();
    visits.dispose();
  }
});

it("retains the current visit's visibility on replacement objects without repeating the node action", () => {
  const visits = new ReaderVisits();
  const old = visits.enter("visualOld");
  const visit = visits.enter("visualNew");
  const retired = new Group(), current = new Group(), replacement = new Group();
  const act = vi.fn(() => true);
  visits.attach(old, () => ({ object: retired }));
  const detach = visits.attach(visit, () => ({ object: current, act }));
  detach();
  visits.attach(visit, () => ({ object: replacement, act }));
  expect(retired.visible).toBe(true);
  expect(current.visible).toBe(false);
  expect(replacement.visible).toBe(false);
  expect(act).toHaveBeenCalledExactlyOnceWith("hide");
  visits.dispose();
});

it.each([false, true])("drains a tracked A anchor before opening the next visit (redirect: %s)", async redirect => {
  const visits = new ReaderVisits();
  const visit = visits.enter("A");
  const ar = new ArScene(document.createElement("div"), {
    readerVisits: visits, createTracker: () => { throw Error("no camera"); },
  });
  const inner = ar as unknown as {
    wantedScene: string; wantedGeneration: number; running: boolean;
    content: {anchors: unknown[]}; ensureView(): Promise<unknown>;
    changeScene(id: string): Promise<void>; onTrackingUpdate(id: string, matrix: Matrix4): void;
  };
  inner.wantedScene = "A"; inner.wantedGeneration = visit.generation;
  vi.spyOn(inner, "ensureView").mockResolvedValue({view:{}, tracker:{stopTracking(){}}});
  await inner.changeScene("A");
  inner.content.anchors.push({ target:{id:"tracked"}, group:new Group(), entity:null });
  inner.running = true;
  const lost = vi.fn(), onB = vi.fn();
  const unhook = ar.on("targetLost", lost);
  const { events } = runtimeApi("lossProof");
  const off = events.on("lossOnB", onB);
  const offRedirect = events.on("targetLost", () => { if (redirect) visits.enter("C"); });
  const next = vi.fn();
  const offCue = events.on("sceneCue", next);
  try {
    inner.onTrackingUpdate("tracked", new Matrix4());
    visits.enter("B");
    expect(lost).toHaveBeenCalledExactlyOnceWith("tracked");
    const expected = redirect ? "C" : "B";
    expect(visits.current).toEqual({ sceneId: expected, generation: visit.generation + 1 });
    expect(next).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ scene: expected }));
    await ar.dispose();
    expect(onB).not.toHaveBeenCalled();
  } finally { offCue(); offRedirect(); off(); unhook(); visits.dispose(); }
});
