// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inspectFactorySource, samaPluginTypes, samaPresets, validateFactoryPackage } from "../../../../tools/factory/validate";
import { pluginSoundSpecs, soundSpecProblems } from "@shared/types/sound";

const repo = fileURLToPath(new URL("../../../../../", import.meta.url));
const product = join(repo, "server/api/src/factory/osct");
const temp: string[] = [];

async function scratch() {
  const dir = await mkdtemp(join(tmpdir(), "osct-factory-"));
  temp.push(dir);
  return dir;
}

async function copyPackage() {
  const root = join(await scratch(), "osct");
  await cp(product, root, { recursive: true });
  return root;
}

type Manifest = Awaited<ReturnType<typeof validateFactoryPackage>>;
async function edit(root: string, change: (manifest: Manifest) => void) {
  const file = join(root, "manifest.json");
  const data = JSON.parse(await readFile(file, "utf8")) as Manifest;
  change(data);
  await writeFile(file, JSON.stringify(data));
}

afterEach(async () => { await Promise.all(temp.splice(0).map(path => rm(path, { recursive: true, force: true }))); });

describe("inactive OSCT factory package", () => {
  it("pins the expanded product IDs, document closure and executable hashes without installing a type", async () => {
    const before = [...pluginSoundSpecs];
    const bundle = await validateFactoryPackage(product, { release: true });
    expect(bundle.id).toBe("osct");
    expect(bundle.author).toBe("Mandy Mozart");
    expect(bundle.provenance?.sama.author).toBe("Mandy Mozart");
    expect(bundle.plugins.slice(0, 3).map(({ id, category, type }) => [id, category, type])).toEqual([
      ["lfo", "logic", "lfo"], ["sampler", "audio", "sampler"], ["voice-sidechain", "audio", "voiceSidechain"],
    ]);
    expect(Object.fromEntries(bundle.plugins.slice(3, -1).map(({ id, type }) => [id, type]))).toEqual(samaPluginTypes);
    // #478: the Spatial insert after the sama set – it drives the engine's renderer (spec `spatial`), credited like the rest
    expect(bundle.plugins.at(-1)).toMatchObject({ id: "spatial", type: "spatial", category: "audio", spec: { spatial: true } });
    expect(bundle.instruments?.map(item => item.id)).toEqual(["sama-instrument"]);
    expect(bundle.presets.map(item => item.id)).toEqual(samaPresets);
    expect(bundle.presets.every(item => item.target?.item === "sama-instrument")).toBe(true);
    expect(bundle.plugins.filter(item => /sampl(er|e)/i.test(item.id) || /sampl(er|e)/i.test(item.type))
      .map(item => [item.id, item.type])).toEqual([["sampler", "sampler"]]);
    const instrument = bundle.instruments![0];
    expect(instrument.requires.map(ref => ref.item)).toEqual([
      "sama-voice", "sama-drive", "sama-filter", "sama-delay", "sama-reverb", "sama-lfo",
    ]);
    const definition = JSON.parse(instrument.text);
    expect(Object.values<{ module: string }>(definition.graph.modules).map(module => module.module))
      .toEqual(["samaVoice", "samaDrive", "samaFilter", "samaDelay", "samaReverb", "samaLfo", "bus"]);
    expect(definition.controls.synth.spec.max).toBe(5);
    expect(bundle.presets.map(item => JSON.parse(item.text).values.synth ?? definition.controls.synth.spec.default))
      .toEqual([0, 1, 2, 0, 3, 0, 1, 1]);
    expect([...pluginSoundSpecs]).toEqual(before);
    for (const plugin of bundle.plugins.slice(0, 2)) expect(soundSpecProblems(plugin.type, plugin.spec)).not.toEqual([]);
  });

  it("resolves every preset and the instrument without any sampler (#459 owner decision)", async () => {
    const bundle = await validateFactoryPackage(product, { release: true });
    const types = new Map(bundle.plugins.map(item => [item.id, item.type]));
    const instrument = bundle.instruments![0];
    const reached = new Set(instrument.requires.map(ref => types.get(ref.item)));
    for (const preset of bundle.presets) {
      expect(preset.requires.map(ref => ref.item)).toEqual(["sama-instrument"]);
      for (const ref of preset.requires) expect(bundle.instruments!.some(item => item.id === ref.item)).toBe(true);
    }
    expect([...reached].filter(type => /sampl/i.test(String(type)))).toEqual([]);
    expect(JSON.stringify(bundle.instruments) + JSON.stringify(bundle.presets)).not.toMatch(/nested sampler|recordings/i);
    expect([bundle.author, ...Object.values(bundle.provenance ?? {}).map(entry => entry.author)].every(author => author === "Mandy Mozart")).toBe(true);
  });

  it("keeps the immutable 1.0.0 package bytes under their digest", async () => {
    const { createHash } = await import("node:crypto");
    const digest = "4e26e903a92d030199e12aaa5a941dbb8d0cd070abd1372b1c86d9c070ad0842";
    const bytes = await readFile(join(repo, `server/api/src/factory-history/${digest}.json`));
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(digest);
    const old = JSON.parse(bytes.toString("utf8")) as Manifest;
    expect(old.version).toBe("1.0.0");
    expect(old.plugins.map(item => item.id)).toEqual(["lfo", "sampler", "voice-sidechain"]);
  });

  it("keeps display credit as a release gate", async () => {
    const root = await copyPackage();
    await edit(root, bundle => { bundle.author = null; });
    await expect(validateFactoryPackage(root, { release: true })).rejects.toThrow(/display credit/i);
    await edit(root, bundle => { bundle.author = "Mandy Mozart"; bundle.provenance!.sama.author = null; });
    await expect(validateFactoryPackage(root, { release: true })).rejects.toThrow(/sama display credit/i);
    await edit(root, bundle => { bundle.provenance!.sama.author = "Mandy Mozart"; });
    expect((await validateFactoryPackage(root, { release: true })).author).toBe("Mandy Mozart");
  });

  it.each([
    ["wrong product category", (b: Manifest) => { b.plugins[0].category = "audio"; }, /product inventory/i],
    ["duplicate ID", (b: Manifest) => { b.plugins[1].id = b.plugins[0].id; }, /duplicate factory ID/i],
    ["duplicate runtime type", (b: Manifest) => { b.plugins[1].type = b.plugins[0].type; }, /duplicate factory sound type/i],
    ["unapproved preset", (b: Manifest) => { Object.assign(b, { presets: [{ id: "test-preset" }] }); }, /factory preset/i],
    ["escaping source", (b: Manifest) => { b.plugins[1].entry = "../project/index.ts"; }, /plugin entry/i],
    ["wrong executable", (b: Manifest) => { b.plugins[1].codeSha256 = "0".repeat(64); }, /artifact hash/i],
    ["stale Interface", (b: Manifest) => { b.plugins[1].spec.description = "test edit"; }, /interface mismatch/i],
    ["renamed runtime provider", (b: Manifest) => { b.plugins[1].type = "testSampler"; }, /direct registration/i],
    ["wrong clone rewrite offset", (b: Manifest) => { b.plugins[5].registrationOffset = 4; }, /registration offset mismatch/i],
    ["reserved unrelated type", (b: Manifest) => { b.plugins[1].type = "master"; }, /reserved sound type/i],
  ] as const)("rejects %s", async (_name, change, message) => {
    const root = await copyPackage();
    await edit(root, change);
    await expect(validateFactoryPackage(root)).rejects.toThrow(message);
  });

  it("executes a fresh candidate without reusing module-level registration state", async () => {
    const source = `let registered = false;
      export function register(api) {
        if (registered) return;
        registered = true;
        api.registerSoundModule("testSource", { description: "Test source", interface: {} }, () => ({}));
      }`;
    const first = await inspectFactorySource("test-source", "testSource", source);
    expect(await inspectFactorySource("test-source", "testSource", source)).toEqual(first);
  });

  it("rejects a missing registration and two registrations in one executable", async () => {
    const spec = JSON.stringify({ description: "Test source", interface: {} });
    await expect(inspectFactorySource("test-source", "testSource", "export function register() {}"))
      .rejects.toThrow(/must register/i);
    const call = 'api.registerSoundModule("testSource", ' + spec + ', () => ({}));';
    await expect(inspectFactorySource("test-source", "testSource", "export function register(api) {" + call + call + "}"))
      .rejects.toThrow(/unexpected/i);
  });

  it("rejects a missing entry and an undeclared project plugin", async () => {
    const root = await copyPackage();
    const entry = join(root, "plugins/lfo/index.ts");
    const source = await readFile(entry);
    await rm(entry);
    await expect(validateFactoryPackage(root)).rejects.toThrow(/missing/i);
    await writeFile(entry, source);
    await mkdir(join(root, "plugins/project-only"));
    await expect(validateFactoryPackage(root)).rejects.toThrow(/undeclared/i);
  });

  it("rejects a package that omits a product from both the manifest and disk", async () => {
    const root = await copyPackage();
    await edit(root, bundle => { bundle.plugins = bundle.plugins.filter(plugin => plugin.id !== "lfo"); });
    await rm(join(root, "plugins/lfo"), { recursive: true });
    await expect(validateFactoryPackage(root)).rejects.toThrow(/product inventory/i);
  });

  it("rejects changed source even if its declared Interface is the same", async () => {
    const root = await copyPackage();
    const path = join(root, "plugins/sampler/index.ts");
    await writeFile(path, (await readFile(path, "utf8")) + "\n// edited\n");
    await expect(validateFactoryPackage(root)).rejects.toThrow(/source hash/i);
  });

  it("refuses a linked source directory even when its bytes match", async () => {
    const root = await copyPackage();
    const path = join(root, "plugins/lfo");
    await rm(path, { recursive: true });
    await symlink(resolve(product, "plugins/lfo"), path, process.platform === "win32" ? "junction" : "dir");
    await expect(validateFactoryPackage(root)).rejects.toThrow(/linked/i);
  });

  it.each([
    ["var/www/html/api", "Dockerfile", /^COPY server\/api \/var\/www\/html\/api$/m],
    ["site/api", ".github/workflows/deploy-staging-ftps.yml", /^\s*cp -r server\/api\/\. site\/api\/\s*$/m],
  ] as const)("finds the package in the assembled %s layout", async (apiPath, recipe, copyCommand) => {
    expect(await readFile(join(repo, recipe), "utf8")).toMatch(copyCommand);
    const base = await scratch();
    const api = join(base, apiPath);
    await mkdir(dirname(api), { recursive: true });
    await cp(join(repo, "server/api"), api, { recursive: true, filter: src => !src.endsWith("config.local.php") });
    expect((await validateFactoryPackage(join(api, "src/factory/osct"))).id).toBe("osct");
  });
});
