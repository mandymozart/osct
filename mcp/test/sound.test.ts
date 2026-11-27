import { describe, expect, it } from "vitest";
import { registerSoundTools } from "../src/sound.ts";
import { fakeFetch, recorder } from "./helpers.ts";

const sound = {
  modules: { dial: { module: "macro", values: { value: 0.3 } }, voice: { module: "projectVoice", values: { gain: 0.7 } } },
  compounds: { panel: { members: ["dial"], interface: { change: { at: "dial", item: "out" } } } },
  links: [
    { from: { at: "panel", item: "change" }, to: { at: "voice", item: "gain" }, depth: 0.4, range: [0.2, 0.9], curve: "ease-in" },
    { from: { at: "screen", item: "out" }, to: { at: "master", item: "in" } },
  ],
};

function setup() {
  const tools = recorder();
  let current: unknown = null;
  const spec = { description: "Test provider", interface: { gain: { signal: "control", min: 0, max: 1, default: 0.2, accepts: "one" } } };
  const api = fakeFetch(req => {
    if (req.path.endsWith("latest.json")) return { json: { build: "example" } };
    if (req.path.endsWith("game.config.json")) return { json: {
      experience: { id: "book", title: "Book" }, scenes: [{ id: "s1", label: "One" }], entries: [
        { id: "entry", title: "Screen", scene: "s1", category: "text", target: { id: "screen", entity: { ref: "shared" } } },
      ], entities: { shared: { type: "group", components: [{ type: "sound", module: "sampler" }] } },
    } };
    if (req.method === "PUT") current = (req.body as { sound: unknown }).sound;
    return { json: { sound: current, revision: current ? "r1" : "r0", declared: [], providers: [{ id: "voice", interfaces: { projectVoice: spec } }] } };
  });
  registerSoundTools(tools.server, api.api());
  return { ...tools, seen: api.seen };
}

describe.each(["experience", "scene"])("%s sound authoring", scope => {
  const args = { scope, experience: "book", ...(scope === "scene" ? { scene: "s1" } : {}) };
  it("reads and writes authored modules, compound and target cables, then clears", async () => {
    const { call, seen } = setup();
    const read = await call("get_sound", args);
    expect(read.data.sound).toBeNull();
    const save = await call("put_sound", { ...args, expectedSoundRevision: read.data.revision, sound });
    expect(save.data.sound).toEqual(sound);
    expect((await call("get_sound", args)).data.sound).toEqual(sound);
    expect((await call("put_sound", { ...args, expectedSoundRevision: save.data.revision, sound: null })).data.sound).toBeNull();
    expect(seen.filter(r => r.method === "PUT").map(r => r.body)).toEqual([
      { expectedSoundRevision: "r0", sound }, { expectedSoundRevision: "r1", sound: null },
    ]);
  });
  it("refuses a second cable to the same inlet through an alias", async () => {
    const { call, seen } = setup();
    const graph = { ...sound, compounds: { ...sound.compounds, instrument: {
      members: ["voice"], interface: { level: { at: "voice", item: "gain" } },
    } }, links: [...sound.links, { from: { at: "dial", item: "out" }, to: { at: "instrument", item: "level" } }] };
    const result = await call("put_sound", { ...args, expectedSoundRevision: "r0", sound: graph });
    expect(result.raw).toContain("logic.sound.links[2].to: item accepts one link");
    expect(seen.some(r => r.method === "PUT")).toBe(false);
  });
  it("reports the bad authored value before sending a write", async () => {
    const { call, seen } = setup();
    const invalid = structuredClone(sound);
    invalid.modules.voice.values.gain = 2;
    const response = await call("put_sound", { ...args, expectedSoundRevision: "r0", sound: invalid });
    expect(response.raw).toContain("logic.sound.modules.voice.values.gain");
    expect(seen.some(r => r.method === "PUT")).toBe(false);
  });
});
