/** Assemble the versioned release receipt after compose-sama-voices. Pass --check to verify it. */
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createServer } from "vite";

const root = resolve(import.meta.dirname, "../../..");
const factory = join(root, "server/api/src/factory");
const product = join(factory, "osct");
const manifestPath = join(product, "manifest.json");
const sha256 = text => createHash("sha256").update(text).digest("hex");
const ref = item => ({ kind: "factory", bundle: "osct", item });
const initialDigest = "4e26e903a92d030199e12aaa5a941dbb8d0cd070abd1372b1c86d9c070ad0842";
const historical = await readFile(join(factory, "../factory-history", initialDigest + ".json"), "utf8");
if (sha256(historical) !== initialDigest) throw new Error("The historical factory 1.0.0 receipt changed");
const current = JSON.parse(await readFile(manifestPath, "utf8"));
const starting = JSON.parse(historical);
const manifest = {
  id: "osct", version: "1.4.0", author: "Mandy Mozart",
  provenance: null, plugins: [], instruments: [], presets: [],
};
const vite = await createServer({
  root, configFile: false, appType: "custom", cacheDir: join(root, "editor/node_modules/.vite-factory"),
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
});
try {
  const { factoryRegistrationOffset, inspectFactorySource, osctPluginTypes, samaPluginTypes, samaPresets, samaProvenance, validateFactoryPackage }
    = await vite.ssrLoadModule("/editor/tools/factory/validate.ts");
  manifest.provenance = { sama: { ...samaProvenance, author: manifest.author } };
  const metadata = starting.plugins.map(({ id, type, category, label }) => ({ id, type, category, label }));
  metadata.push(...Object.entries(samaPluginTypes).map(([id, type]) => ({
    id, type, category: id === "sama-lfo" ? "logic" : "audio", provenance: "sama",
  })));
  metadata.push(...Object.entries(osctPluginTypes).map(([id, type]) => ({ id, type, category: "audio" })));
  for (const item of metadata) {
    const entry = `plugins/${item.id}/index.ts`;
    const source = await readFile(join(product, entry), "utf8");
    const result = await inspectFactorySource(item.id, item.type, source);
    manifest.plugins.push({
      ...item, kind: "plugin", label: item.label ?? result.spec.label, entry, ...result,
      registrationOffset: factoryRegistrationOffset(source, item.type),
    });
  }
  const instrument = "sama-instrument";
  const document = async (kind, id, requires, target) => {
    const entry = `${kind}s/${id}.json`;
    const text = await readFile(join(product, entry), "utf8");
    const label = JSON.parse(text).name;
    const prior = current[`${kind}s`]?.find(item => item.id === id);
    const digest = sha256(text);
    if (prior && current.version !== manifest.version && prior.sha256 !== digest) {
      throw new Error(`Choose a new document revision for ${id} before updating its published payload`);
    }
    return {
      id, kind, label, revision: prior?.revision ?? 1, entry, sha256: digest, text, requires,
      ...(target && { target }), provenance: "sama",
    };
  };
  const providers = ["sama-voice", "sama-drive", "sama-filter", "sama-delay", "sama-reverb", "sama-lfo"];
  manifest.instruments.push(await document("instrument", instrument, providers.map(ref)));
  for (const id of samaPresets) manifest.presets.push(await document("preset", id, [ref(instrument)], ref(instrument)));
  const expected = JSON.stringify(manifest, null, 2) + "\n";
  if (process.argv.includes("--check")) {
    if (await readFile(manifestPath, "utf8") !== expected) throw new Error("The assembled factory manifest is stale");
  } else {
    await writeFile(manifestPath, expected);
  }
  await validateFactoryPackage(product);
} finally {
  await vite.close();
}
