import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Build check (#300 step 1): the entry chunk – everything `main.ts` reaches through static imports – contains neither
 * three.js nor the AR chunk (`components/ar-bridges/ar`, reached only through `import("./ar")`). The reader starts the
 * tracking engine's download from it (`xr8-base.ts` → `@engine/scene/xr8-files`), so that module must stay three-free.
 * Walks the sources the way the bundler links them: static `import` / `export … from` (not `import type`, not
 * `import()`), with the aliases of vite.config.js.
 */
const client = resolve(import.meta.dirname, "../..");
const ALIASES: Array<[string, string]> = [
  ["@/", join(client, "src/")],
  ["@engine/", join(client, "../engine/src/")],
  ["@shared/", join(client, "../shared/")],
  ["@ui/", join(client, "../ui/")],
];

const resolveFile = (base: string): string | null => {
  for (const candidate of [base, `${base}.ts`, `${base}.js`, join(base, "index.ts"), join(base, "index.js")])
    if (existsSync(candidate) && /\.(ts|js|mjs)$/.test(candidate)) return candidate;
  return null;
};

const STATIC_IMPORT = /\b(?:import|export)\s+(type\s+)?(?:[\w*{}\s,$]+?\s+from\s+)?["']([^"']+)["']/g;

/** The files and packages `entry` reaches statically */
const staticGraph = (entry: string): { files: Set<string>; packages: Set<string> } => {
  const files = new Set<string>();
  const packages = new Set<string>();
  const queue = [entry];
  while (queue.length) {
    const file = queue.pop()!;
    if (files.has(file)) continue;
    files.add(file);
    const source = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[\s;])\/\/.*$/gm, "$1");
    for (const [, typeOnly, specifier] of source.matchAll(STATIC_IMPORT)) {
      if (typeOnly || /\.(css|svg|png|json|html)(\?|$)|\?(raw|url|inline)/.test(specifier)) continue;
      const alias = ALIASES.find(([prefix]) => specifier.startsWith(prefix));
      const target = alias ? join(alias[1], specifier.slice(alias[0].length)) : specifier.startsWith(".") ? join(dirname(file), specifier) : null;
      if (target === null) {
        packages.add(specifier.startsWith("@") ? specifier.split("/").slice(0, 2).join("/") : specifier.split("/")[0]);
        continue;
      }
      const resolved = resolveFile(target);
      if (resolved) queue.push(resolved);
    }
  }
  return { files, packages };
};

describe("entry chunk (#300)", () => {
  const graph = staticGraph(join(client, "src/main.ts"));
  const rel = (f: string) => f.slice(join(client, "..").length).replace(/\\/g, "/");

  it("walks the reader's entry (sanity: it reaches the engine prefetch and the AR bridge)", () => {
    const files = [...graph.files].map(rel);
    expect(files).toContain("/engine/src/scene/xr8-files.ts");
    expect(files).toContain("/client/src/components/ar-bridges/ar-bridge.ts");
    expect(files).toContain("/client/src/components/ar-bridges/lazy-ar-scene.ts");
  });

  it("does not pull three.js or the AR chunk", () => {
    expect([...graph.packages]).not.toContain("three");
    expect([...graph.files].map(rel).filter(f => f.startsWith("/client/src/components/ar-bridges/ar/") || f === "/engine/src/scene/xr8.ts")).toEqual([]);
  });

  it("reaches no KTX2 code but the three-free switch (#302)", () => {
    expect([...graph.files].map(rel).filter(f => /ktx2|webgl-texture-file/.test(f) && f !== "/engine/src/scene/ktx2-switch.ts")).toEqual([]);
  });
});

/**
 * #302 (KTX2): `engine/src/scene/ktx2.ts` – three's `KTX2Loader` with its transcoder glue (≈ 30 KB gzip) – is `import()`ed
 * at the first KTX2 texture, so neither the AR chunk nor the desktop landing's scan stage carries it statically; the
 * landing never loads the transcoder at all (its `AssetStore` takes originals, it registers no renderer). The tracker's
 * targets never come near a variant: its modules reach no KTX2 code.
 */
describe("KTX2 loader outside the static graphs (#302)", () => {
  const rel = (f: string) => f.slice(join(client, "..").length).replace(/\\/g, "/");
  const ktx2Code = (files: Set<string>) =>
    [...files].filter(f => rel(f) === "/engine/src/scene/ktx2.ts" || /from\s+["']three\/examples\/jsm\/loaders\/KTX2Loader/.test(readFileSync(f, "utf8"))).map(rel);

  it("the AR chunk (components/ar-bridges/ar) reaches the KTX2 machinery, but not ktx2.ts / KTX2Loader statically", () => {
    const ar = staticGraph(resolveFile(join(client, "src/components/ar-bridges/ar/index"))!);
    expect([...ar.files].map(rel)).toContain("/engine/src/scene/webgl-texture-file.ts");
    expect(ktx2Code(ar.files)).toEqual([]);
  });

  it("the landing's scan stage does not reach it either", () => {
    expect(ktx2Code(staticGraph(join(client, "../ui/landing/scan-stage.ts")).files)).toEqual([]);
  });

  it("the tracker's image targets (xr8.ts, tracker.ts) never reach the KTX2 code", () => {
    for (const file of ["xr8.ts", "tracker.ts"]) {
      expect(readFileSync(join(client, "../engine/src/scene", file), "utf8")).not.toMatch(/ktx2|webgl-texture-file|getKtx2File/i);
    }
  });
});
