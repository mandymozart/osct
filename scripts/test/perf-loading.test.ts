import { describe, expect, it } from "vitest";
import { contentScenes, contentSteps, firstWindowContent, STEP_OWN_MS, stepRanges, stepsFoundLoaded, xrJsStart, type Kind, type RequestRecord } from "../perf/kinds.ts";

const rec = (url: string, kind: Kind, start: number, extra: Partial<RequestRecord> = {}): RequestRecord & { kind: Kind } => ({
  url, kind, resourceType: "Other", mimeType: "", start, end: start + 1, transfer: 100, decoded: 300, status: 200, cached: false, failed: false, ...extra,
});

describe("perf loading-policy fields (#300 step 0)", () => {
  it("xrJsStart is the first request of /assets/xr8/xr.js, not xr-tracking.js", () => {
    expect(xrJsStart([rec("https://x/assets/xr8/xr-tracking.js", "js", 100), rec("https://x/assets/xr8/xr.js", "js", 900), rec("https://x/assets/xr8/xr.js", "js", 400)])).toBe(400);
    expect(xrJsStart([rec("https://x/assets/app/main.js", "js", 10)])).toBeNull();
  });

  it("stepRanges uses the recorded index, or counts older runs back from the end", () => {
    expect(stepRanges(10, [{ scene: "a", ms: 1, requests: 2, transfer: 0 }, { scene: "b", ms: 1, requests: 3, transfer: 0 }])).toEqual([[5, 7], [7, 10]]);
    expect(stepRanges(12, [{ scene: "a", ms: 1, requests: 2, transfer: 0, first: 4 }, { scene: "b", ms: 1, requests: 3, transfer: 0, first: 6 }])).toEqual([[4, 6], [6, 9]]);
    expect(stepRanges(5, [])).toEqual([]);
  });

  it("firstWindowContent: the first content download after scan ready and before the first step, relative to scan ready", () => {
    const records = [
      rec("https://cdn/a.glb", "model", 500), // before scan ready
      rec("https://cdn/t.jpg", "target", 1100), // a target, not content
      rec("blob:https://x/1", "image", 1200, { transfer: 0 }), // local
      rec("https://cdn/b.webp", "image", 3000),
      rec("https://cdn/c.glb", "model", 9000), // the first step's
    ];
    expect(firstWindowContent(records, 1000, 4)).toBe(2000);
    expect(firstWindowContent(records, 1000, 3)).toBeNull();
    expect(firstWindowContent(records, null, 4)).toBeNull();
  });

  it("stepsFoundLoaded counts steps where no content request moved bytes; targets and cache hits do not count", () => {
    const records = [
      rec("https://cdn/a.glb", "model", 1), // step 1: loaded
      rec("https://cdn/t.jpg", "target", 2), // step 2: only a target → found loaded
      rec("https://cdn/b.glb", "model", 3, { cached: true, transfer: 0 }), // step 3: a cache hit → found loaded
      rec("https://cdn/v.mp4", "video", 4, { failed: true, transfer: 0, received: 5000 }), // step 4: an aborted video that moved bytes
    ];
    expect(stepsFoundLoaded(records, [[0, 1], [1, 2], [2, 3], [3, 4]])).toBe(2);
  });

  it("stepsFoundLoaded with step starts counts only the step's own downloads – those started within STEP_OWN_MS", () => {
    const records = [
      rec("https://cdn/a.glb", "model", 1000, { cached: true, transfer: 0 }), // step 1: its own file, a cache hit
      rec("https://cdn/n.glb", "model", 1000 + STEP_OWN_MS + 100), // step 1: the next window's preload → not the step's
      rec("https://cdn/b.webp", "image", 5000 + STEP_OWN_MS), // step 2: its own, downloaded (at the edge)
      rec("https://cdn/c.glb", "model", 9000, { transfer: 0, cached: true }), // step 3 (no recorded start): first request
      rec("https://cdn/d.glb", "model", 9200), // step 3: within 300 ms of its first request → its own
      rec("https://cdn/e.glb", "model", 13600), // step 4 (no recorded start): first request
    ];
    const ranges: [number, number][] = [[0, 2], [2, 3], [3, 5], [5, 6]];
    expect(stepsFoundLoaded(records, ranges, [1000, 5000, undefined, undefined])).toBe(1);
    expect(stepsFoundLoaded(records, ranges)).toBe(0); // without starts every request of the step counts
    const steps = ["a", "b", "c", "d"].map((scene, i) => ({ scene, ms: 1, requests: 1, transfer: 0, start: [1000, 5000, undefined, undefined][i] }));
    expect(contentSteps(records, steps, ranges, new Set(["a", "b"]))).toEqual({ stepsWithContent: 2, stepsFoundLoaded: 1 });
  });

  it("contentScenes: scenes whose entries' targets show an asset anywhere in the tree, shared entities resolved", () => {
    const config = {
      entities: { shared: { assets: [{ src: "/a.glb" }] }, empty: { assets: [] } },
      entries: [
        { scene: "a", target: { entity: { assets: [{ src: "/b.webp" }] } } },
        { scene: "b", target: { entity: { ref: "shared" } } },
        { scene: "c", target: { entity: { ref: "empty" } } },
        { scene: "d", target: { entity: { assets: [], children: [{ assets: [{ src: "/v.mp4" }] }] } } },
        { scene: "e" }, // no target
        { scene: "a", target: { entity: { assets: [{ src: "/c.webp" }] } } },
      ],
    };
    expect(contentScenes(config)).toEqual(["a", "b", "d"]);
  });

  it("contentSteps leaves out steps whose scene has no content (they would count as found loaded by definition)", () => {
    const records = [rec("https://cdn/a.glb", "model", 1), rec("https://cdn/t.jpg", "target", 2), rec("https://cdn/b.glb", "model", 3, { cached: true, transfer: 0 })];
    const steps = ["a", "empty", "b"].map(scene => ({ scene, ms: 1, requests: 1, transfer: 0 }));
    expect(contentSteps(records, steps, [[0, 1], [1, 2], [2, 3]], new Set(["a", "b"]))).toEqual({ stepsWithContent: 2, stepsFoundLoaded: 1 });
  });
});
