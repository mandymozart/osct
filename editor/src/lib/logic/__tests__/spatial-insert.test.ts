import { describe, expect, it } from "vitest";
import type { EntityData } from "@shared/types/game-config";
import type { SoundData, SoundModuleData } from "@shared/types/sound";
import { placeSpatial } from "../spatial-insert";

const spatial: SoundModuleData = { module: "spatial", providerRef: { kind: "factory", bundle: "osct", item: "spatial" } };

describe("placing the Spatial insert (#478)", () => {
  it("attaches to a plain node without a sound module – a Logic sampler is wired into it in Logic", () => {
    const root = { type: "group", assets: [], children: [{ type: "model", assets: [] }] } as EntityData;
    const sound: SoundData = { modules: { sampler: { module: "sampler" } }, links: [] };
    const placed = placeSpatial(root, "screen", [0], spatial, sound);
    if (typeof placed === "string") throw new Error(placed);
    expect(placed.address).toBe("screen/0");
    expect(placed.tree.children![0].components).toEqual([{ type: "sound", ...spatial }]);
    expect(placed.sound).toBe(sound);
  });

  it("puts a child group under a node that runs a module and wires the module's out through it", () => {
    const root = { type: "model", assets: [], components: [{ type: "sound", module: "sampler" }] } as EntityData;
    const sound: SoundData = { modules: {}, links: [{ from: { at: "screen", item: "out" }, to: { at: "page", item: "in" } }] };
    const placed = placeSpatial(root, "screen", [], spatial, sound);
    if (typeof placed === "string") throw new Error(placed);
    expect(placed.path).toEqual([0]);
    expect(placed.tree.children![0]).toMatchObject({ type: "group", name: "Spatial", components: [{ type: "sound", module: "spatial" }] });
    expect(placed.sound.links).toEqual([
      { from: { at: "screen/0", item: "out" }, to: { at: "page", item: "in" } },
      { from: { at: "screen", item: "out" }, to: { at: "screen/0", item: "in" } },
    ]);
  });

  it("refuses without a node", () => {
    const root = { type: "group", assets: [] } as EntityData;
    expect(placeSpatial(root, "screen", [3], spatial, { modules: {}, links: [] })).toMatch(/Select the scene node/);
  });
});

describe("the Mix follows a signal through a Spatial insert (#478)", () => {
  it("colours the insert by the bus it reaches and does not list its feed as direct", async () => {
    const { spatialFeeds, spatialSourceBuses } = await import("../mix");
    // the insert sits on a node (not in `modules`); osc → Spatial → Room
    const sound: SoundData = { modules: { osc: { module: "osc" }, Room: { module: "bus" } }, links: [
      { from: { at: "osc", item: "out" }, to: { at: "screen/0", item: "in" } },
      { from: { at: "screen/0", item: "out" }, to: { at: "Room", item: "in" } },
    ] };
    expect(spatialSourceBuses(sound, ["screen/0"]).get("screen/0")).toEqual(new Set(["Room"]));
    expect(spatialFeeds(sound, ["screen/0"])).toEqual(new Set(["osc"]));
  });
});
