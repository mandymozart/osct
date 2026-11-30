import { describe, expect, it } from "vitest";
import { blockingTime, classify, contentKey, formatBytes, median, startedWithin, totalsUntil, type RequestRecord } from "../perf/kinds.ts";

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
