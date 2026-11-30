/**
 * Pure helpers of the performance baseline (#305 stage 1, `baseline.ts`): what kind a request is, the per-kind byte and
 * request totals up to a boundary, and the median of several runs. No I/O – unit-tested in `test/perf-kinds.test.ts`.
 */

export const KINDS = ["js", "css", "font", "image", "target", "model", "video", "audio", "plugin", "config", "other"] as const;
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
  /** The kind when already known (a stored run) – `totalsUntil()` takes it instead of classifying again */
  kind?: Kind;
}

export interface KindTotals {
  requests: number;
  transfer: number;
  decoded: number;
}

export type Totals = Record<Kind, KindTotals> & { all: KindTotals };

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
  if (["glb", "gltf", "bin", "ktx2", "drc"].includes(e) || mime.startsWith("model/")) return "model";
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
 * with its full size even when it finished later – the bytes the boundary set in motion.
 */
export const totalsUntil = (records: readonly RequestRecord[], until: number, targets: ReadonlySet<string> = new Set()): Totals => {
  const totals = Object.fromEntries([...KINDS, "all"].map(k => [k, empty()])) as Totals;
  for (const r of records) {
    if (r.start > until) continue;
    for (const key of [r.kind ?? classify(r, targets), "all"] as const) {
      const t = totals[key];
      t.requests += 1;
      t.transfer += r.transfer;
      t.decoded += r.decoded;
    }
  }
  return totals;
};

/** Records started in `[from, from + ms]` (the loading window at work after scan ready), earliest first */
export const startedWithin = <T extends RequestRecord>(records: readonly T[], from: number, ms: number): T[] =>
  records.filter(r => r.start >= from && r.start <= from + ms).sort((a, b) => a.start - b.start);

/** The median of the finite numbers (mean of the two middle ones for an even count); null when there are none */
export const median = (values: readonly (number | null | undefined)[]): number | null => {
  const xs = values.filter((v): v is number => typeof v === "number" && Number.isFinite(v)).sort((a, b) => a - b);
  if (xs.length === 0) return null;
  const mid = Math.floor(xs.length / 2);
  return xs.length % 2 ? xs[mid] : (xs[mid - 1] + xs[mid]) / 2;
};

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
