import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ArSceneEvents, type ArStatus, CameraPermissionStatus, CARD_FLIGHT_EVENT, type CardFlightDetail, EntryCategory, ErrorCode, type IArScene, LoadingState, ArState, TARGET_UNLOCKED_EVENT } from "@/types";
import { GameStoreService, PreloaderService, SubtitleService, UpdateService } from "@/services";
import { getEntry, getScenes, getTargets } from "@/utils/game-config";
import { getArError } from "@engine/utils/camera-debug";
import { getPreparedWindow } from "@engine/utils/prepared-scenes";
import { targetWithVideo } from "@/test/content-fixtures";
import { readerVisits, startReaderVisits } from "@/services/reader-visits";

const { ArBridge } = await import("../ar-bridge");

/** Records calls, lets the test emit scene events */
class FakeArScene implements IArScene {
  status: ArStatus = "idle";
  sceneId: string | null = null;
  loads: string[] = [];
  states: ArState[] = [];
  disposed = false;
  private listeners = new Map<keyof ArSceneEvents, Array<(...args: any[]) => void>>();

  generations: Array<number | undefined> = [];
  async load(sceneId: string, generation?: number) { this.loads.push(sceneId); this.generations.push(generation); this.sceneId = sceneId; }
  async setState(state: ArState) { this.states.push(state); }
  celebrated: string[] = [];
  async dispose() { this.disposed = true; }
  celebrate(targetId: string) { this.celebrated.push(targetId); }
  flown: string[] = [];
  flyCard(targetId: string) { this.flown.push(targetId); return Promise.resolve(true); }
  async refresh() {}
  sampleColor() { return null; }
  inspect() { return null; }
  overrides: Array<[string, unknown]> = [];
  overrideEntity(targetId: string, entity: unknown) { this.overrides.push([targetId, entity]); }
  overridePasses() {}
  setPostProcessing() {}
  on<E extends keyof ArSceneEvents>(event: E, listener: ArSceneEvents[E]) {
    const list = this.listeners.get(event) ?? [];
    list.push(listener);
    this.listeners.set(event, list);
    return () => this.listeners.set(event, list.filter(l => l !== listener));
  }
  emit<E extends keyof ArSceneEvents>(event: E, ...args: Parameters<ArSceneEvents[E]>) {
    this.listeners.get(event)?.forEach(l => l(...args));
  }
  get lastState() { return this.states[this.states.length - 1]; }
}

describe("<ar-bridge>", () => {
  const game = GameStoreService.getInstance();
  // A scene with AR content (the tests celebrate an entity) and any other scene to switch to
  const scene1 = getScenes().find(s => s.id === targetWithVideo().target.sceneId)!;
  const scene2 = getScenes().find(s => s.id !== scene1.id)!;
  let scene: FakeArScene;
  let bridge: HTMLElement;
  let stopVisits: () => void;

  beforeEach(() => {
    localStorage.clear();
    game.history.reset();
    game.router.navigate("/");
    game.scenes.switchScene(scene1.id);
    stopVisits = startReaderVisits();
    scene = new FakeArScene();
    ArBridge.sceneFactory = () => scene;
    bridge = document.createElement("ar-bridge");
    document.body.appendChild(bridge);
  });

  afterEach(() => {
    bridge.remove();
    stopVisits();
    ArBridge.sceneFactory = null;
    document.body.classList.remove("ar-active");
    vi.restoreAllMocks();
  });

  it("loads the current scene and follows scene switches", () => {
    expect(scene.loads).toEqual([scene1.id]);
    game.scenes.switchScene(scene2.id);
    expect(scene.loads).toEqual([scene1.id, scene2.id]);
  });

  it("runs the camera only in scan mode (paused in consultation and overlays, stopped at home)", () => {
    expect(scene.lastState).toBe(ArState.STOPPED);
    game.router.navigate("/scene");
    expect(scene.lastState).toBe(ArState.RUNNING);
    game.router.navigate("/entries");
    expect(scene.lastState).toBe(ArState.PAUSED);
    game.router.navigate("/scene");
    game.router.navigate("/not-found");
    expect(scene.lastState).toBe(ArState.PAUSED);
    game.router.navigate("/tutorial", { key: "step", value: "0" });
    expect(scene.lastState).toBe(ArState.STOPPED);
  });

  it("maps found / lost targets to the store (and unlocks them)", () => {
    const target = getTargets(scene1.id)[0];
    scene.emit("targetFound", target.id);
    expect(game.state.trackedTargets).toEqual([target.id]);
    expect(game.history.isUnlocked(target.id)).toBe(true);
    scene.emit("targetLost", target.id);
    expect(game.state.trackedTargets).toEqual([]);
  });

  it("the first find unlocks: discovery animation (entity) and the unlock event – only once", () => {
    const [withEntity] = getTargets(scene1.id).filter(t => t.entity);
    const unlocked: string[] = [];
    const listener = (e: Event) => unlocked.push((e as CustomEvent<{ targetId: string }>).detail.targetId);
    document.addEventListener(TARGET_UNLOCKED_EVENT, listener);

    scene.emit("targetFound", withEntity.id);
    expect(scene.celebrated).toEqual([withEntity.id]);
    expect(unlocked).toEqual([withEntity.id]);
    expect(game.history.isUnlocked(withEntity.id)).toBe(true);

    scene.emit("targetLost", withEntity.id);
    scene.emit("targetFound", withEntity.id);
    expect(scene.celebrated).toEqual([withEntity.id]);
    expect(unlocked).toEqual([withEntity.id]);
    document.removeEventListener(TARGET_UNLOCKED_EVENT, listener);
  });

  it("flies a glossary card as soon as its target is found in scan mode, opens the entry when it landed (#285)", async () => {
    const glossary = getScenes().flatMap(s => getTargets(s.id))
      .find(t => !t.entity && getEntry(t.entryId)?.category === EntryCategory.Glossary)!;
    const flights: boolean[] = [];
    const listener = (e: Event) => flights.push((e as CustomEvent<CardFlightDetail>).detail.flying);
    document.addEventListener(CARD_FLIGHT_EVENT, listener);

    // Not in consultation mode
    game.router.navigate("/entries");
    scene.emit("targetFound", glossary.id);
    expect(scene.flown).toEqual([]);

    game.router.navigate("/scene");
    scene.emit("targetFound", glossary.id);
    await vi.waitFor(() => expect(game.state.currentRoute?.slug).toBe("/entry"));
    expect(scene.flown).toEqual([glossary.id]);
    expect(flights).toEqual([true, false]);

    // Back in the scan with the page still in view: found again, but no second flight until it has left the camera
    game.router.navigate("/scene");
    scene.emit("targetLost", glossary.id);
    scene.emit("targetFound", glossary.id);
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(scene.flown).toEqual([glossary.id]);

    // It left the camera a while after the return: the next find flies again
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 5000);
    scene.emit("targetLost", glossary.id);
    scene.emit("targetFound", glossary.id);
    await vi.waitFor(() => expect(scene.flown).toEqual([glossary.id, glossary.id]));
    document.removeEventListener(CARD_FLIGHT_EVENT, listener);
  });

  it("no card for a target with an AR entity or another category", async () => {
    game.router.navigate("/scene");
    const others = getScenes().flatMap(s => getTargets(s.id))
      .filter(t => t.entity || getEntry(t.entryId)?.category !== EntryCategory.Glossary).slice(0, 3);
    others.forEach(t => scene.emit("targetFound", t.id));
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(scene.flown).toEqual([]);
  });

  it("a tapped entity opens its entry in scan mode (= consulted), not elsewhere", () => {
    const target = getTargets(scene1.id).find(t => t.entity)!;
    game.router.navigate("/about");
    scene.emit("targetTapped", target.id, false);
    expect(game.state.currentRoute?.page).toBe("about");

    game.router.navigate("/scene");
    scene.emit("targetTapped", target.id, false);
    expect(game.state.currentRoute?.page).toBe("entry");
    expect(game.state.currentRoute?.param?.value).toBe(target.entryId);
  });

  it("a tap the entity used itself (a video paused or played, #290) opens nothing", () => {
    const target = getTargets(scene1.id).find(t => t.entity)!;
    game.router.navigate("/scene");
    scene.emit("targetTapped", target.id, true);
    expect(game.state.currentRoute?.page).toBe("scene");
  });

  it("reports the AR status, shows loading while building / starting, marks the running scene", () => {
    scene.emit("status", "loading");
    expect(game.state.arStatus).toBe("loading");
    expect(game.state.loading).toBe(LoadingState.LOADING);

    scene.emit("status", "running");
    expect(game.state.arStatus).toBe("running");
    expect(game.state.loading).toBe(LoadingState.LOADED);
    expect(document.body.classList.contains("ar-active")).toBe(true);

    scene.emit("status", "paused");
    expect(document.body.classList.contains("ar-active")).toBe(false);
  });

  it("refreshes the camera permission when AR fails", () => {
    const check = vi.spyOn(game.camera, "checkPermission").mockResolvedValue(false);
    scene.emit("status", "error", { code: ErrorCode.AR_START_FAILED, message: "AR could not start: Camera unavailable: VIDEO_FAIL" });
    expect(game.state.arStatus).toBe("error");
    expect(check).toHaveBeenCalled();
    // The debug views show the message
    expect(getArError()).toBe("AR could not start: Camera unavailable: VIDEO_FAIL");
  });

  it("a failed AR load (offline) refreshes the camera permission too", () => {
    const check = vi.spyOn(game.camera, "checkPermission").mockResolvedValue(false);
    scene.emit("status", "error", { code: ErrorCode.AR_LOAD_FAILED, message: "Failed to fetch dynamically imported module" });
    expect(game.state.cameraPermission).not.toBe(CameraPermissionStatus.NOT_RESPONDING);
    expect(check).toHaveBeenCalled();
  });

  it("a failed AR load offers the reload (the new-version notice) – other AR errors do not", () => {
    vi.spyOn(game.camera, "checkPermission").mockResolvedValue(true);
    const stale = vi.spyOn(UpdateService.getInstance(), "reportStaleCode").mockImplementation(() => {});
    scene.emit("status", "error", { code: ErrorCode.AR_START_FAILED, message: "Camera unavailable" });
    expect(stale).not.toHaveBeenCalled();
    scene.emit("status", "error", { code: ErrorCode.AR_LOAD_FAILED, message: "Failed to fetch dynamically imported module" });
    expect(stale).toHaveBeenCalledTimes(1);
  });

  it("a camera without picture: the overlay's 'not responding' state, cleared once AR runs again", () => {
    const check = vi.spyOn(game.camera, "checkPermission").mockResolvedValue(true);
    scene.emit("status", "error", { code: ErrorCode.CAMERA_NOT_RESPONDING, message: "AR could not start: camera not responding (no picture after 10 s)" });
    expect(game.state.cameraPermission).toBe(CameraPermissionStatus.NOT_RESPONDING);
    expect(check).not.toHaveBeenCalled();

    scene.emit("status", "running");
    expect(check).toHaveBeenCalled();
  });

  it("preloads the content of the window the tracker holds once a scene is ready", () => {
    const preload = vi.spyOn(PreloaderService.getInstance(), "preloadScenes").mockResolvedValue([]);
    scene.emit("ready", scene1.id);
    expect(preload).toHaveBeenCalledWith(getPreparedWindow(scene1.id).map(scene => scene.id), scene1.id);
  });

  it("shows the scanning indicator while the scene scans, and hides it when removed", () => {
    const indicator = document.createElement("div");
    indicator.id = "osct-scanning";
    indicator.className = "gold-scanning hidden";
    document.body.appendChild(indicator);
    scene.emit("scanning", true);
    expect(indicator.classList.contains("hidden")).toBe(false);
    scene.emit("scanning", false);
    expect(indicator.classList.contains("hidden")).toBe(true);
    scene.emit("scanning", true);
    bridge.remove();
    expect(indicator.classList.contains("hidden")).toBe(true);
    indicator.remove();
  });

  it("hands the scene's subtitle line to the subtitles, and takes it away when removed", () => {
    const subtitles = SubtitleService.getInstance();
    subtitles.setSettings({ enabled: true });
    scene.emit("subtitle", "Hello.");
    expect(subtitles.line).toBe("Hello.");
    scene.emit("subtitle", null);
    expect(subtitles.line).toBeNull();
    scene.emit("subtitle", "Still speaking");
    bridge.remove();
    expect(subtitles.line).toBeNull();
  });

  it("disposes the scene and stops listening when removed", () => {
    bridge.remove();
    expect(scene.disposed).toBe(true);
    game.scenes.switchScene(scene2.id);
    expect(scene.loads).toEqual([scene1.id]);
  });

  describe("before the visits run (#300 step 3: the reader renders before the plugins loaded)", () => {
    let held: FakeArScene;
    let heldBridge: HTMLElement;

    beforeEach(() => {
      bridge.remove();
      stopVisits();
      held = new FakeArScene();
      ArBridge.sceneFactory = () => held;
      heldBridge = document.createElement("ar-bridge");
      document.body.appendChild(heldBridge);
    });

    afterEach(() => heldBridge.remove());

    it("no AR load leaves before the visits run; then the current scene loads with its visit's generation", () => {
      expect(held.loads).toEqual([]);
      stopVisits = startReaderVisits();
      expect(held.loads).toEqual([scene1.id]);
      expect(held.generations).toEqual([readerVisits.current!.generation]);
      expect(readerVisits.current!.sceneId).toBe(scene1.id);
    });

    it("a scene switched twice before the visits run replays only the last, with its generation; later switches follow", () => {
      game.scenes.switchScene(scene2.id);
      game.scenes.switchScene(scene1.id);
      game.scenes.switchScene(scene2.id);
      expect(held.loads).toEqual([]);
      stopVisits = startReaderVisits();
      expect(held.loads).toEqual([scene2.id]);
      const visit = readerVisits.current!;
      expect(visit.sceneId).toBe(scene2.id);
      expect(held.generations).toEqual([visit.generation]);
      game.scenes.switchScene(scene1.id);
      expect(held.loads).toEqual([scene2.id, scene1.id]);
      expect(held.generations[1]).toBe(readerVisits.current!.generation);
      expect(held.generations[1]).toBeGreaterThan(visit.generation);
    });

    it("removed before the visits run: nothing loads when they start", () => {
      heldBridge.remove();
      stopVisits = startReaderVisits();
      expect(held.loads).toEqual([]);
    });
  });
});
