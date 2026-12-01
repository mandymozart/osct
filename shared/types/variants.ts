/**
 * Other encodings of a file the configuration names (content schema 7.1, #302): one source, and per use the file that
 * suits it. The map `GameConfiguration.variants` is keyed by the file's path or URL **exactly as the configuration names
 * it** (the pattern of `credits`) – a texture-set size, an image asset or one of its levels, a texture parameter's file,
 * the sky, a target image (its WebGL copy: the card's front, the stage's print – the tracker never reads a variant), an
 * entry picture (the card's reveal), the layout's cover sheet (the card's back).
 *
 * - `ktx2`: the file for WebGL – Basis Universal in KTX2, transcoded on the device to a format the GPU keeps compressed.
 *   One file per level (longest side, px: 512 / 1024 / 2048 / 4096, never above the source), each level once. `flipY`
 *   says how it was encoded: `false` for a glTF map (three draws glTF maps unflipped), `true` (Y-flipped at encoding) for
 *   a plane, a texture parameter, the card and the sky – a compressed texture cannot be flipped on upload, so a use
 *   whose orientation differs takes the original.
 * - The HTML interface keeps reading `src` / `levels`; #303 adds `avif` the same way.
 *
 * The map is additive: an app of 7.0 ignores it and loads what it always loaded (a MINOR, RULES #10). An app that knows
 * it ignores a kind of variant it does not know.
 */

import { isObject } from "../guards/primitives";
import { mediaLevelFor, type MediaLevelData } from "./media-levels";
import { TEXTURE_SIZES } from "./textures";

/** The levels a KTX2 variant may hold (px, the longest side) */
export const KTX2_LEVELS = TEXTURE_SIZES;

export interface Ktx2Variant {
  /** Encoded Y-flipped (planes, texture parameters, the card, the sky) – false for glTF maps */
  flipY: boolean;
  /** At least one, each level once, smallest first */
  levels: MediaLevelData[];
}

/** The other encodings of one file */
export interface FileVariants {
  /** The file for WebGL (KTX2 / Basis Universal), per level */
  ktx2?: Ktx2Variant;
}

export type VariantMap = Readonly<Record<string, FileVariants>>;

/**
 * The KTX2 file for a WebGL use of `src` at `wanted` px: the largest level not above it, else the smallest (as
 * `mediaLevelFor`). Undefined – use `src` itself – when the file has no KTX2 variant or it was encoded for the other
 * orientation.
 */
export function ktx2For(variants: VariantMap | undefined, src: string, wanted: number, flipY: boolean): string | undefined {
  const variant = variants?.[src]?.ktx2;
  if (!variant || variant.flipY !== flipY) return undefined;
  return mediaLevelFor(variant.levels, wanted)?.src;
}

/** What is wrong with a configuration's `variants` (config guard, the editor's API): one line per problem, keyed by path */
export function variantProblems(raw: unknown): Array<{ path: string; problem: string }> {
  if (!isObject(raw) || Array.isArray(raw)) return [{ path: "variants", problem: "expected an object of file → variants" }];
  const problems: Array<{ path: string; problem: string }> = [];
  Object.entries(raw).forEach(([file, variants]) => {
    const at = `variants[${JSON.stringify(file)}]`;
    if (!file) problems.push({ path: at, problem: "expected a file as the key" });
    if (!isObject(variants) || Array.isArray(variants)) return void problems.push({ path: at, problem: "expected an object of variants" });
    // A kind of variant this app does not know (a later MINOR's) is left alone
    if (variants.ktx2 === undefined) return;
    const ktx2 = variants.ktx2;
    if (!isObject(ktx2)) return void problems.push({ path: `${at}.ktx2`, problem: "expected { flipY, levels }" });
    if (typeof ktx2.flipY !== "boolean") problems.push({ path: `${at}.ktx2.flipY`, problem: "expected true or false" });
    if (!Array.isArray(ktx2.levels) || !ktx2.levels.length) return void problems.push({ path: `${at}.ktx2.levels`, problem: "expected at least one level" });
    const seen = new Set<unknown>();
    ktx2.levels.forEach((entry, i) => {
      const path = `${at}.ktx2.levels[${i}]`;
      if (!isObject(entry)) return void problems.push({ path, problem: "expected an object { level, src }" });
      if (typeof entry.level !== "number" || !(KTX2_LEVELS as readonly number[]).includes(entry.level)) {
        problems.push({ path: `${path}.level`, problem: `${JSON.stringify(entry.level)} is not one of ${KTX2_LEVELS.join(", ")} (px)` });
      } else if (seen.has(entry.level)) problems.push({ path: `${path}.level`, problem: `${entry.level} is there twice` });
      seen.add(entry.level);
      if (typeof entry.src !== "string" || !/\.ktx2([?#].*)?$/i.test(entry.src)) problems.push({ path: `${path}.src`, problem: "expected a .ktx2 file" });
    });
  });
  return problems;
}
