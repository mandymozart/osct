import { SvelteMap } from "svelte/reactivity";
import { expect, it, vi } from "vitest";
import type { EntityData } from "@engine/types";
import { Autosave } from "../autosave.svelte";
import { content } from "../content.svelte";
import { library } from "../library.svelte";
import { queueTreeSaves } from "../tree-autosave";

it("round-trips sound components at every depth when a target edit is autosaved", async () => {
  const entity: EntityData = { type: "video", assets: [], name: "Edited target",
    components: [{ type: "sound", module: "video" }],
    children: [{ type: "model", assets: [], components: [{ type: "sound", module: "sampler",
      values: { sample: "/assets/content/tide.wav", pitch: 0.37 },
      body: { pores: [{ item: "trigger", meshes: ["jaw"], gesture: "press" }] } }] }],
  };
  const route = "/editor/experiences/book/targets/screen";
  let saved = "", reloaded: EntityData | undefined;
  const request = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!String(input).endsWith(route)) throw Error("Unexpected route " + input);
    if (init?.method === "PUT") saved = String(init.body);
    return new Response(saved, { headers: { "Content-Type": "application/json" } });
  });
  vi.stubGlobal("fetch", request);
  vi.spyOn(content, "load").mockImplementation(async () => {
    reloaded = (await (await fetch(route)).json()).entity;
    return null;
  });
  vi.spyOn(library, "refresh").mockResolvedValue(undefined);
  const stage = { overrides: new SvelteMap([["screen", entity]]), adopt: vi.fn(), refresh: vi.fn() };
  content.experienceId = "book";
  const saver = new Autosave();
  try {
    queueTreeSaves(stage, "book", new Map(), saver);
    await saver.flush();
    expect(stage.adopt).toHaveBeenCalledWith("screen", entity, []);
    expect(reloaded).toEqual(entity);
  } finally {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  }
});
