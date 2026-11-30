import { expect, it } from "vitest";
import { contentHasSound } from "../has-sound";

const base = { experience: { title: "x" }, scenes: [{ id: "a", targets: [{ id: "t", entity: { type: "model" } }] }], entities: {} };

it("is false for content without a graph module, a sound component or a Spatial insert (#477, #478)", () => {
  expect(contentHasSound(base)).toBe(false);
  expect(contentHasSound({ ...base, experience: { logic: { sound: { modules: {}, links: [] } } } })).toBe(false);
  // A plugin that only declares sound modules: nothing places them
  expect(contentHasSound({ ...base, plugins: [{ id: "p", soundModules: { drone: { description: "d", interface: {} } } }] })).toBe(false);
  // An unused library entity with sound does not count
  expect(contentHasSound({ ...base, entities: { lib: { type: "group", components: [{ type: "sound" }] } } })).toBe(false);
});

it("is true for a graph module in the experience or a scene, a sound component, a Spatial insert or a used library entity", () => {
  expect(contentHasSound({ ...base, experience: { logic: { sound: { modules: { s: { module: "sampler" } }, links: [] } } } })).toBe(true);
  expect(contentHasSound({ ...base, scenes: [{ id: "a", logic: { sound: { modules: { o: { module: "osc" } }, links: [] } } }] })).toBe(true);
  expect(contentHasSound({ ...base, scenes: [{ id: "a", targets: [{ id: "t", entity: { type: "model", components: [{ type: "sound", body: { pores: [] } }] } }] }] })).toBe(true);
  expect(contentHasSound({ ...base, scenes: [{ id: "a", targets: [{ id: "t", entity: { type: "group", components: [{ type: "sound", module: "spatial", values: { width: .2 } }] } }] }] })).toBe(true);
  expect(contentHasSound({ ...base, entities: { lib: { type: "group", components: [{ type: "sound" }] } },
    scenes: [{ id: "a", targets: [{ id: "t", entity: { ref: "lib" } }] }] })).toBe(true);
});

it("haptics (#443): ui.* haptics of the experience graph need no engine; other sources and scene graphs do", () => {
  const haptic = { module: "haptic", values: { pattern: "12,35,24" } };
  const ui = { modules: { buzz: haptic }, links: [{ from: { event: "ui.tap" }, to: { at: "buzz", item: "trigger" } }] };
  expect(contentHasSound({ ...base, experience: { logic: { sound: ui } } })).toBe(false);
  expect(contentHasSound({ ...base, experience: { logic: { sound: { modules: { buzz: haptic }, links: [] } } } })).toBe(false);
  expect(contentHasSound({ ...base, experience: { logic: { sound: { ...ui, links: [{ from: { event: "ui.tap", at: "x" }, to: { at: "buzz", item: "trigger" } }] } } } })).toBe(true);
  expect(contentHasSound({ ...base, experience: { logic: { sound: { modules: { buzz: haptic, lfo: { module: "lfo" } },
    links: [{ from: { at: "lfo", item: "out" }, to: { at: "buzz", item: "trigger" } }] } } } })).toBe(true);
  expect(contentHasSound({ ...base, scenes: [{ id: "a", logic: { sound: ui } }] })).toBe(true);
});
