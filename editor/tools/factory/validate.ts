import { createHash, randomUUID } from "node:crypto";
import { lstat, readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { SOUND_MODULES, soundSpecProblems, type SoundModuleSpec } from "../../../shared/types/sound";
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
}

interface FactoryManifest {
  id: string;
  version: string;
  author: string | null;
  plugins: FactoryPlugin[];
  presets: [];
}

const productItems = new Map([
  ["lfo", { category: "logic", type: "lfo" }],
  ["sampler", { category: "audio", type: "sampler" }],
  ["voice-sidechain", { category: "audio", type: "voiceSidechain" }],
]);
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

/** Verify the inactive package in a repository or assembled API. The release check also requires approved display credit. */
export async function validateFactoryPackage(root: string, { release = false } = {}): Promise<FactoryManifest> {
  await requireContents(root, ["manifest.json", "plugins"]);
  const manifestFile = join(root, "manifest.json");
  if (!(await lstat(manifestFile)).isFile()) throw new Error("Missing factory manifest file");
  const data: unknown = JSON.parse(await readFile(manifestFile, "utf8"));
  if (!object(data)) throw new Error("Expected a factory manifest");
  requireKeys(data, ["id", "version", "author", "plugins", "presets"], "Factory manifest");
  if (data.id !== "osct" || typeof data.version !== "string" || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(data.version)) {
    throw new Error("Invalid factory bundle identity or version");
  }
  if (data.author !== null && (typeof data.author !== "string" || !data.author.trim())) throw new Error("Invalid display credit");
  if (release && data.author === null) throw new Error("The factory bundle needs approved display credit before release");
  if (!Array.isArray(data.presets) || data.presets.length) throw new Error("The factory bundle has no approved presets");
  if (!Array.isArray(data.plugins) || !data.plugins.length) throw new Error("Missing factory plugins");
  const ids = new Set<string>(), types = new Set<string>();
  const plugins: FactoryPlugin[] = [];
  for (const item of data.plugins) {
    if (!object(item)) throw new Error("Expected a factory plugin");
    requireKeys(item, ["kind", "id", "label", "category", "entry", "type", "sourceSha256", "codeSha256", "spec"], "Factory plugin");
    const { id, type } = item;
    if (typeof id !== "string" || !PLUGIN_ID_PATTERN.test(id) || ids.has(id)) throw new Error("Invalid or duplicate factory ID: " + id);
    if (typeof type !== "string" || !/^[a-z][a-zA-Z0-9]*$/.test(type) || ["constructor", "prototype"].includes(type) || types.has(type)) {
      throw new Error("Invalid or duplicate factory sound type: " + type);
    }
    if (Object.hasOwn(SOUND_MODULES, type) && !(type === id && (type === "lfo" || type === "sampler"))) {
      throw new Error("Reserved sound type outside the factory replacement: " + type);
    }
    if (item.kind !== "plugin" || typeof item.category !== "string" ||
        typeof item.label !== "string" || !item.label.trim()) throw new Error("Invalid factory plugin metadata: " + id);
    const entry = "plugins/" + id + "/index.ts";
    if (item.entry !== entry) throw new Error("Invalid factory plugin entry: " + id);
    if (!digest(item.sourceSha256) || !digest(item.codeSha256)) throw new Error("Invalid artifact hash: " + id);
    const problems = candidateInterfaceProblems(type, item.spec);
    if (problems.length) throw new Error("Invalid declared factory Interface for " + id + ": " + problems.join(", "));
    ids.add(id);
    types.add(type);
    plugins.push({
      id, type, kind: "plugin", label: item.label, category: item.category, entry,
      sourceSha256: item.sourceSha256, codeSha256: item.codeSha256, spec: item.spec as SoundModuleSpec,
    });
  }
  await requireContents(join(root, "plugins"), [...ids]);
  for (const plugin of plugins) {
    await requireContents(join(root, "plugins", plugin.id), ["index.ts"]);
    const path = join(root, plugin.entry);
    if (!(await lstat(path)).isFile()) throw new Error("Missing factory plugin file: " + plugin.id);
    const bytes = await readFile(path);
    if (hash(bytes) !== plugin.sourceSha256) throw new Error("Factory source hash mismatch: " + plugin.id);
    const actual = await inspectFactorySource(plugin.id, plugin.type, bytes.toString("utf8"));
    if (actual.codeSha256 !== plugin.codeSha256) throw new Error("Compiled factory artifact hash mismatch: " + plugin.id);
    if (!isDeepStrictEqual(actual.spec, plugin.spec)) throw new Error("Factory Interface mismatch: " + plugin.id);
  }
  if (plugins.length !== productItems.size || plugins.some(plugin => {
    const item = productItems.get(plugin.id);
    return !item || item.category !== plugin.category || item.type !== plugin.type;
  })) throw new Error("Unexpected factory product inventory");
  return { id: data.id, version: data.version, author: data.author, plugins, presets: [] };
}
