/**
 * Rules of the instance's API (server/api) that its TypeScript callers – the editor app, the MCP server, the osct CLI –
 * share: ids, environment names, the Library's file kinds, how a plugin source's registrations are read from its text.
 * Each one copies a PHP constant; `mcp/test/php-rules.test.ts` reads the PHP and fails on a difference.
 * Not content: `shared/api/` is outside the content schema lock (RULES #10).
 */
import { ASSET_TYPES } from "../types/game-config";

export { ENV_NAME, ID_PATTERN } from "./names";

/**
 * The kinds of a Library file (`Assets::KINDS`): the content contract's asset types, `shader` (a source file a plugin
 * loads), `subtitles` (a video's WebVTT file, `<video name>.<language>.vtt` – shared/types/subtitles.ts) and `hdri` (an
 * equirectangular Radiance `.hdr` – the editor stage's own sky and light, #371; never content, readers never load it)
 */
export const ASSET_KINDS = [...ASSET_TYPES, "shader", "subtitles", "hdri", "instrument", "preset"] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];

/** The file extensions of each kind, with the dot (`Assets::KINDS`, extension → kind) */
export const ASSET_KIND_EXTENSIONS: Record<AssetKind, readonly string[]> = {
  glb: [".glb"],
  gltf: [".gltf"],
  video: [".mp4", ".webm", ".mov"],
  image: [".jpg", ".jpeg", ".png", ".webp"],
  audio: [".mp3", ".m4a", ".ogg", ".wav"],
  shader: [".glsl", ".frag", ".vert", ".wgsl"],
  subtitles: [".vtt"],
  hdri: [".hdr"],
  instrument: [".instrument"],
  preset: [".preset"],
};

/** What a plugin source registers, by kind → the plugin API's function (`Plugins::REGISTERS`) */
export const PLUGIN_REGISTER_FUNCTIONS = {
  components: "registerComponent",
  layers: "registerLayer",
  nodeTypes: "registerNodeType",
  passes: "registerPass",
  materials: "registerMaterial",
  textures: "registerTexture",
  appearances: "registerAppearance",
  cardLooks: "registerCardLook",
  soundModules: "registerSoundModule",
} as const;

/** The types a plugin source registers, by kind, each once in the order of the source */
export type SourceTypes = Record<keyof typeof PLUGIN_REGISTER_FUNCTIONS, string[]>;

/**
 * The types a plugin source registers, read from its text – the first argument of each `api.register…("type", …)` call
 * with any quote (`Plugins::registers`), not by running it: a Code tab source is the editor's sandbox
 */
export function pluginTypes(source: string): SourceTypes {
  const scan = (fn: string) => [...new Set([...source.matchAll(new RegExp(`${fn}\\s*\\(\\s*["'\`]([a-zA-Z0-9]+)["'\`]`, "g"))].map(match => match[1]))];
  const kinds = Object.keys(PLUGIN_REGISTER_FUNCTIONS) as (keyof SourceTypes)[];
  return Object.fromEntries(kinds.map(kind => [kind, scan(PLUGIN_REGISTER_FUNCTIONS[kind])])) as SourceTypes;
}

/**
 * At most this many targets switched on per scene – the engine tracks 4 at once (RULES #3; `Deliveries::MAX_TARGETS_PER_SCENE`,
 * the content build's `MAX_TARGETS_PER_SCENE` in scripts/src/config.ts)
 */
export const MAX_TARGETS_PER_SCENE = 10;

// ── The experience's texts (`ExperienceTexts`): entries and the experience ──

/** A text field's limit in characters – a title, an author, a tag's line (`ExperienceTexts::TEXT_MAX_LENGTH`) */
export const TEXT_MAX_LENGTH = 500;
/** An entry's body, in characters (`ExperienceTexts::BODY_MAX_LENGTH`) */
export const BODY_MAX_LENGTH = 100000;
/** An entry's tags: at most `max`, each at most `length` characters (`ExperienceTexts::TAGS_MAX`, `TAG_MAX_LENGTH`) */
export const ENTRY_TAGS = { max: 32, length: 64 } as const;

/** A link an entry may point to (`media`): http(s) with a host and no spaces (`ExperienceTexts::isLinkUrl`) */
export function isLinkUrl(url: string): boolean {
  if (/[\u0000- \u007f]/.test(url)) return false;
  try {
    const parsed = new URL(url);
    return (parsed.protocol === "http:" || parsed.protocol === "https:") && parsed.hostname !== "";
  } catch {
    return false;
  }
}

/** Tags as the API keeps them: trimmed, each once, the empty ones left out */
export const cleanTags = (tags: readonly string[]): string[] => [...new Set(tags.map(tag => tag.trim()).filter(Boolean))];
