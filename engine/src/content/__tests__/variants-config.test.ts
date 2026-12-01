import { describe, expect, it } from "vitest";
import { assertGameConfiguration } from "@shared/guards/game-config";
import { CONTENT_SCHEMA_VERSION } from "@shared/types/game-config";
import { variantProblems } from "@shared/types/variants";
import { checkContentCompatibility, getKtx2File, getVariantCount, loadGameConfiguration } from "../game-config";

/** The configuration's file variants (schema 7.1, #302): KTX2 files for WebGL, keyed by the file as the configuration names it */

const TARGET = "/assets/content/entries/golem/target.jpg";
const LIBRARY = "https://cdn.example/assets/osct/1e4c/v1.webp";

const book = (extra: Record<string, unknown> = {}, schema = CONTENT_SCHEMA_VERSION) => ({
  version: { version: "6.33.0", timestamp: "2026-12-01T00:00:00.000Z", hash: "abc123", schema },
  experience: { id: "b", title: "B", book: { author: "A" } },
  initialScene: "s1",
  scenes: [{ id: "s1", label: "2–3", surfaces: [{ id: "surface", widthMm: 460, heightMm: 320, place: { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0 } }] }],
  entries: [{ id: "golem", category: "glossary", title: "Golem", scene: "s1", body: "", tags: [], image: LIBRARY, target: { id: "golem", imageSrc: TARGET } }],
  entities: {},
  ...extra,
});

const variants = {
  [TARGET]: { ktx2: { flipY: true, levels: [{ level: 512, src: "/assets/content/entries/golem/target.512.ktx2" }, { level: 1024, src: "/assets/content/entries/golem/target.1024.ktx2" }] } },
  [LIBRARY]: { ktx2: { flipY: true, levels: [{ level: 1024, src: "https://cdn.example/assets/osct/1e4c/v1.1024.ktx2" }] } },
};

describe("variants (schema 7.1)", () => {
  it("is 7.1", () => expect(CONTENT_SCHEMA_VERSION).toBe("7.1"));

  it("a configuration with variants passes the guard; a wrong shape is refused with its path", () => {
    expect(() => assertGameConfiguration(book({ variants }))).not.toThrow();
    expect(variantProblems({ "/a.jpg": { ktx2: { flipY: "yes", levels: [{ level: 300, src: "/a.png" }, { level: 300, src: "/a.ktx2" }] } } }).map(p => p.path)).toEqual([
      'variants["/a.jpg"].ktx2.flipY',
      'variants["/a.jpg"].ktx2.levels[0].level',
      'variants["/a.jpg"].ktx2.levels[0].src',
      'variants["/a.jpg"].ktx2.levels[1].level',
    ]);
    expect(variantProblems({ "/a.jpg": { ktx2: { flipY: true, levels: [] } } })).toHaveLength(1);
    expect(variantProblems([])).toHaveLength(1);
    expect(() => assertGameConfiguration(book({ variants: { "/a.jpg": { ktx2: { flipY: true, levels: [{ level: 4096, src: "/a.4096.ktx2" }, { level: 4096, src: "/b.ktx2" }] } } } }))).toThrow(/twice/);
  });

  it("a kind of variant this app does not know (a later MINOR's – #303's avif) is left alone", () => {
    expect(variantProblems({ "/a.jpg": { avif: { levels: [] } } })).toEqual([]);
  });

  it("the MINOR: a 7.0 app reads 7.1 content – compatible schema, and its guard has no list of root fields (an unknown one passes)", () => {
    expect(checkContentCompatibility({ version: "6.33.0", timestamp: "", schema: "7.1" }, undefined, "7.0")).toBeNull();
    // A 7.0 guard reads known root fields by name; a field it does not know, as `variants` is to it, is not checked
    expect(() => assertGameConfiguration(book({ somethingLater: { "/a.jpg": { whatever: 1 } } }))).not.toThrow();
  });

  it("getKtx2File: by the configuration's path or URL, at the wanted level, in the use's orientation", async () => {
    expect(await loadGameConfiguration({ bundled: async () => book({ variants }) })).toBeNull();
    expect(getVariantCount()).toBe(2);
    expect(getKtx2File(TARGET, 1024, true)).toBe("/assets/content/entries/golem/target.1024.ktx2");
    expect(getKtx2File(TARGET, 600, true)).toBe("/assets/content/entries/golem/target.512.ktx2");
    expect(getKtx2File(TARGET, 1024, false)).toBeUndefined();
    expect(getKtx2File(LIBRARY, 2048, true)).toBe("https://cdn.example/assets/osct/1e4c/v1.1024.ktx2");
    expect(getKtx2File("/assets/content/other.jpg", 1024, true)).toBeUndefined();
  });

  it("without variants nothing changes", async () => {
    expect(await loadGameConfiguration({ bundled: async () => book() })).toBeNull();
    expect(getVariantCount()).toBe(0);
    expect(getKtx2File(TARGET, 1024, true)).toBeUndefined();
  });
});
