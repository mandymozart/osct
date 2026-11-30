import { createHash, randomUUID } from "node:crypto";
import { lstat, readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import ts from "typescript";
import { SOUND_MODULES, soundSpecProblems, withSoundSpecs, type SoundModuleSpec } from "../../../shared/types/sound";
import { instrumentProblems } from "../../../shared/api/instruments";
import { PLUGIN_ID_PATTERN } from "../../../shared/types/plugins";
import { transpilePlugin } from "../../src/lib/plugins/compile";

interface FactoryPlugin {
  kind: "plugin";
  id: string;
  label: string;
  category: string;
  entry: string;
  type: string;
  sourceSha256: string;
  codeSha256: string;
  spec: SoundModuleSpec;
  registrationOffset?: number;
  provenance?: "sama";
}

interface FactoryRef { kind: "factory"; bundle: string; item: string }
interface FactoryDocument {
  kind: "instrument" | "preset";
  id: string;
  label: string;
  revision: number;
  entry: string;
  sha256: string;
  /** Exact authored bytes retained in the immutable install receipt for older document revisions. */
  text: string;
  requires: FactoryRef[];
  target?: FactoryRef;
  provenance: "sama";
}
interface FactorySource {
  repository: string;
  revision: string;
  path: string;
  author: string | null;
}
interface FactoryManifest {
  id: string;
  version: string;
  author: string | null;
  plugins: FactoryPlugin[];
  provenance?: { sama: FactorySource };
  instruments?: FactoryDocument[];
  presets: FactoryDocument[];
}

const initialItems = new Map([
  ["lfo", { category: "logic", type: "lfo" }],
  ["sampler", { category: "audio", type: "sampler" }],
  ["voice-sidechain", { category: "audio", type: "voiceSidechain" }],
]);
export const samaPluginTypes = {
  "sama-voice": "samaVoice", "sama-fm": "samaFm", "sama-pluck": "samaPluck",
  "sama-grain": "samaGrain", "sama-wind": "samaWind", "sama-noise": "samaNoise",
  "sama-sine": "samaSine", "sama-lfo": "samaLfo", "sama-drive": "samaDrive",
  "sama-filter": "samaFilter", "sama-delay": "samaDelay", "sama-reverb": "samaReverb",
} as const;
/** OSCT's own items after the sama set (#478: the Spatial insert, factory 1.4.0) */
export const osctPluginTypes = { spatial: "spatial" } as const;
export const samaPresets = ["hiss", "thud", "breeze", "swell", "chime", "rise", "fall", "tick"].map(name => "sama-" + name);
export const samaProvenance = {
  repository: "https://github.com/mandymozart/samarecordings",
  revision: "093670e787f51124aed2fd28092d275edfaca9e4",
  path: "theme/sama/assets/js/motion.js",
};
const hash = (input: string | Buffer) => createHash("sha256").update(input).digest("hex");
const digest = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function requireKeys(value: Record<string, unknown>, keys: readonly string[], name: string): void {
  if (!isDeepStrictEqual(Object.keys(value).sort(), [...keys].sort())) {
    throw new Error(name + " has missing or undeclared fields");
  }
}

// Validate the Interface in a private namespace. Product names are checked separately against the manifest
// because the active engine still reserves lfo and sampler until the migration.
function candidateInterfaceProblems(type: string, spec: unknown) {
  return soundSpecProblems("factory" + type[0].toUpperCase() + type.slice(1), spec);
}

/** Verify a direct registration string and record its UTF-8 byte offset for the PHP clone operation. */
export function factoryRegistrationOffset(source: string, type: string): number {
  const tree = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const candidates: number[] = [];
  const visit = (node: ts.Node, register = false): void => {
    if (ts.isFunctionDeclaration(node)) {
      register = node.name?.text === "register" && !!node.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword);
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === "registerSoundModule") {
      const value = node.arguments[0];
      const literal = value && value.getText(tree);
      if (!register || node.expression.expression.getText(tree) !== "api" || literal !== JSON.stringify(type)) {
        throw new Error(`Expected a direct registration of "${type}" in exported register(api)`);
      }
      candidates.push(Buffer.byteLength(source.slice(0, value.getStart(tree) + 1)));
    }
    ts.forEachChild(node, child => visit(child, register));
  };
  visit(tree);
  if (candidates.length !== 1) throw new Error(`Expected exactly one registration of "${type}"`);
  return candidates[0];
}

/** A fresh registry for the trusted product source. Running register here never installs a provider in the app. */
export async function inspectFactorySource(id: string, type: string, source: string) {
  const compiled = await transpilePlugin(source, id);
  if ("error" in compiled) throw new Error(id + ": " + compiled.error.message);
  const url = "data:text/javascript;base64," + Buffer.from(compiled.code).toString("base64") + "#" + randomUUID();
  const candidate = await import(/* @vite-ignore */ url);
  if (typeof candidate.register !== "function") throw new Error(id + " has no register function");
  let declaration: SoundModuleSpec | undefined;
  let attempts = 0;
  const registration = candidate.register(Object.freeze({
    registerSoundModule(actualType: string, spec: SoundModuleSpec, factory: unknown) {
      attempts++;
      if (attempts !== 1 || actualType !== type || typeof factory !== "function") {
        throw new Error(id + " registered an unexpected sound module: " + String(actualType));
      }
      const problems = candidateInterfaceProblems(type, spec);
      if (problems.length) throw new Error(id + ": " + problems.join(", "));
      declaration = structuredClone(spec);
    },
  }));
  if (registration !== undefined || attempts !== 1 || !declaration) throw new Error(id + " must register its declared module synchronously");
  return { sourceSha256: hash(source), codeSha256: hash(compiled.code), spec: declaration };
}

/** Each package level has a closed inventory. A symlink or junction cannot stand in for a declared source. */
async function requireContents(directory: string, expected: readonly string[]): Promise<void> {
  if (!(await lstat(directory)).isDirectory()) throw new Error(directory + " must be a directory");
  const entries = await readdir(directory, { withFileTypes: true });
  if (entries.some(entry => entry.isSymbolicLink()) ||
      !isDeepStrictEqual(entries.map(entry => entry.name).sort(), [...expected].sort())) {
    throw new Error(directory + " contains missing, linked or undeclared entries");
  }
}

function reference(value: unknown): value is FactoryRef {
  return object(value) && Object.keys(value).length === 3 && value.kind === "factory" &&
    value.bundle === "osct" && typeof value.item === "string" && PLUGIN_ID_PATTERN.test(value.item);
}

async function documentItem(root: string, raw: unknown, kind: FactoryDocument["kind"]): Promise<FactoryDocument> {
  if (!object(raw)) throw new Error(`Expected a factory ${kind}`);
  requireKeys(raw, ["id", "kind", "label", "revision", "entry", "sha256", "text", "requires", "provenance",
    ...(kind === "preset" ? ["target"] : [])], `Factory ${kind}`);
  const { id, label, revision, entry, text } = raw;
  if (typeof id !== "string" || !PLUGIN_ID_PATTERN.test(id) || raw.kind !== kind ||
      typeof label !== "string" || !label.trim() || typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 1 ||
      entry !== `${kind}s/${id}.json` || typeof text !== "string" || !digest(raw.sha256) || hash(text) !== raw.sha256 ||
      raw.provenance !== "sama" || !Array.isArray(raw.requires) || !raw.requires.every(reference) ||
      new Set(raw.requires.map(dependency => dependency.item)).size !== raw.requires.length ||
      (kind === "preset" && !reference(raw.target))) throw new Error(`Invalid factory ${kind}: ${id}`);
  const file = join(root, entry);
  if (!(await lstat(file)).isFile() || await readFile(file, "utf8") !== text) throw new Error(`Factory document hash mismatch: ${entry}`);
  return raw as unknown as FactoryDocument;
}

function verifyDocuments(instruments: FactoryDocument[], presets: FactoryDocument[], plugins: FactoryPlugin[]): void {
  if (!isDeepStrictEqual(instruments.map(item => item.id), ["sama-instrument"]) ||
      !isDeepStrictEqual(presets.map(item => item.id).sort(), [...samaPresets].sort())) throw new Error("Unexpected factory document inventory");
  const instrument = instruments[0];
  const definition: unknown = JSON.parse(instrument.text);
  if (!object(definition) || definition.name !== instrument.label || !object(definition.graph) ||
      !object(definition.graph.modules) || !object(definition.controls)) throw new Error(`Invalid definition: ${instrument.entry}`);
  const providerSpec = new Map(plugins.map(plugin => [plugin.type, plugin.spec]));
  const problems = withSoundSpecs(providerSpec, [], () => instrumentProblems(definition, instrument.entry));
  if (problems.length) throw new Error(problems.join("\n"));
  const providerItem = new Map(plugins.map(plugin => [plugin.type, plugin.id]));
  const dependencies = new Set(Object.values(definition.graph.modules).flatMap(module => {
    const type = object(module) && typeof module.module === "string" ? module.module : "";
    const item = providerItem.get(type);
    if (item && (!object(module) || !reference(module.providerRef) || module.providerRef.item !== item)) {
      throw new Error(`Factory graph provider of ${type} is not bound to osct/${item}`);
    }
    return item ? [item] : [];
  }));
  if (!isDeepStrictEqual(new Set(instrument.requires.map(ref => ref.item)), dependencies)) {
    throw new Error(`Factory dependency references do not match graph providers in ${instrument.entry}`);
  }
  for (const preset of presets) {
    const document: unknown = JSON.parse(preset.text);
    if (!object(document) || document.name !== preset.label || !isDeepStrictEqual(document.instrument, preset.target) ||
        !object(document.values) || preset.target?.item !== instrument.id ||
        !isDeepStrictEqual(preset.requires, [preset.target])) throw new Error(`Invalid preset: ${preset.entry}`);
    for (const [id, value] of Object.entries(document.values)) {
      const control = definition.controls[id];
      const spec = object(control) ? control.spec : undefined;
      if (!object(spec) || spec.signal !== "control" || spec.direction === "out" || typeof value !== "number" ||
          !Number.isFinite(value) || (typeof spec.min === "number" && value < spec.min) ||
          (typeof spec.max === "number" && value > spec.max) || (spec.integer === true && !Number.isInteger(value))) {
        throw new Error(`${preset.entry}.values.${id}: invalid instrument control`);
      }
    }
  }
}

/** Verify the inactive package in a repository or assembled API. The release check also requires approved display credit. */
export async function validateFactoryPackage(root: string, { release = false } = {}): Promise<FactoryManifest> {
  const manifestFile = join(root, "manifest.json");
  if (!(await lstat(manifestFile)).isFile()) throw new Error("Missing factory manifest file");
  const data: unknown = JSON.parse(await readFile(manifestFile, "utf8"));
  if (!object(data)) throw new Error("Expected a factory manifest");
  const initial = data.version === "1.0.0";
  const extra = initial ? [] : ["provenance", "instruments"];
  requireKeys(data, ["id", "version", "author", "plugins", "presets", ...extra], "Factory manifest");
  if (data.id !== "osct" || typeof data.version !== "string" || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(data.version)) {
    throw new Error("Invalid factory bundle identity or version");
  }
  if (data.author !== null && (typeof data.author !== "string" || !data.author.trim())) throw new Error("Invalid display credit");
  if (release && data.author === null) throw new Error("The factory bundle needs approved display credit before release");
  if (!Array.isArray(data.presets) || (initial && data.presets.length)) throw new Error("The initial factory bundle has no approved presets");
  const folders = initial ? [] : ["instruments", "presets"];
  await requireContents(root, ["manifest.json", "plugins", ...folders]);
  let provenance: FactoryManifest["provenance"];
  if (!initial) {
    const source = object(data.provenance) && data.provenance.sama;
    if (!object(source)) throw new Error("Missing sama provenance");
    requireKeys(source, ["repository", "revision", "path", "author"], "sama provenance");
    if (source.repository !== samaProvenance.repository || source.revision !== samaProvenance.revision ||
        source.path !== samaProvenance.path || (source.author !== null &&
          (typeof source.author !== "string" || !source.author.trim())) || (release && source.author === null)) {
      throw new Error("Invalid provenance or missing approved sama display credit");
    }
    provenance = { sama: { ...samaProvenance, author: source.author } };
  }
  if (!Array.isArray(data.plugins) || !data.plugins.length) throw new Error("Missing factory plugins");
  const ids = new Set<string>(), types = new Set<string>();
  const plugins: FactoryPlugin[] = [];
  for (const item of data.plugins) {
    if (!object(item)) throw new Error("Expected a factory plugin");
    const { id, type } = item;
    if (typeof id !== "string" || !PLUGIN_ID_PATTERN.test(id) || ids.has(id)) throw new Error("Invalid or duplicate factory ID: " + id);
    if (typeof type !== "string" || !/^[a-z][a-zA-Z0-9]*$/.test(type) || ["constructor", "prototype"].includes(type) || types.has(type)) {
      throw new Error("Invalid or duplicate factory sound type: " + type);
    }
    if (Object.hasOwn(SOUND_MODULES, type) && !(type === id && (type === "lfo" || type === "sampler"))) {
      throw new Error("Reserved sound type outside the factory replacement: " + type);
    }
    const sama = Object.hasOwn(samaPluginTypes, id);
    const extras = initial ? [] : ["registrationOffset", ...(sama ? ["provenance"] : [])];
    requireKeys(item, ["kind", "id", "label", "category", "entry", "type", "sourceSha256", "codeSha256", "spec", ...extras], "Factory plugin");
    if (item.kind !== "plugin" || typeof item.category !== "string" ||
        typeof item.label !== "string" || !item.label.trim()) throw new Error("Invalid factory plugin metadata: " + id);
    const entry = "plugins/" + id + "/index.ts";
    if (item.entry !== entry) throw new Error("Invalid factory plugin entry: " + id);
    if (!digest(item.sourceSha256) || !digest(item.codeSha256)) throw new Error("Invalid artifact hash: " + id);
    const offset = item.registrationOffset;
    if (!initial && (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 1 || (sama && item.provenance !== "sama"))) {
      throw new Error("Invalid factory registration offset or provenance: " + id);
    }
    const problems = candidateInterfaceProblems(type, item.spec);
    if (problems.length) throw new Error("Invalid declared factory Interface for " + id + ": " + problems.join(", "));
    ids.add(id);
    types.add(type);
    plugins.push({
      id, type, kind: "plugin", label: item.label, category: item.category, entry,
      sourceSha256: item.sourceSha256, codeSha256: item.codeSha256, spec: item.spec as SoundModuleSpec,
      ...(typeof offset === "number" && { registrationOffset: offset }),
      ...(sama && { provenance: "sama" }),
    });
  }
  await requireContents(join(root, "plugins"), [...ids]);
  for (const plugin of plugins) {
    await requireContents(join(root, "plugins", plugin.id), ["index.ts"]);
    const path = join(root, plugin.entry);
    if (!(await lstat(path)).isFile()) throw new Error("Missing factory plugin file: " + plugin.id);
    const bytes = await readFile(path);
    if (hash(bytes) !== plugin.sourceSha256) throw new Error("Factory source hash mismatch: " + plugin.id);
    if (!initial && factoryRegistrationOffset(bytes.toString("utf8"), plugin.type) !== plugin.registrationOffset) {
      throw new Error("Factory registration offset mismatch: " + plugin.id);
    }
    const actual = await inspectFactorySource(plugin.id, plugin.type, bytes.toString("utf8"));
    if (actual.codeSha256 !== plugin.codeSha256) throw new Error("Compiled factory artifact hash mismatch: " + plugin.id);
    if (!isDeepStrictEqual(actual.spec, plugin.spec)) throw new Error("Factory Interface mismatch: " + plugin.id);
  }
  const inventory = new Map(initialItems);
  if (!initial) {
    for (const [id, type] of Object.entries(samaPluginTypes)) inventory.set(id, { type, category: id === "sama-lfo" ? "logic" : "audio" });
    for (const [id, type] of Object.entries(osctPluginTypes)) inventory.set(id, { type, category: "audio" });
  }
  if (plugins.length !== inventory.size || plugins.some(plugin => {
    const item = inventory.get(plugin.id);
    return !item || item.category !== plugin.category || item.type !== plugin.type;
  })) throw new Error("Unexpected factory product inventory");
  const manifest = { id: data.id, version: data.version, author: data.author, plugins };
  if (initial) return { ...manifest, presets: [] };
  if (!Array.isArray(data.instruments)) throw new Error("Missing factory instruments");
  const instruments = await Promise.all(data.instruments.map(raw => documentItem(root, raw, "instrument")));
  const presets = await Promise.all(data.presets.map(raw => documentItem(root, raw, "preset")));
  await requireContents(join(root, "instruments"), instruments.map(item => item.id + ".json"));
  await requireContents(join(root, "presets"), presets.map(item => item.id + ".json"));
  verifyDocuments(instruments, presets, plugins);
  return { ...manifest, provenance, instruments, presets };
}
