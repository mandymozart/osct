import { expect, it, vi } from "vitest";
import * as audio from "../../audio/context";
import type { SoundData } from "@shared/types/sound";
import type { EntityData } from "../../types";
import { SceneSound, sameVisualEntity } from "../scene-sound";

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
    running: true, time: 1, unlock: vi.fn(), graph, sample: vi.fn(), play: vi.fn(), release: vi.fn(),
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
