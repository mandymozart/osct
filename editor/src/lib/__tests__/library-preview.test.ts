import { afterEach, describe, expect, it, vi } from "vitest";
import type { Asset } from "#lib/api.js";
import { peakCache } from "#lib/components/faces/sample-waveform.js";
import { audioDelivery, previewRevision } from "#lib/panels/library-preview.js";
import { resolveModel } from "#lib/panels/model-preview.js";

const base = "https://preview.example/delivery/";
const model: Asset = {
  id: "model", url: base + "model.gltf", kind: "gltf", mime: "model/gltf+json",
  name: "Model", size: 128, width: null, height: null, durationMs: null,
  version: 1, usages: 0, imported: true, credits: null, createdAt: "", updatedAt: "",
};
const inventory = { revision: "fixture", urls: new Set([model.url, base + "color.png", base + "shape.bin"]) };
const root = JSON.stringify({ asset: { version: "2.0" }, images: [{ uri: "color.png" }], buffers: [{ uri: "shape.bin" }] });

afterEach(() => vi.unstubAllGlobals());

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
});
