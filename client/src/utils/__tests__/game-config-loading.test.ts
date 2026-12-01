import { readFileSync } from "fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ErrorCode } from "@/types";
import { CONTENT_SCHEMA_VERSION, OLDEST_READABLE_SCHEMA_MAJOR, parseContentSchema } from "@shared/types/game-config";
import { compressedUrl } from "@/utils/compressed";
import {
  checkContentCompatibility,
  contentPathOf,
  contentUrl,
  getAssets,
  getConfigurationError,
  getContentBaseUrl,
  getContentSizes,
  getEntries,
  getImpulsePins,
  getScenes,
  getTargets,
  isContentUrl,
  loadContentFiles,
  loadGameConfiguration,
} from "@/utils/game-config";

/** The bundled configuration as data (read, not imported: only utils/game-config.ts imports it – RULES #14) */
const bundled = JSON.parse(readFileSync(resolve(__dirname, "../../game.config.json"), "utf8")) as {
  version: { version: string; hash: string; schema: string };
  scenes: unknown[];
};

/**
 * Loading the game configuration from a content base URL (the CDN): latest.json names the current version, its
 * immutable folder holds game.config.json, files.json and the content files; content paths become URLs of that
 * folder. Also the startup compatibility check (content schema MAJOR only) and load failures.
 */

const BASE = "https://cdn.test/staging";
const BUILD = "0123456789ab";
const VERSION = `${BASE}/${BUILD}`;
const manifest = { build: BUILD, hash: "x", schema: CONTENT_SCHEMA_VERSION, version: "1.7.2", activatedAt: "2026-10-28T00:00:00.000Z" };
const app = parseContentSchema(CONTENT_SCHEMA_VERSION)!;
const schema = (major: number, minor: number) => `${major}.${minor}`;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** A fetch answering the environment's files (query strings ignored, like the CDN) */
const cdn = (files: Record<string, unknown>) =>
  vi.fn(async (url: string | URL | Request) => {
    const key = String(url).split("?")[0];
    return key in files ? json(files[key]) : new Response("not found", { status: 404 });
  }) as unknown as typeof fetch;

const withSchema = (value: string) => ({ ...bundled, version: { ...bundled.version, schema: value } });

describe("loading the game configuration from a content base URL", () => {
  // Every test file starts with the bundled configuration (test setup); put it back for the next tests
  afterEach(async () => {
    await loadGameConfiguration();
  });

  it("follows latest.json to the version folder and turns content paths into its URLs", async () => {
    const imagePath = getScenes().flatMap(s => getTargets(s.id))[0].imageSrc as string;
    const fetch = cdn({
      [`${BASE}/latest.json`]: manifest,
      [`${VERSION}/game.config.json`]: bundled,
      [`${VERSION}/files.json`]: { [imagePath]: { size: 1234, v: "0123456789ab" } },
    });
    expect(await loadGameConfiguration({ baseUrl: `${BASE}/`, fetch })).toBeNull();
    expect(getConfigurationError()).toBeNull();
    expect(getContentBaseUrl()).toBe(VERSION);

    const scenes = getScenes();
    expect(scenes.length).toBe(bundled.scenes.length);
    const imageSrc = scenes.flatMap(s => getTargets(s.id))[0].imageSrc;
    expect(imageSrc).toBe(`${VERSION}${imagePath}`);
    expect(getAssets().every(a => a.src.startsWith(`${VERSION}/assets/content/`))).toBe(true);
    expect(getEntries().flatMap(e => (e.image ? [e.image] : [])).every(src => src.startsWith(`${VERSION}/assets/content/`))).toBe(true);
    expect(isContentUrl(imageSrc)).toBe(true);
    expect(isContentUrl("https://example.org/page")).toBe(false);
    expect(contentPathOf(imageSrc)).toBe(imagePath);
    expect(getContentSizes()).toEqual({ [imageSrc]: 1234 });

    // latest.json is the only file that changes: revalidated, with a value that changes every minute
    const requests = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls;
    const [url, init] = requests[0];
    expect(String(url)).toMatch(new RegExp(`^${BASE}/latest\\.json\\?t=\\d+$`));
    expect((init as RequestInit).cache).toBe("no-cache");
    // The version folder is immutable: plain requests
    expect(requests.slice(1).map(([u]) => String(u)).sort()).toEqual([`${VERSION}/files.json`, `${VERSION}/game.config.json`]);
  });

  it("requires the full published digest for an impulse in the current edition", async () => {
    const digest = "a".repeat(64);
    const path = `/assets/content/impulses/${digest}.wav`;
    for (const sha256 of [undefined, "b".repeat(64), digest]) {
      const fetch = cdn({
        [`${BASE}/latest.json`]: manifest,
        [`${VERSION}/game.config.json`]: bundled,
        [`${VERSION}/files.json`]: { [path]: { size: 16, v: digest.slice(0, 12), sha256 } },
      });
      expect(await loadGameConfiguration({ baseUrl: BASE, fetch })).toBeNull();
      expect(getImpulsePins().get(path)).toEqual(sha256 === digest ? { url: VERSION + path, sha256 } : undefined);
    }
  });

  it("loads the .gz copy of a CDN model from the same version folder", async () => {
    const model = "/assets/content/entities/x/model.glb";
    await loadGameConfiguration({ baseUrl: BASE, fetch: cdn({ [`${BASE}/latest.json`]: manifest, [`${VERSION}/game.config.json`]: bundled }) });
    vi.stubGlobal("DecompressionStream", class {});
    expect(compressedUrl(contentUrl(model))).toBe(`${VERSION}${model}.gz`);
    vi.unstubAllGlobals();
  });

  it("deferFiles: files.json only when loadContentFiles() asks for it (the reader, after its first render – #300)", async () => {
    const imagePath = getScenes().flatMap(s => getTargets(s.id))[0].imageSrc as string;
    const fetch = cdn({
      [`${BASE}/latest.json`]: manifest,
      [`${VERSION}/game.config.json`]: bundled,
      [`${VERSION}/files.json`]: { [imagePath]: { size: 1234, v: "0123456789ab" } },
    });
    const urls = () => (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.map(([u]) => String(u).split("?")[0]);
    expect(await loadGameConfiguration({ baseUrl: BASE, fetch, deferFiles: true })).toBeNull();
    expect(urls()).toEqual([`${BASE}/latest.json`, `${VERSION}/game.config.json`]);
    expect(getContentSizes()).toEqual({});
    const loading = loadContentFiles();
    expect(loadContentFiles()).toBe(loading); // once
    await loading;
    expect(urls()).toEqual([`${BASE}/latest.json`, `${VERSION}/game.config.json`, `${VERSION}/files.json`]);
    expect(getContentSizes()).toEqual({ [`${VERSION}${imagePath}`]: 1234 });
    await loadContentFiles();
    expect(urls()).toHaveLength(3);
  });

  it("deferFiles: a files.json still on its way never lands on a configuration loaded after it", async () => {
    const imagePath = getScenes().flatMap(s => getTargets(s.id))[0].imageSrc as string;
    let answer: (response: Response) => void = () => {};
    const fetch = vi.fn(async (url: string | URL | Request) => {
      const key = String(url).split("?")[0];
      if (key === `${VERSION}/files.json`) return new Promise<Response>(resolve => { answer = resolve; });
      return key === `${BASE}/latest.json` ? json(manifest) : json(bundled);
    }) as unknown as typeof globalThis.fetch;
    await loadGameConfiguration({ baseUrl: BASE, fetch, deferFiles: true });
    const late = loadContentFiles();
    await vi.waitFor(() => expect((fetch as unknown as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(3));
    await loadGameConfiguration({ baseUrl: BASE, fetch: cdn({ [`${BASE}/latest.json`]: manifest, [`${VERSION}/game.config.json`]: bundled, [`${VERSION}/files.json`]: {} }) });
    answer(json({ [imagePath]: { size: 99, v: "x" } }));
    await late;
    expect(getContentSizes()).toEqual({});
  });

  it("loads without files.json", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetch = cdn({ [`${BASE}/latest.json`]: manifest, [`${VERSION}/game.config.json`]: bundled });
    expect(await loadGameConfiguration({ baseUrl: BASE, fetch })).toBeNull();
    expect(getContentSizes()).toEqual({});
    vi.restoreAllMocks();
  });

  it("keeps the bundled configuration's paths when no base URL is set", async () => {
    await loadGameConfiguration({ baseUrl: "" });
    expect(getContentBaseUrl()).toBe("");
    expect(getContentSizes()).toBeNull();
    const imageSrc = getScenes().flatMap(s => getTargets(s.id))[0].imageSrc;
    expect(imageSrc).toMatch(/^\/assets\/content\//);
    expect(isContentUrl(imageSrc)).toBe(true);
    expect(contentUrl(imageSrc)).toBe(imageSrc);
  });

  it("fails with a critical error when the configuration cannot be loaded or is invalid", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const offline = await loadGameConfiguration({ baseUrl: BASE, fetch: () => Promise.reject(new TypeError("Failed to fetch")) });
    expect(offline).toMatchObject({ code: ErrorCode.NETWORK_ERROR, type: "critical" });
    expect(getScenes()).toEqual([]);

    const failing = await loadGameConfiguration({ baseUrl: BASE, fetch: () => Promise.resolve(new Response("", { status: 503 })) });
    expect(failing).toMatchObject({ code: ErrorCode.NETWORK_ERROR, type: "critical" });

    const bogus = await loadGameConfiguration({ baseUrl: BASE, fetch: cdn({ [`${BASE}/latest.json`]: { build: "../x" } }) });
    expect(bogus).toMatchObject({ code: ErrorCode.NETWORK_ERROR, type: "critical" });

    const gone = await loadGameConfiguration({ baseUrl: BASE, fetch: cdn({ [`${BASE}/latest.json`]: manifest }) });
    expect(gone).toMatchObject({ code: ErrorCode.NETWORK_ERROR, type: "critical" });

    const broken = await loadGameConfiguration({
      baseUrl: BASE,
      fetch: cdn({ [`${BASE}/latest.json`]: manifest, [`${VERSION}/game.config.json`]: { version: {} } }),
    });
    expect(broken).toMatchObject({ code: ErrorCode.GAME_CONFIGURATION_INVALID, type: "critical" });
    vi.restoreAllMocks();
  });

  it("tells an experience with nothing published (latest.json 404) apart from a failure (#483)", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const error = await loadGameConfiguration({ baseUrl: BASE, fetch: cdn({}) });
    expect(error).toMatchObject({ code: ErrorCode.NOT_PUBLISHED, type: "info", msg: "This book is not published here yet." });
    expect(getConfigurationError()).toBe(error);
    expect(getScenes()).toEqual([]);

    // A version folder that is gone while latest.json names it stays a failure, not "not published"
    vi.spyOn(console, "error").mockImplementation(() => {});
    const gone = await loadGameConfiguration({ baseUrl: BASE, fetch: cdn({ [`${BASE}/latest.json`]: manifest }) });
    expect(gone).toMatchObject({ code: ErrorCode.NETWORK_ERROR });
    vi.restoreAllMocks();
  });
});

// RULES #10 – the content schema MAJOR.MINOR is the only compatibility rule; the app version is information
describe("content compatibility", () => {
  const check = (value: string, version = bundled.version.version) =>
    checkContentCompatibility({ version, timestamp: "", schema: value });

  it("loads any MINOR of the app's MAJOR, newer or older", () => {
    expect(check(schema(app.major, app.minor))).toBeNull();
    expect(check(schema(app.major, app.minor + 3))).toBeNull();
    vi.spyOn(console, "info").mockImplementation(() => {});
    if (app.minor > 0) expect(check(schema(app.major, app.minor - 1))).toBeNull();
    vi.restoreAllMocks();
  });

  it("refuses another MAJOR: newer content asks for an app update", () => {
    expect(check(schema(app.major + 1, 0))).toMatchObject({ code: ErrorCode.NOT_SUPPORTED, type: "critical" });
    expect(check(schema(app.major + 1, 0))?.details?.[0]).toMatch(/update the app/);
    // Schema 5.0 (#334) reshaped every rule's condition into an expression: content older than MAJOR 5 is refused
    expect(OLDEST_READABLE_SCHEMA_MAJOR).toBe(6);
    expect(check(schema(4, 3))?.details?.[0]).toMatch(/newer build/);
    expect(check(schema(3, 0))?.details?.[0]).toMatch(/newer build/);
    expect(check(schema(2, 36))?.details?.[0]).toMatch(/newer build/);
    expect(check(schema(1, 9))?.details?.[0]).toMatch(/newer build/);
  });

  it("ignores the app version the content was built with", () => {
    expect(check(CONTENT_SCHEMA_VERSION, "0.1.0")).toBeNull();
    expect(check(CONTENT_SCHEMA_VERSION, "99.0.0")).toBeNull();
  });

  it("refuses content of a newer MAJOR at startup and loads a newer MINOR", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});
    const newer = await loadGameConfiguration({
      baseUrl: BASE,
      fetch: cdn({ [`${BASE}/latest.json`]: manifest, [`${VERSION}/game.config.json`]: withSchema(schema(app.major + 1, 0)) }),
    });
    expect(newer).toMatchObject({ code: ErrorCode.NOT_SUPPORTED, type: "critical" });
    expect(newer?.msg).not.toBe("");
    expect(getScenes()).toEqual([]);

    const minor = await loadGameConfiguration({
      baseUrl: BASE,
      fetch: cdn({ [`${BASE}/latest.json`]: manifest, [`${VERSION}/game.config.json`]: withSchema(schema(app.major, app.minor + 1)) }),
    });
    expect(minor).toBeNull();
    expect(getScenes().length).toBe(bundled.scenes.length);
    vi.restoreAllMocks();
    await loadGameConfiguration();
  });
});
