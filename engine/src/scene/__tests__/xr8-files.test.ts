import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prefetchXr8, resetXr8Prefetch, XR8_FILES } from "../xr8-files";

describe("xr8-files: the engine's prefetch by trigger (#300)", () => {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response("x"));

  beforeEach(() => {
    resetXr8Prefetch();
    fetchMock.mockClear();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => vi.unstubAllGlobals());

  it("fetches xr.js and xr-tracking.js from the base, at the given priority (default: auto)", async () => {
    await prefetchXr8("/assets/xr8/");
    expect(fetchMock.mock.calls.map(([url, init]) => [url, init?.priority])).toEqual([
      ["/assets/xr8/xr.js", "auto"],
      ["/assets/xr8/xr-tracking.js", "auto"],
    ]);
    expect(XR8_FILES).toEqual(["xr.js", "xr-tracking.js"]);
  });

  it("fetches once per file: a later trigger (the warm-up) shares the first download", async () => {
    const first = prefetchXr8("/assets/xr8/");
    const second = prefetchXr8("/assets/xr8/", "low");
    await Promise.all([first, second]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("fetches only the files named: a scan link's xr.js first, the tracking chunk later (#300)", async () => {
    await prefetchXr8("/assets/xr8/", "auto", ["xr.js"]);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/assets/xr8/xr.js"]);
    await prefetchXr8("/assets/xr8/", "low");
    expect(fetchMock.mock.calls.map(([url, init]) => [url, init?.priority])).toEqual([
      ["/assets/xr8/xr.js", "auto"],
      ["/assets/xr8/xr-tracking.js", "low"],
    ]);
  });

  it("only logs a failed prefetch, and the next call tries again", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    await expect(prefetchXr8("/assets/xr8/", "low")).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
    await prefetchXr8("/assets/xr8/");
    expect(fetchMock).toHaveBeenCalledTimes(3); // only the failed file again
    warn.mockRestore();
  });
});
