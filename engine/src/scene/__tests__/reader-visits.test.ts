import { expect, it, vi } from "vitest";
import { ArScene } from "../ar-scene";
import { ReaderVisits } from "../reader-visits";
import { runtimeApi } from "../plugin-runtime";

vi.mock("../../content/game-config", () => ({
  getScene: () => ({ logic: { rules: [{ on: "sceneChanged", do: { emit: "sceneCue" } }] } }),
  getExperience: () => ({ logic: { rules: [{ on: "sceneChanged", do: { emit: "bookCue" } }] } }),
  getVariableTypes: () => new Map(),
  getTargets: () => [], getAssets: () => [], getPlugins: () => [], getPasses: () => [], getScenes: () => [],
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
