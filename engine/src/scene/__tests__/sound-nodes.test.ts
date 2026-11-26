import { BoxGeometry, Group, Mesh, MeshBasicMaterial, PerspectiveCamera, Vector2 } from "three";
import { describe, expect, it } from "vitest";
import { hitSoundPore, soundNodes } from "../sound-nodes";

describe("sound body pores", () => {
  it("hits the named mesh and leaves taps elsewhere on the model alone", () => {
    const camera = new PerspectiveCamera(45, 1, .01, 20);
    camera.position.z = 4;
    camera.updateMatrixWorld();
    const group = new Group();
    const body = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
    body.name = "body";
    const jaw = new Mesh(new BoxGeometry(.2, .2, .2), new MeshBasicMaterial());
    jaw.name = "jaw";
    jaw.position.z = .65;
    group.add(body, jaw);
    const nodes = soundNodes("page", {
      type: "group", assets: [], children: [{ type: "model", assets: [], components: [{
        type: "sound", module: "sampler", body: { pores: [{ item: "trigger", meshes: ["jaw"] }] },
      }] }],
    });
    expect(hitSoundPore(nodes, () => group, camera, new Vector2())).toMatchObject({ at: "page/0", item: "trigger" });
    expect(hitSoundPore(nodes, () => group, camera, new Vector2(.25, 0))).toBeUndefined();
  });
});
