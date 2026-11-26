import { expect, it } from "vitest";
import { AnimationClip, Group, NumberKeyframeTrack } from "three";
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
