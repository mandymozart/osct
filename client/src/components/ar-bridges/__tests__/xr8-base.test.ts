import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetXr8Prefetch } from "@engine/scene/xr8-files";

describe("xr8-base: a scan link's engine prefetch (#300)", () => {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response("x"));
  const urls = () => fetchMock.mock.calls.map(([url]) => url.replace(/^.*assets\/xr8\//, ""));

  beforeEach(() => {
    vi.resetModules();
    resetXr8Prefetch();
    fetchMock.mockClear();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => vi.unstubAllGlobals());

  it("xr.js at once, xr-tracking.js only once the configuration and files.json are in; the warm-up waits for it", async () => {
    const { prefetchTrackingEngine, prefetchTrackingEngineAfter } = await import("../xr8-base");
    let release: () => void = () => {};
    const configured = new Promise<void>(resolve => { release = resolve; });
    const scanLink = prefetchTrackingEngineAfter(configured);
    let warmedUp = false;
    void prefetchTrackingEngine("low").then(() => { warmedUp = true; });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(urls()).toEqual(["xr.js"]);
    expect(warmedUp).toBe(false);
    release();
    await scanLink;
    await vi.waitFor(() => expect(warmedUp).toBe(true));
    expect(urls()).toEqual(["xr.js", "xr-tracking.js"]);
    expect(fetchMock.mock.calls.map(([, init]) => init?.priority)).toEqual(["auto", "auto"]);
  });

  it("any other start: both files at once", async () => {
    const { prefetchTrackingEngine } = await import("../xr8-base");
    await prefetchTrackingEngine("low");
    expect(urls()).toEqual(["xr.js", "xr-tracking.js"]);
  });
});
