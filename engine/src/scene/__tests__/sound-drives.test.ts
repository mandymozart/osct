import { expect, it } from "vitest";
import { AnimationClip, Group, NumberKeyframeTrack } from "three";
import { sameVisualEntity } from "../scene-sound";
import type { EntityData } from "../../types/index";
import { buildEntity } from "../entities";
import type { Target } from "../../types/index";
import type { LoadedAsset } from "../assets";

it("scrubs two independent additive drives on one joint without altering the source model", () => {
  const scene = new Group();
  const joint = new Group();
  joint.name = "jaw";
  joint.position.x = 3;
  scene.add(joint);
  const animations = [2, 4].map(distance => new AnimationClip("drive." + distance, 1, [
    new NumberKeyframeTrack("jaw.position[x]", [0, 1], [3, 3 + distance])
  ]));
  const target: Target = {
    id: "claw", entryId: "claw", sceneId: "test", imageSrc: "/page.jpg",
    entity: { type: "model", assets: [{ id: "model", assetType: "glb", src: "/model.glb" }],
      components: [{ type: "sound", module: "stick", body: { pores: animations.map((clip, i) =>
        ({ item: i ? "y" : "x", meshes: ["jaw"], clip: clip.name })) } }] }
  };
  const instance = buildEntity(target, () => ({ assetType: "glb", scene, animations }) as LoadedAsset)!;
  const drive = instance.timelines![""].drive!;
  drive("drive.2", 0.5);
  drive("drive.4", 0.75);
  instance.update!(0);
  const moved = instance.object.getObjectByName("jaw")!;
  expect(moved.position.x).toBeCloseTo(7);
  drive("drive.2", 0);
  instance.update!(0);
  expect(moved.position.x).toBeCloseTo(6);
  expect(joint.position.x).toBe(3);
  instance.dispose?.();
});

it("updates a placed model's autoplay exclusions on sound clip bind and unbind while tuning a knob in place", () => {
  const source = new Group();
  const jaw = new Group();
  jaw.name = "jaw";
  source.add(jaw);
  const animations = [new AnimationClip("open", 1, [new NumberKeyframeTrack("jaw.position[x]", [0, 1], [0, 4])])];
  const model = (bound: boolean, value = 0): EntityData => ({
    type: "model", assets: [{ id: "model", assetType: "glb", src: "/model.glb" }],
    components: [{ type: "sound", module: "macro", values: { value },
      body: { pores: [{ item: "value", ...(bound ? { clip: "open" } : {}) }] } }],
  });
  const target = { id: "claw", entryId: "claw", sceneId: "test", imageSrc: "/page.jpg" };
  const build = (entity: EntityData) => buildEntity({ ...target, entity }, () => ({ assetType: "glb", scene: source, animations }) as LoadedAsset)!;
  const free = model(false), bound = model(true);
  const first = build(free);
  first.update!(0.25);
  expect(first.object.getObjectByName("jaw")!.position.x).toBeCloseTo(1);
  expect(sameVisualEntity(free, bound)).toBe(false);
  expect(first.tune!(bound)).toBe(false);
  first.dispose?.();
  const second = build(bound);
  expect(sameVisualEntity(bound, model(true, 0.7))).toBe(true);
  second.update!(0.25);
  expect(second.object.getObjectByName("jaw")!.position.x).toBe(0);
  second.timelines![""].drive!("open", 0.75);
  second.update!(0);
  expect(second.object.getObjectByName("jaw")!.position.x).toBeCloseTo(3);
  expect(sameVisualEntity(bound, free)).toBe(false);
  expect(second.tune!(free)).toBe(false);
  second.dispose?.();
  const third = build(free);
  third.update!(0.25);
  expect(third.object.getObjectByName("jaw")!.position.x).toBeCloseTo(1);
  third.dispose?.();
});
