import { Group, PerspectiveCamera, Quaternion, Vector3 } from "three";
import { expect, it, vi } from "vitest";
import * as spatial from "../../audio/claw-spatial-audio";
import { pluginSoundSpecs, type SoundData } from "@shared/types/sound";
import type { SoundOptions } from "../../audio/sound";
import * as audio from "../../audio/context";
import type { SpatialAudioRoute } from "../../audio/spatial-audio";
import type { EntityData, Target } from "../../types";
import { SceneSound, sameVisualEntity } from "../scene-sound";
import type { ArView } from "../view";
import { runtimeApi } from "../plugin-runtime";

const { graph } = vi.hoisted(() => ({ graph: vi.fn() }));
vi.mock("../../audio/context", () => ({
  acquireAudio: () => ({ graph, context: { sampleRate: 48000, currentTime: 0 }, running: true, graphReady: true, unlock: async () => {}, release: () => {} }),
}));
vi.mock("../../content/game-config", async importOriginal => ({
  ...await importOriginal<typeof import("../../content/game-config")>(),
  getExperience: () => ({}),
  getScene: () => ({
    logic: { sound: { modules: {}, links: [
      { from: { at: "screen/2", item: "out" }, to: { at: "page", item: "in" } },
    ] } },
  }),
  getPlugins: () => [],
}));

it("unlocks sound on a click consumed by editor UI and releases all its listeners", () => {
  const target = document.createElement("div");
  const button = target.appendChild(document.createElement("button"));
  button.addEventListener("click", event => event.stopPropagation());
  const add = vi.spyOn(target, "addEventListener");
  const remove = vi.spyOn(target, "removeEventListener");
  const sound = new SceneSound({
    content: null, view: null, found: new Set(), clockHeld: false, running: false,
    container: {} as HTMLElement, asset: () => undefined, soundEnabled: () => true,
    entityOf: () => undefined, passesOf: () => [],
  });
  const unlock = vi.spyOn(sound, "unlockSound").mockResolvedValue();
  sound.listen(target);
  button.click();
  expect(unlock).toHaveBeenCalledOnce();
  expect(add.mock.calls.map(([name]) => name)).toEqual(["click", "pointerdown", "pointermove", "pointerup", "pointercancel"]);
  sound.unlisten(target);
  expect(remove.mock.calls).toEqual(add.mock.calls);
  button.click();
  expect(unlock).toHaveBeenCalledOnce();
});

it.each(["standalone", "instrument"])("tunes %s settings in the playing graph and replaces only a structurally changed graph", async kind => {
  const instance = () => ({ tune: vi.fn(), syncPresets: vi.fn(), dispose: vi.fn(), hold: vi.fn(), mute: vi.fn() });
  const sceneGraph = instance(), experienceGraph = instance(), replacement = instance();
  const graph = vi.fn().mockReturnValueOnce(experienceGraph).mockReturnValueOnce(sceneGraph).mockReturnValue(replacement);
  const lease = vi.spyOn(audio, "acquireAudio").mockReturnValue({
    context: { sampleRate: 48000, currentTime: 0 } as AudioContext,
    running: true, graphReady: true, time: 1, unlock: vi.fn(), graph, sample: vi.fn(), play: vi.fn(), release: vi.fn(),
  });
  try {
    const host = { content: { sceneId: "door", anchors: [], targets: [] }, view: null, found: new Set(["target"]),
      clockHeld: false, running: true, container: document.createElement("div"), asset: () => undefined, passesOf: () => [],
      soundEnabled: () => true, entityOf: () => undefined };
    const stage = new SceneSound(host);
    const before: SoundData = { modules: { amp: { module: "vca", values: { gain: 0.8 } } }, links: [] };
    const after: SoundData = { modules: { amp: { module: "vca", values: { gain: 0.25 } } }, links: [] };
    if (kind === "instrument") {
      const member = { members: ["amp"], interface: { gain: { at: "amp", item: "gain" }, out: { at: "amp", item: "out" } } };
      const instrument = { id: "test", revision: 1, name: "Amp", output: "out", controls: { gain: { label: "Gain", default: 0.8 } } };
      before.compounds = { ampGroup: { ...member, instrument } };
      after.compounds = { ampGroup: { ...member, instrument: { ...instrument, values: { gain: 0.25 } } } };
    }
    stage.syncSound("door", before, before);
    await stage.unlockSound();
    stage.syncSound("door", after, before);
    stage.syncSound("door", structuredClone(after), structuredClone(before));
    stage.syncSound("elsewhere", before, undefined);
    expect(graph).toHaveBeenCalledTimes(2);
    expect(sceneGraph.tune.mock.calls).toEqual([["amp", { gain: 0.25 }, []]]);
    expect(experienceGraph.tune).not.toHaveBeenCalled();
    stage.syncSound("door", after, { ...before, modules: { amp: { module: "vca" } } });
    expect(experienceGraph.tune).toHaveBeenCalledWith("amp", {}, ["gain"]);
    stage.syncSound("door", { ...after, links: [{ from: { at: "amp", item: "out" }, to: { at: "master", item: "in" } }] }, before);
    expect(graph).toHaveBeenCalledTimes(3);
    expect(sceneGraph.dispose).toHaveBeenCalledTimes(1);
    expect(experienceGraph.dispose).not.toHaveBeenCalled();
    expect(host.found).toEqual(new Set(["target"]));
  } finally { lease.mockRestore(); }
});

it("keeps the playing placed Claw and its video when only a nested sound component changes", () => {
  const tree: EntityData = { type: "video", assets: [], children: [{ type: "model", assets: [],
    components: [{ type: "sound", module: "sampler", values: { pitch: 2 } }] }] };
  const edited = structuredClone(tree);
  edited.children![0].components![0].values = { pitch: -3 };
  expect(sameVisualEntity(tree, edited)).toBe(true);
  edited.children![0].name = "another node";
  expect(sameVisualEntity(tree, edited)).toBe(false);
});

it("supplies the placed Claw and current camera world poses to the selected renderer", async () => {
  const axis = new Vector3(0, 0, 1);
  const turn = new Quaternion().setFromAxisAngle(axis, Math.PI / 2);
  const anchor = new Group();
  anchor.matrixAutoUpdate = false;
  anchor.matrix.compose(new Vector3(1, 2, 3), turn, new Vector3(.2, .2, .2));
  const claw = new Group();
  claw.position.set(2, 0, 0);
  claw.quaternion.copy(turn);
  anchor.add(claw);

  const cameraRig = new Group();
  cameraRig.position.set(-2, 0, 3);
  cameraRig.quaternion.copy(turn);
  const camera = new PerspectiveCamera();
  camera.position.set(0, 1, 0);
  cameraRig.add(camera);
  let view = { camera } as ArView;
  const target = { id: "screen" } as Target;
  const sceneId = "the-switch";
  const found = new Set([target.id]);
  const dispose = vi.fn();
  graph.mockReturnValue({ mute: vi.fn(), dispose });
  const select = vi.fn((scene: string, address: string) =>
    scene === sceneId && address === "screen/2" ? vi.fn() : undefined);
  const sound = new SceneSound({
    content: {
      sceneId, targets: [target],
      anchors: [{ group: anchor, target, entity: { object: anchor, type: "group", nodes: { "2": claw } } }],
    },
    get view() { return view; },
    found, clockHeld: false, running: true,
    container: document.createElement("div"), asset: () => undefined,
    passesOf: () => [], soundEnabled: () => true,
    entityOf: () => ({ type: "group", children: [
      { type: "group" },
      { type: "group" },
      { type: "group", components: [{ type: "sound", module: "librarySampler" }] },
    ] } as EntityData),
  }, select);

  sound.openSceneSound(sceneId);
  await sound.unlockSound();
  expect(select).toHaveBeenCalledExactlyOnceWith(sceneId, "screen/2");
  const routes = graph.mock.lastCall![1].spatialAudio as ReadonlyMap<string, SpatialAudioRoute>;
  const readPoses = routes.get("screen/2")!.readPoses;
  const initial = readPoses()!;
  expect(new Vector3(...initial.source.positionMetres).distanceTo(new Vector3(1, 2.4, 3))).toBeLessThan(1e-10);
  expect(new Vector3(...initial.listener.positionMetres).distanceTo(new Vector3(-3, 0, 3))).toBeLessThan(1e-10);
  expect(new Quaternion(...initial.source.orientation).angleTo(turn.clone().multiply(turn))).toBeCloseTo(0);
  expect(new Quaternion(...initial.listener.orientation).angleTo(turn)).toBeCloseTo(0);

  const replacement = new PerspectiveCamera();
  replacement.position.set(0, 4, 5);
  view = { camera: replacement } as ArView;
  anchor.matrix.setPosition(2, 0, -1);
  const moved = readPoses()!;
  expect(new Vector3(...moved.source.positionMetres).distanceTo(new Vector3(2, .4, -1))).toBeLessThan(1e-10);
  expect(moved.listener.positionMetres).toEqual([0, 4, 5]);
  expect(moved.listener.orientation).toEqual([0, 0, 0, 1]);
  expect(initial.listener.positionMetres[0]).toBeCloseTo(-3);
  found.clear();
  expect(readPoses()).toBeNull();
  sound.closeScene();
  expect(dispose).toHaveBeenCalledOnce();
});

it("hands a Spatial insert the Claw renderer at its node's pose with its Width and the experience's one output mode (#478)", async () => {
  const root = new Group();
  root.position.set(1, 2, 3);
  const marker = new Group();
  marker.position.x = .25;
  root.add(marker);
  const camera = new PerspectiveCamera();
  camera.position.z = 4;
  let view = { camera } as ArView;
  const target = { id: "screen" } as Target;
  const sceneId = "the-switch";
  const found = new Set([target.id]);
  const dispose = vi.fn();
  graph.mockReturnValue({ mute: vi.fn(), dispose, live: new Map(), tune: vi.fn() });
  pluginSoundSpecs.set("spatialProof", { description: "Spatial proof", spatial: true,
    interface: { in: { signal: "audio" }, width: { signal: "control", min: 0, max: 10, default: .2 }, out: { signal: "audio", direction: "out" } } });
  let entity = { type: "group", children: [
    { type: "group" }, { type: "group" },
    { type: "model", components: [{ type: "sound", module: "librarySampler" }],
      children: [{ type: "group", components: [{ type: "sound", module: "spatialProof", values: { width: .2 } }] }] },
  ] } as EntityData;
  const controller = { createRenderer: vi.fn(() => "renderer"), setWidthMetres: vi.fn(), setMode: vi.fn(), setDistance: vi.fn() };
  const create = vi.spyOn(spatial, "createClawSpatialAudio").mockReturnValue(controller as never);
  try {
    const sound = new SceneSound({
      content: { sceneId, targets: [target], anchors: [{ group: root, target, entity: { object: root, type: "group", nodes: { "2.0": marker } } }] },
      get view() { return view; },
      found, clockHeld: false, running: true,
      container: document.createElement("div"), asset: () => undefined,
      passesOf: () => [], soundEnabled: () => true,
      entityOf: () => entity,
    });
    sound.openSceneSound(sceneId);
    await sound.unlockSound();
    const options = graph.mock.lastCall![1] as SoundOptions;
    // only the insert's address has a host; the sampler it follows has none (it plays through the insert's wires)
    expect(options.spatialHost!("screen/2")).toBeUndefined();
    const host = options.spatialHost!("screen/2.0")!;
    expect(create).toHaveBeenCalledExactlyOnceWith({ widthMetres: .2, mode: "speakers" });
    const tap = { output: {} as AudioNode, channelCount: 2 };
    expect(host.createRenderer(tap)).toBe("renderer");
    expect(controller.createRenderer).toHaveBeenCalledWith(expect.objectContaining({ sampleRate: 48000 }), tap);
    host.setWidthMetres(.4);
    expect(controller.setWidthMetres).toHaveBeenLastCalledWith(.4);
    const graphs = graph.mock.calls.length;
    expect(sound.spatialSources()).toEqual(["screen/2.0"]);
    expect(host.readPoses()).toEqual({
      source: { positionMetres: [1.25, 2, 3], orientation: [0, 0, 0, 1] },
      listener: { positionMetres: [0, 0, 4], orientation: [0, 0, 0, 1] },
    });
    // #474: the pose relative to the listener – ahead (−z), a little to the right
    const [pose] = sound.spatialPoses();
    expect(pose.address).toBe("screen/2.0");
    expect(pose.origin).toBe("content");
    expect(pose.widthMetres).toBe(.2);
    expect(pose.relative!.positionMetres.map(v => +v.toFixed(6))).toEqual([1.25, 2, -1]);
    expect(pose.relative!.bearingRadians).toBeCloseTo(Math.atan2(1.25, 1));
    expect(pose.relative!.axisRadians).toBeCloseTo(0);
    expect(pose.target).toBe("screen");
    expect(pose.sourcePath).toEqual([2, 0]);
    expect(pose.authored).toBeNull();
    expect(sound.spatialDistanceModel()).toEqual({ model: "inverse", refDistanceMetres: .25, rolloff: 1, fadeSeconds: .05 });

    // A Width edit tunes the playing graph (no rebuild); the node moves live; the output mode is the experience's
    entity = structuredClone(entity);
    ((entity.children![2].children![0] as EntityData).components![0] as unknown as { values: Record<string, number> }).values.width = .4;
    sound.override("screen", target);
    marker.position.x = .5;
    view = { camera: new PerspectiveCamera() } as ArView;
    expect(host.readPoses()?.source.positionMetres).toEqual([1.5, 2, 3]);
    expect(sound.spatialPoses()[0].widthMetres).toBe(.4);
    expect(graph.mock.calls.length).toBe(graphs);
    sound.setOutputMode("headphones");
    expect(sound.outputMode()).toBe("headphones");
    expect(controller.setMode).toHaveBeenLastCalledWith("headphones");
    found.clear();
    expect(host.readPoses()).toBeNull();
    expect(sound.spatialPoses()[0].relative).toBeNull();
    const authored = sound.spatialPoses()[0].authored!;
    expect(authored.positionTargetWidths.map(v => +v.toFixed(6))).toEqual([.5, 0, 0]);
    expect(authored.axisRadians).toBeCloseTo(0);
    sound.closeScene();
    expect(dispose).toHaveBeenCalledOnce();
  } finally {
    create.mockRestore();
    pluginSoundSpecs.delete("spatialProof");
  }
});

it("takes one emission to several placements as one occurrence – all of them or none – and keeps a single wire immediate (#475)", async () => {
  const fires: string[] = [];
  const handles: Array<{ who: string; frame: number; cancel: ReturnType<typeof vi.fn> }> = [];
  let decline = "";
  const instance = (wires: Array<[string, string]>) => (_: SoundData, options: SoundOptions) => {
    const stops = wires.map(([event, who]) => options.listen!({ event }, () => fires.push(who), frame => {
      if (decline === who) return undefined;
      const handle = { who, frame, cancel: vi.fn() };
      handles.push(handle);
      return handle;
    }));
    return { mute: vi.fn(), hold: vi.fn(), syncPresets: vi.fn(), dispose: () => stops.forEach(stop => stop()) };
  };
  const graph = vi.fn().mockImplementationOnce(instance([["ping", "book"]])).mockImplementationOnce(instance([["ping", "a"], ["ping", "b"], ["pong", "solo"]]));
  const clock = { sampleRate: 48000, currentTime: 0 } as AudioContext;
  const lease = vi.spyOn(audio, "acquireAudio").mockReturnValue({
    context: clock, running: true, graphReady: true, time: 1, unlock: vi.fn(), graph, sample: vi.fn(), play: vi.fn(), release: vi.fn(),
  });
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const stage = new SceneSound({ content: { sceneId: "door", anchors: [], targets: [] }, view: null, found: new Set(["t"]),
    clockHeld: false, running: true, container: document.createElement("div"), asset: () => undefined, passesOf: () => [],
    soundEnabled: () => true, entityOf: () => undefined });
  const events = runtimeApi("ingress proof").events;
  try {
    const data: SoundData = { modules: {}, links: [] };
    stage.syncSound("door", data, { ...data });
    await stage.unlockSound();
    events.emit("ping");
    // the experience's and the scene's placements: one frame (guard 256 + 20 ms), none fired on its own
    expect(handles.map(h => [h.who, h.frame])).toEqual([["book", 1216], ["a", 1216], ["b", 1216]]);
    expect(fires).toEqual([]);
    decline = "b";
    events.emit("ping");
    expect(handles.slice(3).map(h => [h.who, h.cancel.mock.calls.length])).toEqual([["book", 1], ["a", 1]]);
    expect(fires).toEqual([]);
    events.emit("pong");
    expect(fires).toEqual(["solo"]);
  } finally {
    stage.closeScene(); stage.release(); lease.mockRestore(); warn.mockRestore();
  }
});
