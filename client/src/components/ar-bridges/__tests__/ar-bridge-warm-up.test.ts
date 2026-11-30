import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GameStoreService, PreloaderService } from "@/services";

const prefetchTrackingEngine = vi.fn(async (_priority?: string) => {});
vi.mock("../xr8-base", () => ({ prefetchTrackingEngine, XR8_BASE: "/assets/xr8/" }));

const warmUp = vi.fn(async () => true);
vi.mock("../lazy-ar-scene", () => ({
  LazyArScene: class {
    status = "idle";
    sceneId = null;
    warmUp = warmUp;
    on() { return () => {}; }
    async load() {}
    async setState() {}
    async dispose() {}
  },
}));

const { ArBridge } = await import("../ar-bridge");

describe("<ar-bridge> warm-up: the tracking engine by trigger (#300)", () => {
  const game = GameStoreService.getInstance();
  let bridge: HTMLElement;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(PreloaderService.getInstance(), "preloadScene").mockResolvedValue(undefined as never);
    ArBridge.sceneFactory = null;
    prefetchTrackingEngine.mockClear();
    warmUp.mockClear();
    game.startLoading();
    bridge = document.createElement("ar-bridge");
    document.body.appendChild(bridge);
  });

  afterEach(() => {
    bridge.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("fetches the engine at low priority at app ready, without the warm-up's delay; the AR chunk keeps it", async () => {
    expect(prefetchTrackingEngine).not.toHaveBeenCalled();
    game.finishLoading();
    expect(prefetchTrackingEngine).toHaveBeenCalledTimes(1);
    expect(prefetchTrackingEngine).toHaveBeenCalledWith("low");
    expect(warmUp).not.toHaveBeenCalled();
    await vi.runAllTimersAsync();
    expect(warmUp).toHaveBeenCalledTimes(1);
  });
});
