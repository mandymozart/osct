import { cloneFactoryInstrument, deleteAsset, errorText, getFactoryDocument, getInstrument, listAssets, renameAsset, replaceAsset, replaceInstrument, setAssetCredits, uploadAsset, type Asset } from "./api";
import { instrumentProblems, type InstrumentDefinition } from "@shared/api/instruments";
import type { FactoryDocumentRef, FactoryDocumentSummary } from "@shared/api/editor";
import { importSample, losslessSample } from "./sample-import";
import { CODE_EXTENSIONS } from "./library-code";
import { acceptOf } from "./library-pick";
import { ASSET_KINDS } from "@shared/api/rules";
import type { ImageFit, ImageUse } from "@shared/api/images";
import { fitOf, toWebp } from "./browser-webp";

/**
 * A picture the image rule converted (#298): the asset, and the file's name and size as it came – converted in the
 * browser before the upload (browser-webp.ts) or, as the fallback, by the API
 */
export interface Conversion {
  assetId: string;
  name: string;
  size: number;
}

/** The files the library accepts: the API's `Assets::KINDS`, scripts (they become plugin sources – #186) and a plugin's zip (#352) */
export const ACCEPT = [acceptOf(ASSET_KINDS), ...CODE_EXTENSIONS.script, ".zip"].join(",");

export type FactoryInstrument = Extract<FactoryDocumentSummary, { kind: "instrument" }>;
export type LibraryInstrument = Asset | FactoryInstrument;
export const instrumentName = (asset: LibraryInstrument): string => "ref" in asset ? asset.label : asset.name.replace(/\.instrument$/i, "");

/**
 * The experience's library: the files uploaded in the editor (the API's assets – docs/server.md "Assets"), loaded per experience,
 * kept in step after an upload, a replace or a delete. Nodes and targets name an asset by its URL; `byUrl` finds the
 * asset behind a node's file.
 */
class Library {
  experienceId = $state<string | null>(null);
  assets = $state<Asset[]>([]);
  modelSidecars = $state<string[]>([]);
  /** Imports can reuse delivery URLs. A new inventory read revalidates their bytes. */
  inventoryRead = $state(0);
  private listRequest = 0;
  factoryDocuments = $state<FactoryDocumentSummary[]>([]);
  loading = $state(false);
  error = $state<string | null>(null);
  /** Uploads in flight, by file name */
  uploading = $state<string[]>([]);
  /** The last upload or replace, when the image rule converted it (null otherwise) – the Library says what became of it */
  converted = $state<Conversion | null>(null);

  async load(experienceId: string): Promise<void> {
    const request = ++this.listRequest;
    this.loading = true;
    this.error = null;
    try {
      const result = await listAssets(experienceId);
      if (request !== this.listRequest) return;
      this.assets = result.assets;
      this.modelSidecars = result.modelSidecars ?? [];
      this.factoryDocuments = result.factoryDocuments ?? [];
      this.inventoryRead++;
      this.experienceId = experienceId;
    } catch (e) {
      if (request === this.listRequest) this.error = errorText(e);
    } finally {
      if (request === this.listRequest) this.loading = false;
    }
  }

  byUrl(url: string | undefined): Asset | undefined {
    return url ? this.assets.find(asset => asset.url === url) : undefined;
  }

  /**
   * The asset behind a src the draft names: an upload's absolute URL, or an imported file's content path
   * (`/assets/content/…`), which its Library URL ends with (below the assets base)
   */
  bySrc(src: string | undefined): Asset | undefined {
    if (!src) return undefined;
    return this.byUrl(src) ?? (src.startsWith("/") ? this.assets.find(asset => asset.imported && asset.url.endsWith(src)) : undefined);
  }

  ofKinds(kinds: readonly string[]): Asset[] {
    return this.assets.filter(asset => kinds.includes(asset.kind));
  }

  instruments(): LibraryInstrument[] {
    return [
      ...this.ofKinds(["instrument"]),
      ...this.factoryDocuments.filter((item): item is FactoryInstrument => item.kind === "instrument"),
    ];
  }

  async readInstrument(experienceId: string, asset: LibraryInstrument, version = asset.version) {
    const factory = "ref" in asset ? await getFactoryDocument<InstrumentDefinition>(experienceId, asset.ref.item, version) : null;
    const result: { id: string; version: number; sha256: string; definition: InstrumentDefinition; ref?: FactoryDocumentRef }
      = factory ?? await getInstrument(experienceId, asset.id, version);
    if (result.id !== asset.id || result.version !== version || (version === asset.version && result.sha256 !== asset.sha256)) {
      throw new Error("The Library definition changed. Refresh the Library and choose it again.");
    }
    if ("ref" in asset && (factory?.kind !== "instrument" ||
        factory.ref.bundle !== asset.ref.bundle || factory.ref.item !== asset.ref.item)) {
      throw new Error("The factory instrument identity differs from the Library entry.");
    }
    const [problem] = instrumentProblems(result.definition);
    if (problem) throw new Error(problem);
    return result;
  }

  async cloneFactoryInstrument(experienceId: string, original: FactoryInstrument): Promise<Asset> {
    const { asset } = await cloneFactoryInstrument(experienceId, original.ref.item, original.version);
    if (this.experienceId === experienceId) this.assets = [asset, ...this.assets.filter(item => item.id !== asset.id)];
    return asset;
  }

  async saveInstrument(experienceId: string, definition: InstrumentDefinition, previous?: { id: string; version: number }): Promise<Asset> {
    const [problem] = instrumentProblems(definition);
    if (problem) throw new Error(problem);
    const name = definition.name.replace(/[/\\\u0000-\u001f]/g, "-");
    const file = new File([JSON.stringify(definition)], `${name}.instrument`, { type: "application/json" });
    const { asset } = previous ? await replaceInstrument(experienceId, previous.id, previous.version, file) : await uploadAsset(experienceId, file);
    if (this.experienceId === experienceId) this.assets = [asset, ...this.assets.filter(item => item.id !== asset.id)];
    else if (!this.experienceId) await this.load(experienceId);
    return asset;
  }

  /**
   * Upload a file; the asset (new, or the one that already holds these bytes). `fit` names the use of a picture where it
   * is known (`target`: cut to 1200 px – the image rule, #298). A picture becomes WebP in the browser first
   * (browser-webp.ts); the API converts what still comes unconverted.
   */
  async upload(experienceId: string, file: File, fit?: ImageFit | ImageUse, sampleSignal?: AbortSignal): Promise<Asset> {
    this.uploading = [...this.uploading, file.name];
    this.error = null;
    try {
      const sent = await toWebp(file, fitOf(fit));
      const { asset, converted } = sampleSignal && losslessSample(file) ? await importSample(experienceId, file, undefined, sampleSignal) : await uploadAsset(experienceId, sent.file, fit);
      this.converted = converted || sent.converted ?{ assetId: asset.id, name: file.name, size: file.size } : null;
      this.assets = [asset, ...this.assets.filter(a => a.id !== asset.id)];
      return asset;
    } catch (e) {
      this.error = `${file.name}: ${errorText(e)}`;
      throw e;
    } finally {
      this.uploading = this.uploading.filter(name => name !== file.name);
    }
  }

  /** A new version of an asset; every use in the experience now names it (the draft changed: reload the content) */
  async replace(experienceId: string, assetId: string, file: File, fit?: ImageFit | ImageUse, sampleSignal?: AbortSignal, selectedRevision?: Asset): Promise<Asset> {
    this.uploading = [...this.uploading, file.name];
    this.error = null;
    try {
      const sent = await toWebp(file, fitOf(fit));
      const prior = selectedRevision ?? this.assets.find(a => a.id === assetId);
      if (sampleSignal && losslessSample(file) && !prior) throw new Error("Reload the Library before replacing this sample.");
      const { asset, converted } = (sampleSignal || prior?.levels) && losslessSample(file) ? await importSample(experienceId, file, prior, sampleSignal) : await replaceAsset(experienceId, assetId, sent.file, fit);
      this.converted = converted || sent.converted ?{ assetId: asset.id, name: file.name, size: file.size } : null;
      this.assets = this.assets.map(a => (a.id === asset.id ? asset : a));
      return asset;
    } catch (e) {
      this.error = `${file.name}: ${errorText(e)}`;
      throw e;
    } finally {
      this.uploading = this.uploading.filter(name => name !== file.name);
    }
  }

  /** Remove an asset; refused while used unless forced (the API answers 409 asset-in-use with the usages) */
  async remove(experienceId: string, assetId: string, force = false): Promise<void> {
    this.error = null;
    await deleteAsset(experienceId, assetId, force);
    this.assets = this.assets.filter(a => a.id !== assetId);
  }

  /** A file's credits line (#277): every asset of that URL shows the saved line */
  async setCredits(experienceId: string, url: string, credits: string): Promise<void> {
    this.error = null;
    try {
      const saved = (await setAssetCredits(experienceId, [{ url, credits }])).credits[url] ?? null;
      this.assets = this.assets.map(a => (a.url === url ? { ...a, credits: saved } : a));
    } catch (e) {
      this.error = errorText(e);
      throw e;
    }
  }

  /** A file's name by hand (#330): the name only – the URL and every use stay; the file as listed now shows it */
  async rename(experienceId: string, assetId: string, name: string): Promise<string> {
    this.error = null;
    const saved = (await renameAsset(experienceId, assetId, name)).asset;
    this.assets = this.assets.map(a => (a.id === saved.id ? { ...a, name: saved.name, ...(a.imported ? { named: true } : {}) } : a));
    return saved.name;
  }

  /** One credits line for several files at once (#330, the browser's selection): one request, every asset of those URLs shows it */
  async setCreditsMany(experienceId: string, urls: readonly string[], credits: string): Promise<void> {
    this.error = null;
    try {
      const saved = (await setAssetCredits(experienceId, urls.map(url => ({ url, credits })))).credits;
      this.assets = this.assets.map(a => (a.url in saved ? { ...a, credits: saved[a.url] ?? null } : a));
    } catch (e) {
      this.error = errorText(e);
      throw e;
    }
  }

  /** The number of uses changed (a save): read the list again without a loading state */
  async refresh(): Promise<void> {
    if (!this.experienceId || this.loading) return;
    const request = ++this.listRequest;
    try {
      const experienceId = this.experienceId;
      const result = await listAssets(experienceId);
      if (request !== this.listRequest || this.experienceId !== experienceId) return;
      this.assets = result.assets;
      this.modelSidecars = result.modelSidecars ?? [];
      this.inventoryRead++;
    } catch {
      // the next load tells
    }
  }
}

export const library = new Library();
