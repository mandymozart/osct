import { describe, expect, it } from "vitest";
import { blockingTime, classify, CONTENT_KINDS, contentKey, CPU_PROBE, cpuSlowdown, formatBytes, isLocal, median, startedWithin, totalsUntil, transferOf, weakThrottle, type RequestRecord } from "../perf/kinds.ts";
import { gpuBytes, mipLevels } from "../../client/perf/gl-bytes.ts";

describe("KTX2 in the harness (#302 step 7)", () => {
  const rec = (url: string, extra: Partial<RequestRecord> = {}): RequestRecord => ({
    url, resourceType: "Other", mimeType: "", start: 0, end: 1, transfer: 100, decoded: 300, status: 200, cached: false, failed: false, ...extra,
  });

  it("a .ktx2 is a texture – content, so the window and 'found loaded' count it; the transcoder is code", () => {
    expect(classify(rec("https://cdn/assets/osct/1e4c/v1.1024.ktx2"))).toBe("texture");
    expect(classify(rec("https://cdn/a/x", { mimeType: "image/ktx2" }))).toBe("texture");
    expect(CONTENT_KINDS.has("texture")).toBe(true);
    expect(classify(rec("https://x/assets/basis/basis_transcoder.wasm"))).toBe("js");
    expect(classify(rec("https://x/assets/basis/basis_transcoder.js"))).toBe("js");
  });

  it("GPU bytes per GL format: RGBA8 4 B per pixel, BC1 / ETC2 RGB 8 B and BC3 / BC7 / ETC2 RGBA / ASTC 4×4 16 B per 4×4 block", () => {
    const RGBA8 = 0x8058;
    expect(gpuBytes(RGBA8, 1024, 1024)).toBe(4 * 1024 * 1024);
    expect(gpuBytes(0x83f0, 1024, 1024)).toBe(1024 * 1024 / 2); // BC1
    expect(gpuBytes(0x9274, 1024, 1024)).toBe(1024 * 1024 / 2); // ETC2 RGB
    expect(gpuBytes(0x9278, 1024, 1024)).toBe(1024 * 1024); // ETC2 RGBA
    expect(gpuBytes(0x83f3, 1024, 1024)).toBe(1024 * 1024); // BC3
    expect(gpuBytes(0x8e8c, 1024, 1024)).toBe(1024 * 1024); // BC7
    expect(gpuBytes(0x93b0, 1024, 1024)).toBe(1024 * 1024); // ASTC 4×4
    expect(gpuBytes(0x83f0, 862, 1200)).toBe(Math.ceil(862 / 4) * 300 * 8); // padded to whole blocks
  });

  it("mips: the whole chain adds about a third", () => {
    expect(mipLevels(1024, 1024)).toBe(11);
    expect(gpuBytes(0x8058, 1024, 1024, 11)).toBe(5592404);
    expect(gpuBytes(0x83f0, 1024, 1024, 11)).toBe(699064);
  });
});

const rec = (url: string, extra: Partial<RequestRecord> = {}): RequestRecord => ({
  url, resourceType: "Other", mimeType: "", start: 0, end: 1, transfer: 100, decoded: 300, status: 200, cached: false, failed: false, ...extra,
});

describe("perf kinds (#305 baseline)", () => {
  it("classifies by extension, MIME type and resource type", () => {
    expect(classify(rec("https://x/assets/app/main-abc.js"))).toBe("js");
    expect(classify(rec("https://x/assets/xr8/xr-tracking.js", { resourceType: "Fetch" }))).toBe("js");
    expect(classify(rec("https://x/assets/app/main.css"))).toBe("css");
    expect(classify(rec("https://cdn/fonts/abc-areal/ABCArealVariable.woff2"))).toBe("font");
    expect(classify(rec("https://cdn/a/v1.webp"))).toBe("image");
    expect(classify(rec("https://cdn/a/model.glb.gz"))).toBe("model");
    expect(classify(rec("https://cdn/a/clip.mp4", { status: 206 }))).toBe("video");
    expect(classify(rec("https://cdn/a/x", { mimeType: "audio/mpeg" }))).toBe("audio");
    expect(classify(rec("https://cdn/v/assets/content/plugins/blowup/plugin-0e220f.js"))).toBe("plugin");
    expect(classify(rec("https://cdn/osct/staging/osct/e945/game.config.json"))).toBe("config");
    expect(classify(rec("https://x/api/experiences/osct/manifest.webmanifest"))).toBe("other");
  });

  it("counts target images and .mind files as targets, matched below /assets/content/", () => {
    const targets = new Set([contentKey("https://cdn/staging/b2a3/assets/content/entries/p003-2/target.jpg")]);
    expect(classify(rec("https://other-cdn/build/assets/content/entries/p003-2/target.jpg"), targets)).toBe("target");
    expect(classify(rec("https://cdn/build/assets/content/entries/p004-1/target.jpg"), targets)).toBe("image");
    expect(classify(rec("https://cdn/build/spread1.mind.gz"))).toBe("target");
  });

  it("counts the engine's inlined WASM (a data: URL) as js", () => {
    expect(classify(rec("data:application/octet-stream;base64,AGFzbQEAAAAB", { mimeType: "application/octet-stream" }))).toBe("js");
    expect(classify(rec("data:image/png;base64,iVBOR", { mimeType: "image/png" }))).toBe("image");
  });

  it("totals the requests started up to a boundary, each with its full size", () => {
    const records = [rec("a.js", { start: 10 }), rec("b.css", { start: 20 }), rec("c.js", { start: 30, transfer: 50, decoded: 70 })];
    const t = totalsUntil(records, 20);
    expect(t.js).toEqual({ requests: 1, transfer: 100, decoded: 300 });
    expect(t.css.requests).toBe(1);
    expect(t.all).toEqual({ requests: 2, transfer: 200, decoded: 600 });
    expect(totalsUntil(records, Infinity).js).toEqual({ requests: 2, transfer: 150, decoded: 370 });
  });

  it("keeps data: and blob: URLs and zero-transfer repeats out of the kinds and of all (the local row)", () => {
    const wasm = rec("data:application/octet-stream;base64,AGFzbQEAAAAB", { start: 5, transfer: 0, decoded: 2_623_592 });
    const records = [
      rec("https://x/assets/xr8/xr.js", { start: 1, transfer: 316_758, decoded: 1_014_245 }),
      rec("https://x/assets/xr8/xr.js", { start: 2, transfer: 0, decoded: 0 }), // the second request, no transfer
      rec("https://x/assets/xr8/xr-tracking.js", { start: 3, transfer: 0, decoded: 0, cached: true }),
      wasm,
      rec("blob:https://x/ce94", { start: 6, transfer: 0, decoded: 40_000 }),
    ];
    const t = totalsUntil(records, Infinity);
    expect(t.js).toEqual({ requests: 1, transfer: 316_758, decoded: 1_014_245 });
    expect(t.all).toEqual(t.js);
    expect(t.local).toEqual({ requests: 4, transfer: 0, decoded: 2_663_592 });
    expect(isLocal(records[0], new Set())).toBe(false);
    expect(isLocal(records[1], new Set([records[0].url]))).toBe(true);
  });

  it("gives a download reported with no decoded body the body of its repeat, once", () => {
    const records = [
      rec("https://x/assets/xr8/xr-tracking.js", { start: 1, resourceType: "Fetch", transfer: 1_053_197, decoded: 0 }),
      rec("https://x/assets/xr8/xr-tracking.js", { start: 2, resourceType: "Script", transfer: 0, decoded: 3_887_693, cached: true }),
    ];
    const t = totalsUntil(records, Infinity);
    expect(t.js).toEqual({ requests: 1, transfer: 1_053_197, decoded: 3_887_693 });
    expect(t.local).toEqual({ requests: 1, transfer: 0, decoded: 0 });
  });

  it("recognises repeats inside a range by the requests before it", () => {
    const records = [rec("https://x/t.jpg", { start: 10, transfer: 500 }), rec("https://x/t.jpg", { start: 100, transfer: 0, decoded: 500 }), rec("https://x/u.jpg", { start: 110 })];
    const t = totalsUntil(records, 200, new Set(), 50);
    expect(t.all.requests).toBe(1);
    expect(t.local.requests).toBe(1);
  });

  it("counts an aborted request by what arrived (received, else decoded for older runs)", () => {
    expect(transferOf(rec("v.mp4", { failed: true, transfer: 0, received: 1234, decoded: 1300 }))).toBe(1234);
    expect(transferOf(rec("v.mp4", { failed: true, transfer: 0, decoded: 1300 }))).toBe(1300);
    expect(transferOf(rec("a.js", { transfer: 99 }))).toBe(99);
  });

  it("lists the requests started in a window, earliest first", () => {
    const records = [rec("late", { start: 900 }), rec("in2", { start: 600 }), rec("in1", { start: 500 }), rec("early", { start: 100 })];
    expect(startedWithin(records, 500, 400).map(r => r.url)).toEqual(["in1", "in2", "late"]);
  });

  it("takes the median of the finite values", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([null, 5, undefined, Number.NaN])).toBe(5);
    expect(median([])).toBeNull();
  });

  it("sums the blocking part of long tasks in a range", () => {
    const tasks = [{ start: 100, duration: 80 }, { start: 500, duration: 250 }, { start: 2000, duration: 400 }];
    expect(blockingTime(tasks, 0, 1000)).toBe(30 + 200);
  });

  it("formats bytes", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2048)).toBe("2.0 KB");
    expect(formatBytes(3 * 1024 * 1024)).toBe("3.00 MB");
    expect(formatBytes(null)).toBe("–");
  });
});

describe("CPU probe (#302, 6.33.1): the slowdown a run's page actually had", () => {
  it("the probe is a fixed loop that returns its fastest round in ms", () => {
    const ms = (0, eval)(CPU_PROBE) as number;
    expect(ms).toBeGreaterThan(0);
    expect(ms).toBeLessThan(5000);
  });

  it("slowdown = end ÷ reference; null when a probe is missing", () => {
    expect(cpuSlowdown(10, 40)).toBe(4);
    expect(cpuSlowdown(null, 40)).toBeNull();
    expect(cpuSlowdown(10, undefined)).toBeNull();
    expect(cpuSlowdown(0, 40)).toBeNull();
  });

  it("a throttle under three quarters of the rate set is weak; no throttle set is never flagged", () => {
    expect(weakThrottle(4.0, 4)).toBe(false);
    expect(weakThrottle(3.1, 4)).toBe(false);
    expect(weakThrottle(2.4, 4)).toBe(true); // the 6.32.1 runs of 2026-12-01 ran about this much faster
    expect(weakThrottle(1.0, 1)).toBe(false);
    expect(weakThrottle(null, 4)).toBe(false);
  });
});
