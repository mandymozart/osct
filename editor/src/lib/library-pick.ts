import { NODE_SRC_ASSET_TYPES, type NodeSrcKind } from "@shared/types/node-types";
import { nodeAssetTypes } from "@engine/types";
import { ASSET_KIND_EXTENSIONS, type AssetKind } from "@shared/api/rules";
import type { ImageFit } from "@shared/api/images";
import type { Asset } from "./api";
import { fitsSlot, type EnvironmentSlot } from "./environment.svelte";
import { assetPlace } from "./library-place";

/** The media types of a model next to its extension: a browser that knows no `.glb` may still know the type */
const KIND_MIMES: Partial<Record<AssetKind, readonly string[]>> = { glb: ["model/gltf-binary"], gltf: ["model/gltf+json"] };

/** A file input's `accept` for these kinds */
export const acceptOf = (kinds: readonly AssetKind[]): string =>
  kinds.flatMap(kind => [...ASSET_KIND_EXTENSIONS[kind], ...(kind === "audio" ? [".aif", ".aiff", ".aifc", ".flac"] : []), ...(KIND_MIMES[kind] ?? [])]).join(",");

/**
 * The file kinds a node type takes – a built-in one's, or what a plugin's node type declares as its `src` (#77), from
 * the node types (`nodeAssetTypes`) – undefined when it takes no file
 */
export const nodeAssetKinds = (type: string): readonly AssetKind[] | undefined => {
  const kinds = nodeAssetTypes(type);
  return kinds?.length ? kinds : undefined;
};

/**
 * The Library's kinds (#164, #330): target images – the pictures printed in the book – and the surfaces' reference
 * images apart from the other images, so a choice is among one kind; `code` – the scripts (plugin sources) and shaders
 * (#186), listed apart from the media; `nodes` – the logic's node types (#334), no files: dragged onto the Logic canvas. A video's subtitle files (`speak.en.vtt`, #257) are listed with the videos.
 */
export const LIBRARY_FILTERS = ["all", "target", "surface", "image", "video", "model", "audio", "instrument", "code", "nodes"] as const;
export type LibraryFilter = (typeof LIBRARY_FILTERS)[number];
const FILTER_KINDS: Record<Exclude<LibraryFilter, "all" | "target" | "surface">, readonly AssetKind[]> = {
  image: ["image"], video: ["video", "subtitles"], model: ["glb", "gltf"], audio: ["audio"], instrument: ["instrument"], code: ["shader"], nodes: [],
};

/**
 * The Library's second filter (#245): where a file comes from – the editor's uploads (replaced and deleted in the
 * Library) apart from the files of the content import (`files.json`, read-only until the next import)
 */
export const LIBRARY_ORIGINS = ["all", "uploaded", "imported"] as const;
export type LibraryOrigin = (typeof LIBRARY_ORIGINS)[number];
export const matchesOrigin = (asset: Pick<Asset, "imported">, origin: LibraryOrigin): boolean =>
  origin === "all" || (origin === "imported") === asset.imported;

type AssetRef = Pick<Asset, "kind" | "name" | "url">;

/** A printed target's image: one a target of the draft uses, or the import's `target.*` of an entry */
export const isTargetImage = (asset: AssetRef, targetImages: ReadonlySet<string>): boolean =>
  asset.kind === "image" && (targetImages.has(asset.url) || assetPlace(asset).role === "target");

/**
 * The asset passes the filter: `surface` = a surface's reference image that is no target image, `image` = the images that
 * are neither (`surfaceImages`: the reference images' URLs)
 */
export const matchesFilter = (asset: AssetRef, filter: LibraryFilter, targetImages: ReadonlySet<string>, surfaceImages: ReadonlySet<string> = new Set()): boolean => {
  if (filter === "all") return true;
  if (filter === "target") return isTargetImage(asset, targetImages);
  if (filter === "surface") return asset.kind === "image" && surfaceImages.has(asset.url) && !isTargetImage(asset, targetImages);
  if (filter === "image") return asset.kind === "image" && !isTargetImage(asset, targetImages) && !surfaceImages.has(asset.url);
  return FILTER_KINDS[filter].includes(asset.kind);
};

/** What the Library picks a file for: a target's printed image, an entry's picture, a node's file, the environment's sky, a shop item's picture */
export type PickSubject =
  | { for: "src"; kind: NodeSrcKind }
  | { for: "target-image" }
  | { for: "entry-image" }
  /** A map of a model's texture set (#260): a square picture of 512 to 4096 px */
  | { for: "model-texture" }
  /** A surface's reference image (#314): a picture laid on a scene's surface on the stage, never in the content */
  | { for: "surface-reference" }
  /** The picture of an item of the landing's shop (#365) */
  | { for: "shop-image" }
  | { for: "node"; nodeType: string }
  | { for: "environment"; slot: EnvironmentSlot };

/**
 * The Library opened as a picker: what it picks for (the filter it starts with and the files that fit), a line for
 * its head (`the printed image of p015-1`), the file chosen now; a pick hands the file to `onpick` – only to the one
 * field it was opened for – and `oncancel` returns without one.
 */
export interface LibraryPick {
  subject: PickSubject;
  label: string;
  current?: string;
  onpick: (asset: Asset) => void | Promise<void>;
  oncancel: () => void;
}

/** The kinds that fit the subject */
export const pickKinds = (subject: PickSubject): readonly AssetKind[] =>
  subject.for === "src" ? NODE_SRC_ASSET_TYPES[subject.kind] :
  subject.for === "target-image" || subject.for === "entry-image" || subject.for === "model-texture" || subject.for === "surface-reference" || subject.for === "shop-image" ? ["image"]
    : subject.for === "node" ? nodeAssetKinds(subject.nodeType) ?? []
      : ["image"];

/** The filter the picker starts with (a surface's reference image: every picture – the picker shows only what fits) */
export const pickFilter = (subject: PickSubject): LibraryFilter => {
  if (subject.for === "src") return subject.kind === "glb" ? "model" : subject.kind === "none" ? "all" : subject.kind;
  if (subject.for === "target-image") return "target";
  if (subject.for === "surface-reference") return "all";
  if (subject.for === "entry-image" || subject.for === "model-texture" || subject.for === "shop-image") return "image";
  if (subject.for === "environment") return "image";
  const kinds = nodeAssetKinds(subject.nodeType) ?? [];
  return kinds.includes("glb") ? "model" : kinds.includes("video") ? "video" : kinds.includes("image") ? "image" : "all";
};

/** The asset fits the subject (the environment's files also by their extension) */
export const pickFits = (subject: PickSubject, asset: Pick<Asset, "kind" | "url">): boolean =>
  subject.for === "environment" ? fitsSlot(asset, subject.slot) : pickKinds(subject).includes(asset.kind);

/** The use a picture uploaded while picking is for (#298): a target's printed image is cut to 1200 px, a model's map keeps up to 4096 (#331), the rest 2048 */
export const pickFit = (subject: PickSubject): ImageFit | undefined =>
  subject.for === "target-image" ? "target" : subject.for === "entry-image" || subject.for === "shop-image" ? "entryImage" : subject.for === "model-texture" ? "texture" : undefined;

/** The upload's `accept` while picking for the subject */
export const pickAccept = (subject: PickSubject): string => acceptOf(pickKinds(subject));

/** The printed images the draft's targets use */
export const targetImagesOf = (scenes: readonly { targets: readonly { imageSrc?: string }[] }[]): Set<string> =>
  new Set(scenes.flatMap(scene => scene.targets.map(target => target.imageSrc ?? "")).filter(Boolean));
