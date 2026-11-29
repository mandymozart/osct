import { expect, it } from "vitest";
import { contentHasSound } from "../has-sound";

const base = { experience: { title: "x" }, scenes: [{ id: "a", targets: [{ id: "t", entity: { type: "model" } }] }], entities: {} };

it("is false for content without a graph module, a sound component or a Spatial Source (#477)", () => {
  expect(contentHasSound(base)).toBe(false);
  expect(contentHasSound({ ...base, experience: { logic: { sound: { modules: {}, links: [] } } } })).toBe(false);
  // A plugin that only declares sound modules: nothing places them
  expect(contentHasSound({ ...base, plugins: [{ id: "p", soundModules: { drone: { description: "d", interface: {} } } }] })).toBe(false);
  // An unused library entity with sound does not count
  expect(contentHasSound({ ...base, entities: { lib: { type: "group", components: [{ type: "sound" }] } } })).toBe(false);
});

it("is true for a graph module in the experience or a scene, a sound component, a Spatial Source or a used library entity", () => {
  expect(contentHasSound({ ...base, experience: { logic: { sound: { modules: { s: { module: "sampler" } }, links: [] } } } })).toBe(true);
  expect(contentHasSound({ ...base, scenes: [{ id: "a", logic: { sound: { modules: { o: { module: "osc" } }, links: [] } } }] })).toBe(true);
  expect(contentHasSound({ ...base, scenes: [{ id: "a", targets: [{ id: "t", entity: { type: "model", components: [{ type: "sound", body: { pores: [] } }] } }] }] })).toBe(true);
  expect(contentHasSound({ ...base, scenes: [{ id: "a", targets: [{ id: "t", entity: { type: "group", spatialAudio: { widthMetres: 1 } } }] }] })).toBe(true);
  expect(contentHasSound({ ...base, entities: { lib: { type: "group", components: [{ type: "sound" }] } },
    scenes: [{ id: "a", targets: [{ id: "t", entity: { ref: "lib" } }] }] })).toBe(true);
});
