import { describe, expect, it } from "vitest";
import { mixLevel } from "../mix-level.svelte";

describe("the Mix panel's level (#435 slice 4)", () => {
  it("keeps one level per experience and tells who moved it", () => {
    mixLevel.set("book", { level: "scene", scene: "lab" }, undefined, "mix");
    expect(mixLevel.level("book")).toEqual({ context: { level: "scene", scene: "lab" }, inside: undefined });
    expect(mixLevel.level("other")).toBeNull();
    mixLevel.set("book", { level: "experience" }, undefined, "logic");
    expect(mixLevel.by).toBe("logic");
    mixLevel.set("book", { level: "experience" }, "Space", "mix");
    expect([mixLevel.inside, mixLevel.by]).toEqual(["Space", "mix"]);
  });

  it("changes nothing – and nobody follows – when it is already there", () => {
    mixLevel.set("book", { level: "experience" }, undefined, "mix");
    mixLevel.set("book", { level: "experience" }, undefined, "logic");
    expect(mixLevel.by).toBe("mix");
  });
});
