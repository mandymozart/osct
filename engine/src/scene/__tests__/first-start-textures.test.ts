import { describe, expect, it, vi } from "vitest";
import { ArState } from "../../types/index";

vi.mock("../../content/game-config", async importOriginal => ({
  ...await importOriginal<typeof import("../../content/game-config")>(),
  getScene: (id: string) => ({ id }),
  getAssets: () => [],
  getTargets: () => [],
  getPlugins: () => [],
}));

const release = vi.fn();
const holdFileLoads = vi.fn(() => release);
vi.mock("../textures", async importOriginal => ({ ...await importOriginal<typeof import("../textures")>(), holdFileLoads }));

const { ArScene } = await import("../ar-scene");

/** A scene with a stub view and a tracker whose camera start succeeds or fails */
const sceneWith = (holdFirstTextures: boolean, camera: () => Promise<void> = async () => {}) => {
  holdFileLoads.mockClear();
  release.mockClear();
  const scene = new ArScene(document.createElement("div"), { holdFirstTextures, createTracker: () => { throw new Error("the test sets the tracker"); } });
  const internals = scene as unknown as { view: unknown; tracker: unknown };
  const tracker = {
    hasCamera: false, tracking: false, cameraVideo: null,
    startCamera: vi.fn(async () => { await camera(); tracker.hasCamera = true; }),
    loadTargets: vi.fn(async () => {}), prepareTargets: vi.fn(), growTargets: vi.fn(), stopTracking: vi.fn(),
    stop: vi.fn(() => { tracker.hasCamera = false; }), pause: vi.fn(), resume: vi.fn(), fit: vi.fn(), gradeCamera: vi.fn(),
  };
  internals.view = { scene: { add: () => {}, remove: () => {}, userData: {} }, resize: () => {}, start: () => {}, stop: () => {}, setPasses: () => {}, dispose: () => {} };
  internals.tracker = tracker;
  return { scene, tracker };
};

describe("ArScene: the first start's file textures wait for the scan (#300 step 4)", () => {
  it("the reader holds from the first scene until ready, once – later switches do not hold", async () => {
    const { scene } = sceneWith(true);
    const ready = vi.fn(() => expect(release).toHaveBeenCalledTimes(1));
    scene.on("ready", ready);
    void scene.load("a");
    await scene.setState(ArState.RUNNING);
    expect(holdFileLoads).toHaveBeenCalledTimes(1);
    expect(ready).toHaveBeenCalledTimes(1);
    await scene.load("b");
    expect(holdFileLoads).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
    await scene.dispose();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("a failed start releases the hold", async () => {
    const { scene } = sceneWith(true, async () => { throw new Error("Camera unavailable"); });
    void scene.load("a");
    await scene.setState(ArState.RUNNING);
    expect(scene.status).toBe("error");
    expect(holdFileLoads).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("a teardown before ready releases the hold", async () => {
    let started!: () => void;
    const { scene } = sceneWith(true, () => new Promise<void>(resolve => { started = resolve; }));
    void scene.load("a");
    void scene.setState(ArState.RUNNING);
    await vi.waitFor(() => expect(holdFileLoads).toHaveBeenCalledTimes(1));
    const disposed = scene.dispose();
    started();
    await disposed;
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("the editor's stage never holds", async () => {
    const { scene } = sceneWith(false);
    void scene.load("a");
    await scene.setState(ArState.RUNNING);
    expect(scene.status).toBe("running");
    expect(holdFileLoads).not.toHaveBeenCalled();
  });

  it("RUNNING before any load (a scan link before the visits run) tears nothing down; the load that follows starts it", async () => {
    const createTracker = vi.fn(() => { throw new Error("not before a load"); });
    const scene = new ArScene(document.createElement("div"), { holdFirstTextures: true, createTracker });
    const internals = scene as unknown as { view: unknown; tracker: unknown; teardown: () => void };
    const teardown = vi.spyOn(internals, "teardown");
    await scene.setState(ArState.RUNNING);
    expect(teardown).not.toHaveBeenCalled();
    expect(createTracker).not.toHaveBeenCalled();
    expect(holdFileLoads).not.toHaveBeenCalled();
    expect(scene.status).toBe("idle");
    // The first load: built and started (the stubs stand in for the view and tracker ensureView would create)
    const { tracker } = sceneWith(true);
    internals.view = { scene: { add: () => {}, remove: () => {}, userData: {} }, resize: () => {}, start: () => {}, stop: () => {}, setPasses: () => {}, dispose: () => {} };
    internals.tracker = tracker;
    await scene.load("a");
    expect(scene.status).toBe("running");
    expect(tracker.loadTargets).toHaveBeenCalledTimes(1);
    await scene.dispose();
    expect(teardown).toHaveBeenCalledTimes(1);
  });
});
