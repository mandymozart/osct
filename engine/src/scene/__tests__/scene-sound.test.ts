import { expect, it, vi } from "vitest";
import { Group, PerspectiveCamera } from "three";
import * as audio from "../../audio/context";
import * as spatial from "../../audio/claw-spatial-audio";
import type { SoundData } from "@shared/types/sound";
import type { EntityData } from "../../types";
import { SceneSound, sameVisualEntity } from "../scene-sound";
import type { SceneContent } from "../ar-scene";
import type { ArView } from "../view";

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

it("edits the playing scene or experience graph in place and replaces only a structurally changed graph", async () => {
  const instance = () => ({ tune: vi.fn(), dispose: vi.fn(), hold: vi.fn(), mute: vi.fn() });
  const sceneGraph = instance(), experienceGraph = instance(), replacement = instance();
  const graph = vi.fn().mockReturnValueOnce(experienceGraph).mockReturnValueOnce(sceneGraph).mockReturnValue(replacement);
  const lease = vi.spyOn(audio, "acquireAudio").mockReturnValue({
    running: true, time: 1, unlock: vi.fn(), graph, sample: vi.fn(), play: vi.fn(), release: vi.fn(),
  });
  try {
    const host = { content: { sceneId: "door", anchors: [], targets: [] }, view: null, found: new Set(["target"]),
      clockHeld: false, running: true, container: document.createElement("div"), asset: () => undefined, passesOf: () => [],
      soundEnabled: () => true, entityOf: () => undefined };
    const stage = new SceneSound(host);
    const before: SoundData = { modules: { amp: { module: "vca", values: { gain: 0.8 } } }, links: [] };
    const after: SoundData = { modules: { amp: { module: "vca", values: { gain: 0.25 } } }, links: [] };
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

it("reads a placed Spatial Source and the active camera, and tunes its controls on the existing graph", async () => {
  const root = new Group();
  root.position.set(1, 2, 3);
  const marker = new Group();
  marker.position.x = .25;
  root.add(marker);
  const camera = new PerspectiveCamera();
  camera.position.z = 4;
  const target = { id: "screen", imageSrc: "/screen.jpg", entryId: "screen", sceneId: "the-switch" };
  const content: SceneContent = {
    sceneId: "the-switch", targets: [target],
    anchors: [{ target, group: root, entity: { type: "group", object: root, nodes: { "2.0": marker } } }],
  };
  const found = new Set(["screen"]);
  let entity: EntityData = {
    type: "group", assets: [], children: [
      { type: "group", assets: [] }, { type: "group", assets: [] },
      { type: "model", assets: [], components: [{ type: "sound", module: "sampler" }],
        children: [{ type: "group", assets: [], spatialAudio: { widthMetres: .2 } }] },
    ],
  };
  const soundGraph = {
    tune: vi.fn(), dispose: vi.fn(), hold: vi.fn(), mute: vi.fn(), resume: vi.fn(),
    read: vi.fn(), tick: vi.fn(), base: vi.fn(), fire: vi.fn(), live: new Map(),
  };
  const graph = vi.fn<audio.AudioLease["graph"]>().mockReturnValue(soundGraph);
  const lease = vi.spyOn(audio, "acquireAudio").mockReturnValue({
    running: true, time: 1, unlock: vi.fn(), graph, sample: vi.fn(), play: vi.fn(), release: vi.fn(),
  });
  const controller = { createRenderer: vi.fn(), setWidthMetres: vi.fn(), setMode: vi.fn() };
  const renderer = vi.spyOn(spatial, "createClawSpatialAudio").mockReturnValue(controller);
  try {
    const host = { content, view: { camera } as ArView, found, clockHeld: false, running: true,
      container: document.createElement("div"), asset: () => undefined, soundEnabled: () => true,
      entityOf: () => entity, passesOf: () => [] };
    const scene = new SceneSound(host);
    scene.override("screen", target);
    await scene.unlockSound();
    const route = graph.mock.calls[0][1].spatialAudio?.get("screen/2");
    expect(route?.createRenderer).toBe(controller.createRenderer);
    expect(route?.readPoses()).toEqual({
      source: { positionMetres: [1.25, 2, 3], orientation: [0, 0, 0, 1] },
      listener: { positionMetres: [0, 0, 4], orientation: [0, 0, 0, 1] },
    });
    const before = entity;
    entity = structuredClone(entity);
    entity.children![2].children![0].spatialAudio = { widthMetres: .4, mode: "headphones" };
    expect(sameVisualEntity(before, entity)).toBe(true);
    scene.override("screen", target);
    marker.position.x = .5;
    host.view = { camera: new PerspectiveCamera() } as ArView;
    expect(route?.readPoses()?.source.positionMetres).toEqual([1.5, 2, 3]);
    expect(route?.readPoses()?.listener.positionMetres).toEqual([0, 0, 0]);
    expect(controller.setWidthMetres).toHaveBeenLastCalledWith(.4);
    expect(controller.setMode).toHaveBeenLastCalledWith("headphones");
    expect(graph).toHaveBeenCalledOnce();
    found.clear();
    expect(route?.readPoses()).toBeNull();
    scene.release();
  } finally {
    renderer.mockRestore();
    lease.mockRestore();
  }
});
