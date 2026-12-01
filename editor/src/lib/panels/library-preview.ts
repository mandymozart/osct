import type { Asset } from "#lib/api.js";
import { decodeSamplePeaks, peakCache } from "#lib/components/faces/sample-waveform.js";
import { mediaLevelFor, type MediaLevelData } from "@shared/types/media-levels.js";
import { createModelPreviews, scheduler } from "./model-preview-cache.js";
import type { ModelInventory } from "./model-preview.js";

export const LIBRARY_PREVIEWS = Symbol("Library previews");

/** Imported URLs can stay the same between content builds. */
export const previewRevision = (asset: Asset) =>
  JSON.stringify([asset.id, asset.url, asset.version, asset.sha256 ?? asset.updatedAt]);

/** Only delivery URLs participate. Managed audio can supply an authorized playback rendition. */
export function audioDelivery(asset: Asset & { levels?: MediaLevelData[]; canDownloadOriginal?: boolean }): string | null {
  if (asset.levels || asset.canDownloadOriginal) {
    return mediaLevelFor(asset.levels?.filter(level => /\.mp3(?:[?#]|$)/i.test(level.src)), 128)?.src ?? null;
  }
  return asset.url;
}

export function createLibraryPreviews(inventory: () => ModelInventory, revalidate: () => void = () => {}) {
  const audioQueue = scheduler(2);
  const mediaQueue = scheduler(2);
  return {
    // A layout change can remount a tile before the drawer subscribes. Let its replacement take over the fetch.
    peaks: peakCache((url, signal) => audioQueue(signal, () => decodeSamplePeaks(url, signal, "no-store")), 24, 100),
    model: createModelPreviews(),
    media: mediaQueue,
    inventory,
    revalidate,
  };
}

export type LibraryPreviews = ReturnType<typeof createLibraryPreviews>;
