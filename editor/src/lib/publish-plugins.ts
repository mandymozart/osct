import { PLUGIN_API_VERSION, type PluginRegistrations } from "@engine/types";
import type { PluginRegistrySnapshot } from "@engine/scene/plugins";
import { PLUGIN_BUNDLE_WARN_BYTES, PLUGIN_ENTRY, type PluginFile } from "@shared/types/plugins";
import type { PluginSources, PluginTypeProblem } from "@shared/plugins/type-check";
import type { CompileResult } from "#lib/plugins/compile.js";
import { SOUND_MODULES } from "@shared/types/sound";

/**
 * What a publish carries of the Code tab (#78): every saved plugin of the experience, its files bundled as **Run** bundles
 * them (#352: one file transpiled, several bundled by esbuild-wasm), with the plugin API it was written against and, where
 * it ran on the stage in this session, the specs that run registered. The API puts each into the published version and
 * declares it; readers load it from the CDN like a compiled plugin.
 *
 * Before that, every file is **type-checked** (#352, the type-check half of #266 – the shared check, #366): a type error
 * stops the publish with its plugin, file and line, as the content build stops, and the problems go with it (the dialog
 * offers a known fault's Repair). A bundle above 256 KB is a warning, never a stop.
 */

/** One carried plugin (`POST /editor/experiences/{id}/publish` → `plugins[]`) */
export interface PublishedPlugin {
  id: string;
  /** The module: the bundled files, `export const register` */
  code: string;
  /** `PLUGIN_API_VERSION` */
  api: string;
  /** The specs a stage run registered, as the content declares them; absent when the source has not run here */
  registered?: PluginRegistrations;
  /** Saved source digest, only when the stage recorded the sound Interface from these files. */
  registrationRevision?: string;
}

export type CarriedPlugins = { plugins: PublishedPlugin[]; warnings: string[] } | { error: string; problems?: PluginTypeProblem[] };

type SnapshotEntry = PluginRegistrySnapshot["plugins"][string];

/**
 * A factory original whose type is a built-in sound module (the 1.0.0 `lfo` and `sampler`): it only names the built-in
 * (#459 – "the factory bundle ships a single sampler, the existing OSCT `sampler`"). The stage never runs it and a
 * publish never carries it; the server leaves it out of the prepared sources too.
 */
export const shadowsBuiltInSound = (factory: { type: string } | undefined): boolean =>
  !!factory && Object.prototype.hasOwnProperty.call(SOUND_MODULES, factory.type);

/**
 * A stage run's registrations as the content declares them: its material layers among its components, its looks only
 * when it has some (as the content build writes them)
 */
export const declaredRegistrations = (entry: SnapshotEntry): PluginRegistrations => ({
  components: { ...entry.components, ...entry.layers },
  nodeTypes: { ...entry.nodeTypes },
  passes: { ...entry.passes },
  materials: { ...entry.materials },
  ...(entry.soundModules && { soundModules: { ...entry.soundModules } }),
  textures: { ...entry.textures },
  ...(Object.keys(entry.appearances ?? {}).length ? { appearances: { ...entry.appearances } } : {}),
  ...(Object.keys(entry.cardLooks ?? {}).length ? { cardLooks: { ...entry.cardLooks } } : {}),
});

/** Type problems as the publish says them: the first, and how many more */
export const typeProblemText = (problems: readonly PluginTypeProblem[]): string => {
  const [first] = problems;
  const more = problems.length > 1 ? ` (and ${problems.length - 1} more)` : "";
  return `The plugin ${first.plugin} has a type error in ${first.file} line ${first.line}: ${first.message}${more} – fix it in the Code tab.`;
};

/**
 * The plugins a publish carries: every saved plugin type-checked (`typeCheck`, when given), then bundled, in the order
 * given. The first type error or build error stops it – its plugin, file, line and message, so the publish step can say
 * what to fix in the Code tab.
 */
export const carriedPlugins = async (
  given: readonly (PluginSources & { registrationRevision?: string; factory?: { type: string } })[],
  build: (files: readonly PluginFile[], name: string) => Promise<CompileResult>,
  registry: PluginRegistrySnapshot | null,
  typeCheck?: (sources: readonly PluginSources[]) => Promise<PluginTypeProblem[]>,
  /** The stage's failed runs by plugin id (#476): a plugin whose run failed says why instead of only asking for a run */
  failed: Readonly<Record<string, string>> = {},
): Promise<CarriedPlugins> => {
  const sources = given.filter(source => !shadowsBuiltInSound(source.factory));
  if (typeCheck && sources.length) {
    const problems = await typeCheck(sources);
    if (problems.length) return { error: typeProblemText(problems), problems };
  }
  const plugins: PublishedPlugin[] = [];
  const warnings: string[] = [];
  for (const { id, files, registrationRevision } of sources) {
    const result = await build(files, id);
    if ("error" in result) {
      const { file, line, message } = result.error;
      const where = `${file && file !== PLUGIN_ENTRY ? ` in ${file}` : ""}${line ? ` (line ${line})` : ""}`;
      return { error: `The plugin ${id} does not build${where}: ${message} – fix it in the Code tab.` };
    }
    const bytes = new TextEncoder().encode(result.code).length;
    if (bytes > PLUGIN_BUNDLE_WARN_BYTES) warnings.push(`${id} is ${Math.round(bytes / 1024)} KB bundled – readers download it with the AR scene`);
    const ran = registry?.plugins[id];
    const hasSound = !!ran?.soundModules && Object.keys(ran.soundModules).length > 0;
    if (hasSound && !registrationRevision) {
      const why = failed[id];
      return { error: `Run the saved version of ${id} before publishing its sound Interface${why ? ` – it failed on the stage: ${why}` : ""}.` };
    }
    plugins.push({ id, ...(hasSound && { registrationRevision }), code: result.code, api: PLUGIN_API_VERSION, ...(ran ? { registered: declaredRegistrations(ran) } : {}) });
  }
  return { plugins, warnings };
};
