import { describe, expect, it, vi } from "vitest";
import { type ArError, ArState, CameraStartCancelled, ErrorCode } from "../../types/index";

vi.mock("../../content/game-config", async importOriginal => ({
  ...await importOriginal<typeof import("../../content/game-config")>(),
  getScene: (id: string) => ({ id }),
  getAssets: () => [],
  getTargets: () => [],
  getPlugins: () => [],
}));

const { ArScene } = await import("../ar-scene");

interface Internals {
  view: unknown;
  tracker: unknown;
  assets: { load: (...args: unknown[]) => Promise<void> };
}

const deferred = <T = void>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  promise.catch(() => {}); // a start nobody awaits any more (stopped) is no unhandled rejection
  return { promise, resolve, reject };
};

/** A tracker whose camera start the test settles, counting what the scene asks of it */
const fakeTracker = () => {
  let start = deferred();
  const tracker = {
    hasCamera: false,
    tracking: false,
    cameraVideo: null,
    calls: [] as string[],
    startCamera: vi.fn(() => {
      tracker.calls.push("startCamera");
      return start.promise.then(() => { tracker.hasCamera = true; });
    }),
    loadTargets: vi.fn(async () => { tracker.calls.push("loadTargets"); }),
    prepareTargets: vi.fn(),
    growTargets: vi.fn(),
    stopTracking: vi.fn(),
    stop: vi.fn(() => {
      tracker.calls.push("stop");
      tracker.hasCamera = false;
      start.reject(new CameraStartCancelled());
      start = deferred();
    }),
    pause: vi.fn(),
    resume: vi.fn(),
    fit: vi.fn(),
    gradeCamera: vi.fn(),
    settle: () => start,
  };
  return tracker;
};

/** A scene with a stub view and the fake tracker, its asset load held until the test releases it */
const sceneWith = () => {
  const scene = new ArScene(document.createElement("div"), { createTracker: () => { throw new Error("the test sets the tracker"); } });
  const internals = scene as unknown as Internals;
  const tracker = fakeTracker();
  internals.view = { scene: { add: () => {}, remove: () => {}, userData: {} }, resize: () => {}, start: () => {}, stop: () => {}, setPasses: () => {}, dispose: () => {} };
  internals.tracker = tracker;
  const assets = deferred();
  vi.spyOn(internals.assets, "load").mockImplementation(() => { tracker.calls.push("assets"); return assets.promise; });
  const errors: Array<ArError | undefined> = [];
  scene.on("status", (status, error) => { if (status === "error") errors.push(error); });
  return { scene, tracker, assets, errors };
};

describe("ArScene: camera and engine start beside the scene's assets (#300)", () => {
  it("a slow asset load no longer delays the camera start; tracking waits for both", async () => {
    const { scene, tracker, assets } = sceneWith();
    void scene.load("s");
    const running = scene.setState(ArState.RUNNING);
    await vi.waitFor(() => expect(tracker.calls).toContain("assets"));
    expect(tracker.startCamera).toHaveBeenCalledTimes(1);
    tracker.settle().resolve();
    await Promise.resolve();
    expect(tracker.loadTargets).not.toHaveBeenCalled();
    assets.resolve();
    await running;
    expect(tracker.calls).toEqual(["startCamera", "assets", "loadTargets"]);
    expect(tracker.startCamera).toHaveBeenCalledTimes(1);
    expect(scene.status).toBe("running");
  });

  it("a failing camera is reported once, after the assets", async () => {
    const { scene, tracker, assets, errors } = sceneWith();
    void scene.load("s");
    const running = scene.setState(ArState.RUNNING);
    await vi.waitFor(() => expect(tracker.calls).toContain("assets"));
    tracker.settle().reject(new Error("Camera unavailable: NotAllowedError"));
    assets.resolve();
    await running;
    expect(errors).toEqual([{ code: ErrorCode.AR_START_FAILED, message: "AR could not start: Camera unavailable: NotAllowedError" }]);
    expect(tracker.startCamera).toHaveBeenCalledTimes(1);
    expect(scene.status).toBe("error");
  });

  it("a pause while the camera starts stops it again – no error, no camera, the scene is ready", async () => {
    const { scene, tracker, assets, errors } = sceneWith();
    void scene.load("s");
    void scene.setState(ArState.RUNNING);
    await vi.waitFor(() => expect(tracker.calls).toContain("assets"));
    const paused = scene.setState(ArState.PAUSED);
    assets.resolve();
    await paused;
    expect(tracker.stop).toHaveBeenCalledTimes(1);
    expect(tracker.hasCamera).toBe(false);
    expect(tracker.loadTargets).not.toHaveBeenCalled();
    expect(errors).toEqual([]);
    expect(scene.status).toBe("ready");
    // Running again starts the camera anew
    const running = scene.setState(ArState.RUNNING);
    await vi.waitFor(() => expect(tracker.startCamera).toHaveBeenCalledTimes(2));
    tracker.settle().resolve();
    await running;
    expect(scene.status).toBe("running");
  });

  it("a stop while the camera starts: no error, no camera", async () => {
    const { scene, tracker, assets, errors } = sceneWith();
    void scene.load("s");
    void scene.setState(ArState.RUNNING);
    await vi.waitFor(() => expect(tracker.calls).toContain("assets"));
    const stopped = scene.setState(ArState.STOPPED);
    assets.resolve();
    await stopped;
    expect(tracker.stop).toHaveBeenCalled();
    expect(tracker.hasCamera).toBe(false);
    expect(errors).toEqual([]);
  });
});
