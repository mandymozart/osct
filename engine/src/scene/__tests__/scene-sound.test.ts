import { Group, PerspectiveCamera, Quaternion, Vector3 } from "three";
import { expect, it, vi } from "vitest";
import type { SoundData } from "@shared/types/sound";
import * as audio from "../../audio/context";
import type { SpatialAudioRoute } from "../../audio/spatial-audio";
import type { EntityData, Target } from "../../types";
import { SceneSound, sameVisualEntity } from "../scene-sound";
import type { ArView } from "../view";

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
