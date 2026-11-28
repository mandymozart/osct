import { afterEach, describe, expect, it, vi } from "vitest";
import type { Asset } from "#lib/api.js";
import { peakCache } from "#lib/components/faces/sample-waveform.js";
import { audioDelivery, previewRevision } from "#lib/panels/library-preview.js";
import { parseModel, resolveModel, type ModelSnapshot } from "#lib/panels/model-preview.js";
import { createModelPreviews, type ModelGeneration } from "#lib/panels/model-preview-cache.js";

const base = "https://preview.example/delivery/";
const model: Asset = {
  id: "model", url: base + "model.gltf", kind: "gltf", mime: "model/gltf+json",
  name: "Model", size: 128, width: null, height: null, durationMs: null,
  version: 1, usages: 0, imported: true, credits: null, createdAt: "", updatedAt: "",
};
const inventory = { revision: "fixture", urls: new Set([model.url, base + "color.png", base + "shape.bin"]) };
const root = JSON.stringify({ asset: { version: "2.0" }, images: [{ uri: "color.png" }], buffers: [{ uri: "shape.bin" }] });

afterEach(() => vi.unstubAllGlobals());

it("revokes Three's bufferView image URL when the decoder rejects on every attempt", async () => {
  const blob = new Uint8Array(40);
  blob.set([0, 1, 2, 3], 36);
  const json = {
    asset: { version: "2.0" }, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
    buffers: [{ byteLength: 40, uri: "data:application/octet-stream;base64," + btoa(String.fromCharCode(...blob)) }],
    bufferViews: [{ buffer: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 4 }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [1, 1, 0] }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    images: [{ bufferView: 1, mimeType: "image/png" }], textures: [{ source: 0 }],
  };
  const snapshot: ModelSnapshot = {
    key: "corrupt", url: model.url, sidecars: new Map(),
    root: { bytes: new TextEncoder().encode(JSON.stringify(json)).buffer, mime: "model/gltf+json", digest: "" },
  };
  const live = new Set<string>();
  const create = vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
    const url = "blob:https://preview.example/embed";
    live.add(url);
    return url;
  });
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(url => { live.delete(url); });
  const decode = vi.fn(async () => { throw new Error("Corrupt image"); });
  vi.stubGlobal("createImageBitmap", decode);
  vi.stubGlobal("fetch", async (request: Request | string) => new Response(
    (typeof request === "string" ? request : request.url).startsWith("blob:") ? blob.slice(36) : blob,
  ));
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    for (let attempt = 1; attempt <= 2; attempt++) {
      await expect(parseModel(snapshot, new AbortController().signal)).rejects.toThrow("Model dependency unavailable");
      expect(decode).toHaveBeenCalledTimes(attempt);
      expect(create).toHaveBeenCalledTimes(attempt);
      expect(live.size).toBe(0);
    }
  } finally {
    create.mockRestore();
    revoke.mockRestore();
    log.mockRestore();
  }
});

describe("Library preview delivery", () => {
  it("selects managed MP3 delivery and avoids an original even when no delivery is ready", () => {
    const audio = { ...model, kind: "audio" as const, url: base + "legacy.wav" };
    expect(audioDelivery(audio)).toBe(audio.url);
    expect(audioDelivery({ ...audio, canDownloadOriginal: true, url: base + "private.flac" })).toBeNull();
    expect(audioDelivery({
      ...audio, url: base + "private.flac",
      levels: [{ level: 192, src: base + "high.mp3" }, { level: 128, src: base + "play.mp3" }],
    })).toBe(base + "play.mp3");
  });

  it("shares one waveform request and keeps a late same-URL decode out of the replacement cache", async () => {
    const audio = { ...model, kind: "audio" as const };
    const peaks = { duration: 1, sampleRate: 44100, low: new Float32Array([-1]), high: new Float32Array([1]) };
    let finishOld!: (value: typeof peaks) => void;
    const load = vi.fn().mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve; })).mockResolvedValue(peaks);
    const subscribe = peakCache(load);
    const oldKey = previewRevision(audio);
    const tile = subscribe(audio.url, oldKey);
    const detail = subscribe(audio.url, oldKey);
    expect(tile.ready).toBe(detail.ready);
    expect(load).toHaveBeenCalledTimes(1);
    tile.release();
    detail.release();
    expect(load.mock.calls[0][1].aborted).toBe(true);
    const newKey = previewRevision({ ...audio, version: 2 });
    const replacement = subscribe(audio.url, newKey);
    expect(await replacement.ready).toBe(peaks);
    finishOld({ ...peaks, duration: 2 });
    await tile.ready;
    expect(await subscribe(audio.url, newKey).ready).toBe(peaks);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("fingerprints independent same-URL texture and buffer replacements against an unchanged root", async () => {
    const files = new Map([[model.url, root], [base + "color.png", "red"], [base + "shape.bin", "narrow"]]);
    const fetch = vi.fn(async (url: string) => new Response(files.get(url), { status: files.has(url) ? 200 : 404 }));
    vi.stubGlobal("fetch", fetch);
    const snapshot = () => resolveModel(model, inventory, new AbortController().signal);
    const red = await snapshot();
    files.set(base + "color.png", "blue");
    const blue = await snapshot();
    files.set(base + "shape.bin", "wide");
    const wide = await snapshot();
    expect([blue.root.digest, wide.root.digest]).toEqual([red.root.digest, red.root.digest]);
    expect(new Set([red.key, blue.key, wide.key]).size).toBe(3);
    expect((await snapshot()).key).toBe(wide.key);
    expect(fetch.mock.lastCall?.[0]).toBe(base + "shape.bin");
    files.delete(base + "shape.bin");
    await expect(snapshot()).rejects.toThrow("Missing model dependency: shape.bin");
    const unauthorized = { ...inventory, urls: new Set([model.url, base + "color.png"]) };
    fetch.mockClear();
    await expect(resolveModel(model, unauthorized, new AbortController().signal)).rejects.toThrow("Missing model dependency: shape.bin");
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([model.url]);
  });

  it("revalidates an open drawer against a mounted tile and publishes the same winning generation to both", async () => {
    const files = new Map([[model.url, root], [base + "color.png", "red"], [base + "shape.bin", "narrow"]]);
    const fetch = vi.fn(async (url: string) => new Response(files.get(url)));
    vi.stubGlobal("fetch", fetch);
    const subscribe = createModelPreviews();
    const take = (detail = false) => {
      let generation!: ModelGeneration;
      const close = subscribe(model, previewRevision(model), inventory, () => true, next => { generation = next; }, detail);
      return { get generation() { return generation; }, close };
    };
    const tile = take();
    const drawer = take(true);
    expect(tile.generation).toBe(drawer.generation);
    const initial = await drawer.generation.ready;
    expect(fetch).toHaveBeenCalledTimes(3);
    drawer.close();
    const digests = new Set([initial.key]);
    for (const [url, bytes] of [[base + "color.png", "blue"], [base + "shape.bin", "wide"]]) {
      const stale = tile.generation;
      files.set(url, bytes);
      const reopened = take(true);
      expect(reopened.generation).toBe(tile.generation);
      expect(stale.isCurrent()).toBe(false);
      const snapshot = await reopened.generation.ready;
      expect(snapshot.root.digest).toBe(initial.root.digest);
      expect(digests.has(snapshot.key)).toBe(false);
      digests.add(snapshot.key);
      reopened.close();
    }
    expect(fetch).toHaveBeenCalledTimes(9);
    tile.close();
  });

  it("supersedes a captured sidecar response when the drawer reopens before it settles", async () => {
    const texture = base + "color.png";
    const geometry = base + "shape.bin";
    const files = new Map([[model.url, root], [texture, "red"], [geometry, "narrow"]]);
    const captured = Promise.withResolvers<void>();
    const releaseRed = Promise.withResolvers<void>();
    let captureFirst = true;
    const fetch = vi.fn(async (url: string, options: RequestInit) => {
      const response = new Response(files.get(url));
      if (url === texture && captureFirst) {
        captureFirst = false;
        captured.resolve();
        // The response already holds the old bytes. Simulate a delivery that still resolves after abort.
        await releaseRed.promise;
      }
      return response;
    });
    vi.stubGlobal("fetch", fetch);

    const subscribe = createModelPreviews();
    const publishers = { tile: vi.fn<(generation: ModelGeneration) => void>(), drawer: vi.fn<(generation: ModelGeneration) => void>() };
    const take = (surface: keyof typeof publishers) =>
      subscribe(model, previewRevision(model), inventory, () => true, publishers[surface], surface === "drawer");
    const closeTile = take("tile");
    const closeDrawer = take("drawer");
    const previous = publishers.drawer.mock.lastCall![0];
    expect(publishers.tile.mock.lastCall![0]).toBe(previous);
    const oldResult = previous.ready.catch(error => error);
    const oldPoster = previous.poster().catch(error => error);
    await captured.promise;

    closeDrawer();
    files.set(texture, "blue");
    const closeReopened = take("drawer");
    try {
      const replacement = publishers.drawer.mock.lastCall![0];
      expect(replacement).not.toBe(previous);
      expect(publishers.tile.mock.lastCall![0]).toBe(replacement);
      expect(previous.isCurrent()).toBe(false);
      expect(fetch.mock.calls.find(([url]) => url === texture)?.[1].signal?.aborted).toBe(true);
      const snapshot = await replacement.ready;
      expect(new TextDecoder().decode(snapshot.sidecars.get(texture)?.bytes)).toBe("blue");
      releaseRed.resolve();
      expect(await oldResult).toHaveProperty("name", "AbortError");
      expect(await oldPoster).toHaveProperty("name", "AbortError");
      expect(publishers.tile.mock.calls.map(([generation]) => generation)).toEqual([previous, replacement]);
      expect(publishers.drawer.mock.calls.map(([generation]) => generation)).toEqual([previous, replacement]);
      expect(fetch.mock.calls.map(([url]) => url)).toEqual([model.url, texture, model.url, texture, geometry]);
      expect(replacement.isCurrent()).toBe(true);
      closeReopened();
      expect(replacement.isCurrent()).toBe(true);
      closeTile();
      expect(replacement.isCurrent()).toBe(false);
    } finally {
      releaseRed.resolve();
      closeReopened();
      closeTile();
    }
  });
});
