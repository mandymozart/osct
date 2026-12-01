/**
 * Pure helpers of the performance baseline (#305 stage 1, `baseline.ts`): what kind a request is, the per-kind byte and
 * request totals up to a boundary, and the median of several runs. No I/O – unit-tested in `test/perf-kinds.test.ts`.
 */

export const KINDS = ["js", "css", "font", "image", "texture", "target", "model", "video", "audio", "plugin", "config", "other"] as const;
export type Kind = (typeof KINDS)[number];

/** One finished (or failed) request as the baseline records it; times in ms from navigation start */
export interface RequestRecord {
  url: string;
  /** CDP `Network.ResourceType` (Script, Stylesheet, Image, Media, Font, Fetch, XHR, Document, …) */
  resourceType: string;
  mimeType: string;
  start: number;
  end: number | null;
  /** Bytes over the wire (headers + body, compressed): `loadingFinished.encodedDataLength` */
  transfer: number;
  /** Body bytes after decoding: the sum of `dataReceived.dataLength` */
  decoded: number;
  status: number;
  /** Served from the browser's memory / disk cache or the service worker (no network transfer) */
  cached: boolean;
  failed: boolean;
  /** Encoded bytes of the `dataReceived` events – what arrived of a request that never finished (absent in older runs) */
  received?: number;
}

export interface KindTotals {
  requests: number;
  transfer: number;
  decoded: number;
}

/**
 * Per-kind totals. `all` sums the downloads; `local` is what the browser recorded as a request but did not download:
 * `data:` URLs (the engine's WASM inlined in xr-tracking.js), `blob:` URLs (the grey frames) and repeats of a URL
 * served with no transfer (a second request for `xr.js`, the tracker reading what the preloader fetched). They are
 * kept out of every kind and out of `all`.
 */
export type Totals = Record<Kind, KindTotals> & { all: KindTotals; local: KindTotals };

/**
 * The bytes a request moved over the network. One rule for an aborted request (a video range request the element
 * stopped): what arrived until the abort – the encoded bytes received, or, in runs recorded before those were kept,
 * the decoded bytes (a video is stored without content encoding, so the two match).
 */
export const transferOf = (r: Pick<RequestRecord, "transfer" | "decoded" | "failed" | "received">): number =>
  r.failed ? (r.received ?? r.decoded) : r.transfer;

/** Not a download (see `Totals.local`): `earlier` holds the URLs of the requests started before this one */
export const isLocal = (r: Pick<RequestRecord, "url" | "transfer" | "decoded" | "failed" | "received" | "cached">, earlier: ReadonlySet<string>): boolean =>
  r.url.startsWith("data:") || r.url.startsWith("blob:") || ((r.cached || earlier.has(r.url)) && transferOf(r) === 0);

const ext = (url: string): string => {
  let path = url;
  try {
    path = new URL(url).pathname;
  } catch {
    // not absolute – take it as a path
  }
  const name = path.split("/").pop() ?? "";
  // `.glb.gz`, `.mind.gz`: the content build's gzip copies (`utils/compressed.ts`) – the kind is the inner extension
  const parts = name.toLowerCase().split(".");
  if (parts.length > 2 && parts[parts.length - 1] === "gz") return parts[parts.length - 2];
  return parts.length > 1 ? parts[parts.length - 1] : "";
};

/** The path below `/assets/content/` (CDN builds differ in their prefix), or the pathname when the URL has none */
export const contentKey = (url: string): string => {
  let path = url;
  try {
    path = new URL(url).pathname;
  } catch {
    // a path already
  }
  const at = path.indexOf("/assets/content/");
  return at >= 0 ? path.slice(at) : path;
};

/**
 * The kind of a request. `targets` holds the content keys (`contentKey()`) of the experience's target images and
 * recognition frames (from `game.config.json`): they are images, but they are what the tracker needs to start.
 */
export const classify = (record: Pick<RequestRecord, "url" | "resourceType" | "mimeType">, targets: ReadonlySet<string> = new Set()): Kind => {
  const { url, resourceType } = record;
  const mime = record.mimeType.toLowerCase();
  // A data: URL is no download – the engine's WASM inlined in xr-tracking.js (base64 "\0asm" = "AGFzbQ") counts as js
  if (url.startsWith("data:")) return /base64,AGFzbQ/.test(url.slice(0, 200)) || mime === "application/wasm" ? "js" : mime.startsWith("image/") ? "image" : "other";
  const e = ext(url);
  if (e === "mind" || targets.has(contentKey(url))) return "target";
  if (/\/plugins?\//.test(url) && (e === "js" || e === "mjs" || mime.includes("javascript"))) return "plugin";
  if (/(^|\/)(game\.config|files|latest|landing)\.json$/.test(new URL(url, "https://x").pathname)) return "config";
  // A KTX2 file (#302): a WebGL texture of its own kind; the transcoder (`assets/basis/`) is code
  if (e === "ktx2" || mime === "image/ktx2") return "texture";
  if (/\/assets\/basis\//.test(url)) return "js";
  if (["glb", "gltf", "bin", "drc"].includes(e) || mime.startsWith("model/")) return "model";
  if (["mp4", "webm", "mov", "m4v", "m3u8"].includes(e) || mime.startsWith("video/")) return "video";
  if (["mp3", "wav", "ogg", "opus", "m4a", "aac", "flac"].includes(e) || mime.startsWith("audio/")) return "audio";
  if (["woff", "woff2", "ttf", "otf"].includes(e) || resourceType === "Font" || mime.startsWith("font/")) return "font";
  if (e === "css" || resourceType === "Stylesheet" || mime === "text/css") return "css";
  if (["png", "jpg", "jpeg", "webp", "avif", "gif", "svg", "ico"].includes(e) || resourceType === "Image" || mime.startsWith("image/")) return "image";
  if (["js", "mjs", "wasm"].includes(e) || resourceType === "Script" || mime.includes("javascript") || mime === "application/wasm") return "js";
  return "other";
};

const empty = (): KindTotals => ({ requests: 0, transfer: 0, decoded: 0 });

/**
 * Per-kind totals of the requests **started** at or before `until` (ms from navigation start; `Infinity` = all), each
 * with its full size even when it finished later – the bytes the boundary set in motion. With `from`, only requests
 * started in `[from, until]` count (the loading window); the earlier ones still tell which later requests are repeats.
 */
export const totalsUntil = (records: readonly RequestRecord[], until: number, targets: ReadonlySet<string> = new Set(), from = -Infinity): Totals => {
  const totals = Object.fromEntries([...KINDS, "all", "local"].map(k => [k, empty()])) as Totals;
  const earlier = new Set<string>();
  /** Downloads whose body CDP reported as 0 decoded bytes (`xr-tracking.js`, fetched by the engine's loader) */
  const bodiless = new Map<string, Kind>();
  for (const r of [...records].sort((a, b) => a.start - b.start)) {
    if (r.start > until) break;
    const local = isLocal(r, earlier);
    earlier.add(r.url);
    if (r.start < from) continue; // before the range: only remembered, so a repeat inside it is still recognised
    const kind = classify(r, targets);
    if (!local && r.decoded === 0 && transferOf(r) > 0) bodiless.set(r.url, kind);
    const keys = local ? (["local"] as const) : ([kind, "all"] as const);
    for (const key of keys) {
      const t = totals[key];
      t.requests += 1;
      t.transfer += transferOf(r);
      t.decoded += r.decoded;
    }
    // The repeat that carries such a download's body (its decoded size): the body belongs to the download, counted once
    const owner = local ? bodiless.get(r.url) : undefined;
    if (owner && r.decoded > 0) {
      bodiless.delete(r.url);
      totals.local.decoded -= r.decoded;
      totals[owner].decoded += r.decoded;
      totals.all.decoded += r.decoded;
    }
  }
  return totals;
};

/** Records started in `[from, from + ms]` (the loading window at work after scan ready), earliest first */
export const startedWithin = <T extends RequestRecord>(records: readonly T[], from: number, ms: number): T[] =>
  records.filter(r => r.start >= from && r.start <= from + ms).sort((a, b) => a.start - b.start);

// ---------------------------------------------------------------- #300 loading policy fields

/** Content a scene shows (what "found loaded" and the window's first content look at); targets are not content */
export const CONTENT_KINDS: ReadonlySet<Kind> = new Set<Kind>(["model", "image", "texture", "video", "audio"]);

/** One scene step of a run: `first` is the index of its first request in the run's request list (absent in older runs) */
export interface StepRecord {
  scene: string;
  ms: number;
  requests: number;
  transfer: number;
  /** ms from navigation start when the step's `switchScene` was called (absent in older runs) */
  start?: number;
  first?: number;
}

/**
 * Each step's `[from, to)` range in the run's request list (insertion order: the steps' requests are contiguous). Runs
 * recorded before `first` was kept end with the steps (nothing was recorded after them), so their ranges are counted
 * back from the end.
 */
export const stepRanges = (requestCount: number, steps: readonly StepRecord[]): [number, number][] => {
  let at = steps[0]?.first ?? requestCount - steps.reduce((sum, s) => sum + s.requests, 0);
  return steps.map(s => {
    const from = s.first ?? at;
    at = from + s.requests;
    return [from, at];
  });
};

/** When the tracking engine was first requested: the start of the first request of `…/assets/xr8/xr.js`; null when none */
export const xrJsStart = (records: readonly Pick<RequestRecord, "url" | "start">[]): number | null => {
  const starts = records.filter(r => /\/assets\/xr8\/xr\.js$/.test(new URL(r.url, "https://x").pathname)).map(r => r.start);
  return starts.length ? Math.min(...starts) : null;
};

/**
 * The window's first content download: the first `model` / `image` / `video` / `audio` request (no local one) that
 * started after scan ready and before the first scene step (`firstStep`: its index in the request list), in ms after
 * scan ready; null when there was none.
 */
export const firstWindowContent = (records: readonly (RequestRecord & { kind: Kind })[], scanReady: number | null, firstStep: number = records.length): number | null => {
  if (scanReady === null) return null;
  const earlier = new Set<string>();
  const order = records.map((r, index) => ({ r, index })).sort((a, b) => a.r.start - b.r.start);
  let first: number | null = null;
  for (const { r, index } of order) {
    const local = isLocal(r, earlier);
    earlier.add(r.url);
    if (index >= firstStep || local || r.start < scanReady || !CONTENT_KINDS.has(r.kind)) continue;
    if (first === null || r.start < first) first = r.start;
  }
  return first === null ? null : first - scanReady;
};

/**
 * A download belongs to the step when it started within this many ms of the step's `switchScene()` (#300): the AR scene
 * asks for the scene's own files at once; what starts later is the preload of the next window (`ready` → `preloadScenes`,
 * ≈ +0.4 s), which the harness's wait for a quiet line also catches
 */
export const STEP_OWN_MS = 300;

/**
 * Steps found loaded: none of the step's own `model` / `image` / `video` / `audio` downloads moved bytes (targets
 * excluded) – its own are those that started within `STEP_OWN_MS` of the step's start (`starts[i]`; a run recorded
 * without step starts takes the step's first request). Without `starts` every request of the step counts (the definition
 * before #300's follow-up).
 */
export const stepsFoundLoaded = (
  records: readonly (RequestRecord & { kind: Kind })[],
  ranges: readonly [number, number][],
  starts?: readonly (number | undefined)[],
): number =>
  ranges.filter(([from, to], i) => {
    const step = records.slice(from, to);
    const start = starts ? (starts[i] ?? Math.min(...step.map(r => r.start))) : Infinity;
    const own = starts ? step.filter(r => r.start <= start + STEP_OWN_MS) : step;
    return !own.some(r => CONTENT_KINDS.has(r.kind) && transferOf(r) > 0);
  }).length;

interface RawEntity { ref?: string; assets?: unknown[]; children?: RawEntity[] }
interface RawConfig { entries?: { scene?: string; target?: { entity?: RawEntity } }[]; entities?: Record<string, RawEntity> }

/**
 * The scenes with content of their own (a `game.config.json` as served): a scene one of whose entries' target shows an
 * entity with at least one asset (model, image, video, sound) anywhere in its node tree, shared entities resolved
 */
export const contentScenes = (config: RawConfig): string[] => {
  const entities = config.entities ?? {};
  const hasAssets = (entity: RawEntity | undefined, depth = 0): boolean => {
    const node = entity && entity.assets === undefined && typeof entity.ref === "string" ? entities[entity.ref] : entity;
    return !!node && depth < 32 && ((node.assets?.length ?? 0) > 0 || (node.children ?? []).some(c => hasAssets(c, depth + 1)));
  };
  return [...new Set((config.entries ?? []).filter(e => e.scene && hasAssets(e.target?.entity)).map(e => e.scene!))];
};

/**
 * Steps with content and those of them found loaded (the target of #300, docs/performance.md): a step counts when its
 * scene has content of its own; one without content would count as found loaded by definition and is left out. Only the
 * step's own downloads count (`STEP_OWN_MS`)
 */
export const contentSteps = (records: readonly (RequestRecord & { kind: Kind })[], steps: readonly StepRecord[], ranges: readonly [number, number][], withContent: ReadonlySet<string>) => {
  const kept = ranges.map((range, i) => ({ range, start: steps[i].start })).filter((_, i) => withContent.has(steps[i].scene));
  return { stepsWithContent: kept.length, stepsFoundLoaded: stepsFoundLoaded(records, kept.map(k => k.range), kept.map(k => k.start)) };
};

/** The median of the finite numbers (mean of the two middle ones for an even count); null when there are none */
export const median = (values: readonly (number | null | undefined)[]): number | null => {
  const xs = values.filter((v): v is number => typeof v === "number" && Number.isFinite(v)).sort((a, b) => a - b);
  if (xs.length === 0) return null;
  const mid = Math.floor(xs.length / 2);
  return xs.length % 2 ? xs[mid] : (xs[mid - 1] + xs[mid]) / 2;
};

/**
 * The CPU probe (#302, 2026-12-01): a fixed loop, the fastest of five rounds, in ms. Run in the page's target before the CPU
 * throttle is set (the reference) and again at the end of the run: their ratio is the slowdown the page actually ran with.
 * Two 6.32.1 runs on 2026-12-01 ran the same code markedly faster (game.config.json → plugins chunk 52 and 122 ms against
 * 170–230 ms in every other run; TBT-like to app ready 0.33 s against ≈ 1.0 s) – a weaker throttle, not a faster app.
 */
export const CPU_PROBE = `(() => { let best = Infinity, x = 1; for (let round = 0; round < 5; round++) { const t = performance.now(); for (let i = 0; i < 3e6; i++) x = (x * 31 + i) % 1000003; best = Math.min(best, performance.now() - t); } return x < 0 ? -1 : best; })()`;

/** The slowdown a run's page had: the end probe ÷ the reference (both ms of `CPU_PROBE`); null when either is missing */
export const cpuSlowdown = (referenceMs: number | null | undefined, endMs: number | null | undefined): number | null =>
  typeof referenceMs === "number" && typeof endMs === "number" && referenceMs > 0 && endMs > 0 ? endMs / referenceMs : null;

/** A throttle weaker than the one set: under three quarters of the rate (×4 set, under ×3 measured) */
export const weakThrottle = (slowdown: number | null, rate: number): boolean => slowdown !== null && rate > 1 && slowdown < rate * 0.75;

/** Total Blocking Time-like: the part of each long task beyond 50 ms, for tasks starting in `[from, to]` */
export const blockingTime = (tasks: readonly { start: number; duration: number }[], from: number, to: number): number =>
  tasks.filter(t => t.start >= from && t.start <= to).reduce((sum, t) => sum + Math.max(0, t.duration - 50), 0);

/** Human-readable bytes: KB / MB with one decimal (1 KB = 1024 B) */
export const formatBytes = (bytes: number | null): string => {
  if (bytes === null) return "–";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
};
