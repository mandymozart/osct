/**
 * Performance baseline of the reader (#305 stage 1, #300 loading window, #40 frame rate): drives a headless Edge (or a
 * phone's Chrome over `--cdp`) through the DevTools protocol with plain Node 22 – no packages, no Lighthouse – and
 * measures a cold start of the reader under Lighthouse's mobile settings. Method and numbers: docs/performance.md.
 *
 *   npm run perf:baseline -- [--url <reader url>] [--runs 3] [--scenes 20] [--out <dir>] [--port 9333–9399]
 *                            [--cdp 127.0.0.1:9444 --device real] [--no-throttle] [--first n] [--rescore [--config <game.config.json>]]
 *
 * Raw JSON per run and `summary.json` go to `--out` (default: %TEMP%\osct-shots\305-baseline); the table on stdout.
 * `--rescore` recomputes kinds and totals from the stored runs into `<out>/rescored/`, leaving the runs as recorded;
 * `--config` gives runs recorded without `contentScenes` the scenes with content (the same content version).
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { blockingTime, classify, CPU_PROBE, cpuSlowdown, contentKey, contentScenes, contentSteps, firstWindowContent, formatBytes, KINDS, median, startedWithin, stepRanges, stepsFoundLoaded, totalsUntil, transferOf, weakThrottle, xrJsStart, type Kind, type RequestRecord, type StepRecord, type Totals } from "./kinds.ts";

// ---------------------------------------------------------------- settings

const arg = (name: string, fallback?: string): string | undefined => {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 && process.argv[at + 1] && !process.argv[at + 1].startsWith("--") ? process.argv[at + 1] : fallback;
};
const flag = (name: string): boolean => process.argv.includes(`--${name}`);

const URL_DEFAULT = "https://osct.porschuetz.de/osct/scene";
const settings = {
  url: arg("url", URL_DEFAULT)!,
  runs: Number(arg("runs", "3")),
  scenes: Number(arg("scenes", "20")),
  out: arg("out", join(tmpdir(), "osct-shots", "305-baseline"))!,
  /** Headless Edge's DevTools port: the first free one of 9333–9399 (agents/ORCHESTRATION.md), or this one */
  port: arg("port") === undefined ? null : Number(arg("port")),
  /** An already running browser's DevTools (the phone: `adb forward tcp:9444 localabstract:chrome_devtools_remote`) */
  cdp: arg("cdp"),
  /** `real`: no device emulation and no CPU throttle (a phone measures itself) */
  device: arg("device", "emulated") as "emulated" | "real",
  throttle: !flag("no-throttle"),
  edge: process.env.OSCT_PERF_BROWSER ?? "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
};
const PORTS = { first: 9333, last: 9399 };
if (settings.port !== null && !(Number.isInteger(settings.port) && settings.port >= PORTS.first && settings.port <= PORTS.last))
  throw new Error(`--port must be in ${PORTS.first}–${PORTS.last} (OSCT's headless browsers; other projects use other ranges)`);

const isFree = (port: number): Promise<boolean> =>
  new Promise(resolve => {
    const server = createServer();
    server.once("error", () => resolve(false));
    server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
  });

/** The port given with `--port` when it is free, else the first free port of 9333–9399 */
const freePort = async (): Promise<number> => {
  if (settings.port !== null) {
    if (await isFree(settings.port)) return settings.port;
    throw new Error(`Port ${settings.port} is in use`);
  }
  for (let port = PORTS.first; port <= PORTS.last; port++) if (await isFree(port)) return port;
  throw new Error(`No free port in ${PORTS.first}–${PORTS.last}`);
};

/** The running browser's teardown, for Ctrl+C / SIGTERM: Edge is closed and its profile removed whatever happens */
let teardown: (() => Promise<void>) | null = null;
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => {
    console.error(`\n${signal}: closing the browser`);
    void (teardown ?? (async () => {}))().finally(() => process.exit(130));
  });

/** Lighthouse's mobile emulation (moto g power): 412×823 at DPR 1.75, touch, 4× CPU */
const DEVICE = { width: 412, height: 823, deviceScaleFactor: 1.75, mobile: true };
const USER_AGENT = "Mozilla/5.0 (Linux; Android 11; moto g power (2022)) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36";
const CPU_SLOWDOWN = 4;
/** Slow 4G as the task names it (Lighthouse's `mobileSlow4G`): 150 ms RTT, 1.6 Mbit/s down, 750 kbit/s up – applied, not simulated */
const NETWORK = { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 };

/** How long to wait for each boundary before giving up (throttled cold start) */
const APP_READY_TIMEOUT = 90_000;
const SCAN_READY_TIMEOUT = 120_000;
const WINDOW_MS = 10_000;
/**
 * The loading window starts a little before the scan-ready mark: `ArScene.startTracking()` calls `prepareWindow()`
 * (the neighbours' targets) just before the status turns "running" – measured 110–130 ms ahead on staging. So the
 * window counts from WINDOW_LEAD_MS before the mark, and "→ scan ready" ends there.
 */
const WINDOW_LEAD_MS = 300;
/** Per scene while stepping: until the network is quiet for QUIET_MS, at most SCENE_MAX_MS */
const SCENE_MAX_MS = 8_000;
const QUIET_MS = 800;

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

// ---------------------------------------------------------------- a small CDP client (flattened sessions)

type Handler = (method: string, params: any, sessionId?: string) => void;

class Cdp {
  private id = 0;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; method: string }>();
  private handlers: Handler[] = [];
  private ws: WebSocket;
  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.onmessage = event => {
      const msg = JSON.parse(String(event.data));
      if (msg.id !== undefined) {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(`${p.method}: ${msg.error.message}`));
        else p.resolve(msg.result);
      } else for (const h of this.handlers) h(msg.method, msg.params, msg.sessionId);
    };
  }

  static async connect(url: string): Promise<Cdp> {
    const ws = new WebSocket(url);
    await new Promise<void>((resolve, reject) => {
      ws.onopen = () => resolve();
      ws.onerror = () => reject(new Error(`CDP: cannot connect to ${url}`));
    });
    return new Cdp(ws);
  }

  send<T = any>(method: string, params: object = {}, sessionId?: string): Promise<T> {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject, method }));
  }

  on(handler: Handler): void {
    this.handlers.push(handler);
  }

  close(): void {
    this.ws.close();
  }
}

const browserWs = async (hostPort: string, tries = 100): Promise<string> => {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(`http://${hostPort}/json/version`);
      if (r.ok) return ((await r.json()) as { webSocketDebuggerUrl: string }).webSocketDebuggerUrl;
    } catch {
      // not up yet
    }
    await sleep(100);
  }
  throw new Error(`No DevTools at ${hostPort}`);
};

const launchEdge = (port: number, profile: string): ChildProcess =>
  spawn(
    settings.edge,
    [
      "--headless=new",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
      "--disable-sync",
      "--mute-audio",
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      "--ignore-gpu-blocklist",
      "--enable-unsafe-swiftshader",
      `--window-size=${DEVICE.width},${DEVICE.height}`,
      "about:blank",
    ],
    { stdio: "ignore" },
  );

// ---------------------------------------------------------------- what runs in the page

/**
 * Injected before the reader's own scripts: LCP and long tasks (buffered observers), live WebGL object counts (create
 * minus delete, every context of the page – three.js and the 8th Wall engine alike) and the reader's boundaries read
 * from its store (`window.READER`, main.ts) every 50 ms: app ready = `state.loading === "loaded"` (main.ts
 * `finishLoading()`), scan ready = the first `state.arStatus === "running"` (the 8th Wall tracker runs on the scene).
 */
const INSTRUMENT = `(() => {
  if (window.top !== window) return;
  const P = (window.__perf = { lcp: null, lcps: [], longtasks: [], marks: {}, gl: { textures: 0, buffers: 0, vertexArrays: 0, framebuffers: 0, programs: 0 }, ar: null, scene: null });
  try {
    new PerformanceObserver(list => {
      for (const e of list.getEntries()) {
        const el = e.element;
        P.lcp = { t: e.startTime, size: e.size, url: e.url || null,
          element: el ? el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\\s+/)[0] : '') : null };
        P.lcps.push(P.lcp);
      }
    }).observe({ type: 'largest-contentful-paint', buffered: true });
  } catch (e) {}
  try {
    new PerformanceObserver(list => { for (const e of list.getEntries()) P.longtasks.push({ start: e.startTime, duration: e.duration }); })
      .observe({ type: 'longtask', buffered: true });
  } catch (e) {}
  const count = (proto, name, key, delta) => {
    const f = proto && proto[name];
    if (!f) return;
    proto[name] = function (...a) { const r = f.apply(this, a); if (delta > 0 ? r : a[0]) P.gl[key] += delta; return r; };
  };
  for (const C of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) {
    if (!C) continue;
    const p = C.prototype;
    count(p, 'createTexture', 'textures', 1); count(p, 'deleteTexture', 'textures', -1);
    count(p, 'createBuffer', 'buffers', 1); count(p, 'deleteBuffer', 'buffers', -1);
    count(p, 'createFramebuffer', 'framebuffers', 1); count(p, 'deleteFramebuffer', 'framebuffers', -1);
    count(p, 'createProgram', 'programs', 1); count(p, 'deleteProgram', 'programs', -1);
    count(p, 'createVertexArray', 'vertexArrays', 1); count(p, 'deleteVertexArray', 'vertexArrays', -1);
  }
  setInterval(() => {
    const R = window.READER;
    if (!R || !R.state) return;
    const s = R.state, now = performance.now();
    if (P.marks.appReady === undefined && s.loading === 'loaded') P.marks.appReady = now;
    if (s.arStatus && P.marks['ar:' + s.arStatus] === undefined) P.marks['ar:' + s.arStatus] = now;
    if (s.currentRoute && P.marks['route:' + (s.currentRoute.page || s.currentRoute.slug || '?')] === undefined)
      P.marks['route:' + (s.currentRoute.page || s.currentRoute.slug || '?')] = now;
    P.ar = s.arStatus; P.scene = s.currentScene; P.mode = s.mode;
  }, 50);
})();`;

/**
 * Headless only: Chromium's fake camera has no facing mode, so the engine's `facingMode: { exact: "environment" }`
 * fails with OverconstrainedError ("Camera unavailable"). This turns an exact facing mode into a preference – the
 * fake device then serves as the back camera. Nothing else in the request changes. Not used on a phone (`--cdp` or
 * `--device real`).
 */
const FAKE_BACK_CAMERA = `(() => {
  const md = navigator.mediaDevices;
  if (!md || !md.getUserMedia) return;
  const original = md.getUserMedia.bind(md);
  md.__osctOriginalGetUserMedia = original; // the environment probe asks the camera as the page would without the shim
  const relax = c => {
    if (!c || typeof c !== "object" || typeof c.video !== "object" || !c.video) return c;
    const v = { ...c.video };
    if (v.facingMode && typeof v.facingMode === "object" && "exact" in v.facingMode) v.facingMode = { ideal: v.facingMode.exact };
    return { ...c, video: v };
  };
  md.getUserMedia = constraints => original(relax(constraints));
})();`;

type Lcp = { t: number; size: number; url: string | null; element: string | null };

interface PagePerf {
  lcp: Lcp | null;
  /** Every LCP entry in order – the metric is the last one at or before scan ready */
  lcps: Lcp[];
  longtasks: { start: number; duration: number }[];
  marks: Record<string, number>;
  gl: Record<string, number>;
  ar: string | null;
  scene: string | null;
  mode?: string;
}

// ---------------------------------------------------------------- one run

interface Snapshot {
  at: number;
  heapUsed: number;
  heapTotal: number;
  gl: Record<string, number>;
  scene: string | null;
}

interface RunResult {
  run: number;
  url: string;
  startedAt: string;
  version: string | null;
  fcp: number | null;
  lcp: Lcp | null;
  /** Every LCP entry (runs recorded before this field: only `lcp`, the last one) */
  lcps?: Lcp[];
  appReady: number | null;
  scanReady: number | null;
  arMarks: Record<string, number>;
  tbtToAppReady: number | null;
  tbtToScanReady: number | null;
  longTaskTotalToScanReady: number | null;
  atAppReady: Totals;
  atScanReady: Totals | null;
  all: Totals;
  windowRequests: { start: number; kind: string; url: string; transfer: number; decoded: number; cached: boolean }[];
  windowTotals: Totals | null;
  /** Downloads started after the loading window: the scene steps */
  afterWindow?: Totals | null;
  snapshots: { scanReady: Snapshot | null; afterSteps: Snapshot | null };
  steps: StepRecord[];
  /** #300: the first request of the tracking engine (`xr.js`), ms from navigation start */
  xrJsStart?: number | null;
  /** #300: the window's first content request before the first scene step, ms after scan ready; null when none */
  firstWindowContent?: number | null;
  /** #300: steps with content (their scene shows a model, image, video or sound) whose own such downloads (started ≤ 300 ms after the step's start) moved no bytes */
  stepsFoundLoaded?: number | null;
  /** #300: steps whose scene has content of its own (`contentScenes`); null when the scenes with content are unknown */
  stepsWithContent?: number | null;
  /** #300: the scenes with content of their own (`game.config.json`); absent in older runs (`--rescore --config <file>`) */
  contentScenes?: string[];
  notes: string[];
  console: string[];
  environment: Record<string, unknown>;
  /**
   * The CPU probe (`CPU_PROBE`, ms) before the throttle and at the end of the run, and their ratio: the slowdown the page ran
   * with (×4 set). Absent in runs recorded before 6.33.1
   */
  cpu?: { referenceMs: number | null; endMs: number | null; slowdown: number | null };
  /** Content keys of the experience's target images (`game.config.json`) – what `target` means; absent in older runs */
  targetKeys?: string[];
  requests: (RequestRecord & { kind: Kind; source: string })[];
}

/** The LCP metric: the last entry at or before scan ready (all entries when scan ready was not reached) */
const lcpOf = (r: Pick<RunResult, "lcp" | "lcps" | "scanReady">): Lcp | null => {
  if (!r.lcps) return r.lcp; // older runs kept the last entry only – before scan ready in every stored run
  const until = r.scanReady ?? Infinity;
  return r.lcps.filter(e => e.t <= until).pop() ?? null;
};

/**
 * Kinds and totals from a run's requests (live, and again with `--rescore`): every request classified anew against the
 * target keys, the boundaries' totals, the loading window. The target keys of runs recorded without them are taken
 * from the requests that were classified `target` then.
 */
const score = (r: RunResult): RunResult => {
  const targets = new Set(r.targetKeys ?? r.requests.filter(q => q.kind === "target").map(q => contentKey(q.url)));
  const requests = r.requests.map(q => ({ ...q, kind: classify(q, targets) }));
  const s = r.scanReady;
  const windowFrom = s === null ? 0 : s - WINDOW_LEAD_MS;
  const windowRequests = s === null ? [] : startedWithin(requests, windowFrom, WINDOW_MS + WINDOW_LEAD_MS);
  const ranges = stepRanges(requests.length, r.steps);
  return {
    ...r,
    requests,
    lcp: lcpOf(r),
    atAppReady: totalsUntil(requests, r.appReady ?? Infinity, targets),
    atScanReady: s === null ? null : totalsUntil(requests, windowFrom - 0.001, targets),
    all: totalsUntil(requests, Infinity, targets),
    windowRequests: windowRequests.map(w => ({ start: Math.round(w.start - s!), kind: w.kind, url: w.url, transfer: transferOf(w), decoded: w.decoded, cached: w.cached })),
    windowTotals: s === null ? null : totalsUntil(requests, s + WINDOW_MS, targets, windowFrom),
    afterWindow: s === null ? null : totalsUntil(requests, Infinity, targets, s + WINDOW_MS + 0.001),
    xrJsStart: xrJsStart(requests),
    firstWindowContent: firstWindowContent(requests, s, ranges[0]?.[0]),
    ...(r.contentScenes && ranges.length
      ? contentSteps(requests, r.steps, ranges, new Set(r.contentScenes))
      : { stepsWithContent: null, stepsFoundLoaded: ranges.length ? stepsFoundLoaded(requests, ranges, r.steps.map(step => step.start)) : null }),
  };
};

interface Pending extends RequestRecord {
  source: string;
  key: string;
  received: number;
}

const run = async (n: number): Promise<RunResult> => {
  const notes: string[] = [];
  const profile = join(tmpdir(), "osct-perf-305", `profile-${n}`);
  let edge: ChildProcess | null = null;
  let cdpRef: Cdp | null = null;
  let closed = false;
  /** Closes what this run opened – the tab, the headless Edge, its profile – once, on success, error or a signal */
  const close = async () => {
    if (closed) return;
    closed = true;
    if (cdpRef) {
      const cdp = cdpRef;
      if (targetIdOf) await cdp.send("Target.closeTarget", { targetId: targetIdOf }).catch(() => {});
      if (edge) await Promise.race([cdp.send("Browser.close").catch(() => {}), sleep(2000)]);
      cdp.close();
    }
    if (edge) {
      await sleep(800);
      edge.kill();
      await sleep(500);
      try {
        rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
      } catch {
        notes.push(`profile not removed: ${profile}`);
      }
    }
  };
  let targetIdOf: string | null = null;
  teardown = close;
  try {
    let wsUrl: string;
    if (settings.cdp) wsUrl = await browserWs(settings.cdp);
    else {
      const port = await freePort();
      rmSync(profile, { recursive: true, force: true });
      mkdirSync(profile, { recursive: true });
      edge = launchEdge(port, profile);
      wsUrl = await browserWs(`127.0.0.1:${port}`);
    }
    const cdp = await Cdp.connect(wsUrl);
    cdpRef = cdp;
    const { targetId } = await cdp.send<{ targetId: string }>("Target.createTarget", { url: "about:blank" });
    targetIdOf = targetId;
    const { sessionId: page } = await cdp.send<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true });

    // ---- network records from the page, its workers and the service worker
    const records = new Map<string, Pending>();
    const sessions = new Map<string, string>([[page, "page"]]);
    let docTs: number | null = null;
    let docWall: number | null = null;
    let lastNetworkAt = Date.now();
    let inFlight = 0;
    let configRequest: { id: string; session: string } | null = null;
    const consoleLines: string[] = [];

    const enableNetwork = async (sessionId: string) => {
      await cdp.send("Network.enable", {}, sessionId);
      if (settings.throttle) await cdp.send("Network.emulateNetworkConditions", NETWORK, sessionId).catch(() => notes.push(`no network throttling on ${sessions.get(sessionId)}`));
    };

    cdp.on((method, p, sessionId) => {
      if (method === "Target.attachedToTarget") {
        const kind = p.targetInfo.type === "service_worker" ? "sw" : p.targetInfo.type;
        sessions.set(p.sessionId, kind);
        void enableNetwork(p.sessionId)
          .catch(() => {})
          .finally(() => cdp.send("Runtime.runIfWaitingForDebugger", {}, p.sessionId).catch(() => {}));
        return;
      }
      if (method === "Target.targetCreated" && p.targetInfo.type === "service_worker") {
        void cdp.send("Target.attachToTarget", { targetId: p.targetInfo.targetId, flatten: true }).catch(() => {});
        return;
      }
      if (sessionId === page && (method === "Runtime.consoleAPICalled" || method === "Runtime.exceptionThrown")) {
        const text = method === "Runtime.exceptionThrown"
          ? `exception: ${p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text}`
          : `${p.type}: ${(p.args ?? []).map((a: { value?: unknown; description?: string }) => a.value ?? a.description ?? "").join(" ")}`;
        if (method === "Runtime.exceptionThrown" || p.type === "error" || p.type === "warning" || /\[(ArScene|ImageTracker|xr8|Tracker|LazyArScene)/.test(text)) consoleLines.push(text.slice(0, 400));
        return;
      }
      if (!sessionId || !method.startsWith("Network.")) return;
      const source = sessions.get(sessionId) ?? "other";
      const key = `${sessionId}:${p.requestId}`;
      lastNetworkAt = Date.now();
      switch (method) {
        case "Network.requestWillBeSent": {
          if (source === "page" && p.type === "Document" && docTs === null) {
            docTs = p.timestamp;
            docWall = p.wallTime;
          }
          if (p.redirectResponse && records.has(key)) {
            // a redirect: keep the hop as its own record
            const prev = records.get(key)!;
            records.set(`${key}:r${p.timestamp}`, { ...prev, end: p.timestamp, status: p.redirectResponse.status });
          } else inFlight++;
          if (/\/game\.config\.json(\?|$)/.test(p.request.url) && source === "page") configRequest = { id: p.requestId, session: sessionId };
          records.set(key, {
            key, source, url: p.request.url, resourceType: p.type ?? "Other", mimeType: "", start: p.timestamp, end: null,
            transfer: 0, decoded: 0, received: 0, status: 0, cached: false, failed: false,
          });
          break;
        }
        case "Network.requestServedFromCache": {
          const r = records.get(key);
          if (r) r.cached = true;
          break;
        }
        case "Network.responseReceived": {
          const r = records.get(key);
          if (!r) break;
          r.mimeType = p.response.mimeType ?? "";
          r.status = p.response.status;
          if (p.response.fromDiskCache || p.response.fromServiceWorker || p.response.fromPrefetchCache) r.cached = true;
          r.resourceType = p.type ?? r.resourceType;
          break;
        }
        case "Network.dataReceived": {
          const r = records.get(key);
          if (r) {
            r.decoded += p.dataLength;
            r.received += p.encodedDataLength;
          }
          break;
        }
        case "Network.loadingFinished": {
          const r = records.get(key);
          if (!r) break;
          r.end = p.timestamp;
          r.transfer = r.url.startsWith("data:") ? 0 : p.encodedDataLength; // inlined (e.g. the engine's WASM in xr-tracking.js)
          inFlight = Math.max(0, inFlight - 1);
          break;
        }
        case "Network.loadingFailed": {
          const r = records.get(key);
          if (!r) break;
          r.end = p.timestamp;
          r.failed = true;
          inFlight = Math.max(0, inFlight - 1);
          break;
        }
      }
    });

    await cdp.send("Target.setDiscoverTargets", { discover: true });
    for (const domain of ["Page", "Runtime", "Performance"]) await cdp.send(`${domain}.enable`, {}, page);
    await enableNetwork(page);
    await cdp.send("Network.clearBrowserCache", {}, page);
    await cdp.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, page);
    // The CPU probe before any throttle: the reference the end of the run is compared with
    const probe = () => cdp.send<{ result: { value: number } }>("Runtime.evaluate", { expression: CPU_PROBE, returnByValue: true }, page)
      .then(r => (typeof r.result.value === "number" && r.result.value > 0 ? r.result.value : null)).catch(() => null);
    const cpuReference = await probe();
    if (settings.device === "emulated") {
      await cdp.send("Emulation.setDeviceMetricsOverride", DEVICE, page);
      await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 }, page);
      await cdp.send("Emulation.setUserAgentOverride", { userAgent: USER_AGENT, platform: "Android" }, page);
      if (settings.throttle) await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_SLOWDOWN }, page);
    }
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: INSTRUMENT }, page);
    const cameraShim = !settings.cdp && settings.device !== "real";
    if (cameraShim) await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: FAKE_BACK_CAMERA }, page);

    const evaluate = async <T>(expression: string): Promise<T> => {
      const r = await cdp.send<{ result: { value: T }; exceptionDetails?: unknown }>("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, page);
      return r.result.value;
    };
    const perf = () => evaluate<PagePerf | null>("window.__perf ? JSON.parse(JSON.stringify(window.__perf)) : null");
    const waitFor = async (test: (p: PagePerf) => boolean, timeout: number): Promise<PagePerf | null> => {
      const until = Date.now() + timeout;
      while (Date.now() < until) {
        const p = await perf().catch(() => null);
        if (p && test(p)) return p;
        await sleep(250);
      }
      return null;
    };
    const shot = async (name: string) => {
      try {
        const { data } = await cdp.send<{ data: string }>("Page.captureScreenshot", { format: "png" }, page);
        writeFileSync(join(settings.out, `run-${n}-${name}.png`), Buffer.from(data, "base64"));
      } catch {
        notes.push(`no screenshot ${name}`);
      }
    };
    const snapshot = async (): Promise<Snapshot> => {
      await cdp.send("HeapProfiler.collectGarbage", {}, page).catch(() => {});
      await sleep(500);
      const heap = await cdp.send<{ usedSize: number; totalSize: number }>("Runtime.getHeapUsage", {}, page);
      const p = await perf();
      return { at: Date.now(), heapUsed: heap.usedSize, heapTotal: heap.totalSize, gl: p?.gl ?? {}, scene: p?.scene ?? null };
    };

    const startedAt = new Date().toISOString();
    await cdp.send("Page.navigate", { url: settings.url }, page);

    // ---- app ready
    const ready = await waitFor(p => p.marks.appReady !== undefined, APP_READY_TIMEOUT);
    if (!ready) notes.push(`app ready not reached in ${APP_READY_TIMEOUT / 1000} s`);
    await shot("app-ready");

    // ---- scan ready (a link to /scene opens scan mode directly; the camera is the fake device)
    let scan = await waitFor(p => p.marks["ar:running"] !== undefined || p.marks["ar:error"] !== undefined, SCAN_READY_TIMEOUT / 2);
    if (!scan) {
      // The reader may wait for a gesture (sound / camera explanation): one tap in the middle, as a reader would
      notes.push("scan ready not reached without input – tapped the screen centre once");
      for (const type of ["touchStart", "touchEnd"])
        await cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: DEVICE.width / 2, y: DEVICE.height / 2 }] }, page);
      scan = await waitFor(p => p.marks["ar:running"] !== undefined || p.marks["ar:error"] !== undefined, SCAN_READY_TIMEOUT / 2);
    }
    if (scan?.marks["ar:error"] !== undefined && scan.marks["ar:running"] === undefined) notes.push("the AR scene reported an error before running");
    if (!scan) notes.push(`scan ready not reached in ${SCAN_READY_TIMEOUT / 1000} s`);
    await shot("scan-ready");
    const scanSnap = scan?.marks["ar:running"] !== undefined ? await snapshot() : null;

    // ---- the loading window at work: 10 s after scan ready
    if (scan?.marks["ar:running"] !== undefined) await sleep(WINDOW_MS + 500);

    // ---- the experience (scene order, target images) from the reader's own game.config.json
    const targets = new Set<string>();
    let sceneIds: string[] = [];
    let withContent: string[] | undefined;
    if (configRequest) {
      try {
        const { id, session } = configRequest;
        const body = await cdp.send<{ body: string; base64Encoded: boolean }>("Network.getResponseBody", { requestId: id }, session);
        const config = JSON.parse(body.base64Encoded ? Buffer.from(body.body, "base64").toString() : body.body);
        sceneIds = (config.scenes ?? []).map((s: { id: string }) => s.id);
        withContent = contentScenes(config);
        for (const e of config.entries ?? []) {
          if (e.target?.imageSrc) targets.add(contentKey(e.target.imageSrc));
          if (e.target?.recognition?.imageSrc) targets.add(contentKey(e.target.recognition.imageSrc));
        }
      } catch (error) {
        notes.push(`game.config.json not read: ${(error as Error).message}`);
      }
    } else notes.push("game.config.json not seen – no target kind, no scene steps");

    // ---- step through scenes: the next N in experience order from the current one
    const steps: RunResult["steps"] = [];
    let afterSnap: Snapshot | null = null;
    if (scanSnap && sceneIds.length) {
      const current = (await perf())?.scene ?? sceneIds[0];
      const from = Math.max(0, sceneIds.indexOf(current));
      const order = Array.from({ length: Math.min(settings.scenes, sceneIds.length - 1) }, (_, i) => sceneIds[(from + 1 + i) % sceneIds.length]);
      for (const id of order) {
        const before = records.size;
        const t0 = Date.now();
        // the page clock when the switch is called (requests are on the same clock after toPage())
        const start = await evaluate<number>(`(() => { const t = performance.now(); window.READER.scenes.switchScene(${JSON.stringify(id)}); return t; })()`);
        lastNetworkAt = Date.now();
        while (Date.now() - t0 < SCENE_MAX_MS) {
          await sleep(200);
          if (inFlight === 0 && Date.now() - lastNetworkAt > QUIET_MS) break;
        }
        const added = [...records.values()].slice(before);
        steps.push({ scene: id, ms: Date.now() - t0, requests: added.length, transfer: added.reduce((s, r) => s + transferOf(r), 0), start, first: before });
      }
      await sleep(3000);
      afterSnap = await snapshot();
      await shot("after-steps");
    } else if (!scanSnap) notes.push("no scene steps: scan ready was not reached");

    // The same probe in the page, still throttled: a run whose page ran faster than the rate set is flagged
    const cpuEnd = await probe();
    const slowdown = cpuSlowdown(cpuReference, cpuEnd);
    const rate = settings.device === "emulated" && settings.throttle ? CPU_SLOWDOWN : 1;
    if (weakThrottle(slowdown, rate)) notes.push(`CPU throttle ×${slowdown!.toFixed(1)} measured, ×${rate} set – CPU-bound figures (TBT, app ready) not comparable`);
    const final = await perf();
    const version = await evaluate<string | null>("window.READER ? window.READER.version.version : null").catch(() => null);
    const fcp = await evaluate<number | null>("(performance.getEntriesByName('first-contentful-paint')[0] || {}).startTime ?? null").catch(() => null);
    const timeOrigin = await evaluate<number>("performance.timeOrigin");
    // What the browser offers the engine: WebGL and its renderer, and a back camera (the fake device headless)
    const environment = await evaluate<Record<string, unknown>>(`(async () => {
      const out = { cameraShim: ${cameraShim} };
      const md = navigator.mediaDevices;
      const ask = md.__osctOriginalGetUserMedia || md.getUserMedia.bind(md); // without the shim
      try {
        const gl = document.createElement('canvas').getContext('webgl2');
        const info = gl && gl.getExtension('WEBGL_debug_renderer_info');
        out.webgl2 = !!gl; out.renderer = gl ? (info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) : null;
      } catch (e) { out.webgl2 = 'error: ' + e.message; }
      for (const [name, video] of [['camera', true], ['backCamera', { facingMode: 'environment' }], ['backCameraExact', { facingMode: { exact: 'environment' } }]]) {
        try { const s = await ask({ video }); const t = s.getVideoTracks()[0]; out[name] = t.label + ' ' + JSON.stringify(t.getSettings()); s.getTracks().forEach(x => x.stop()); }
        catch (e) { out[name] = 'error: ' + e.name + ' ' + e.message; }
      }
      return out;
    })()`).catch(error => ({ error: String(error) }));

    // ---- close the browser before the (CPU-free) arithmetic
    await close();

    // ---- CDP monotonic seconds → ms on the page's clock (performance.now)
    const offset = docWall !== null ? docWall * 1000 - timeOrigin : 0;
    const toPage = (ts: number) => (docTs === null ? ts * 1000 : (ts - docTs) * 1000 + offset);
    const requests = [...records.values()].map(r => ({
      url: r.url, resourceType: r.resourceType, mimeType: r.mimeType, start: toPage(r.start), end: r.end === null ? null : toPage(r.end),
      transfer: r.transfer, decoded: r.decoded, received: r.received, status: r.status, cached: r.cached, failed: r.failed, source: r.source,
      kind: classify(r, targets),
    }));

    const marks = final?.marks ?? {};
    const appReady = marks.appReady ?? null;
    const scanReady = marks["ar:running"] ?? null;
    const tasks = final?.longtasks ?? [];
    const arMarks = Object.fromEntries(Object.entries(marks).filter(([k]) => k.startsWith("ar:") || k.startsWith("route:")));

    return score({
      run: n, url: settings.url, startedAt, version, fcp, lcp: final?.lcp ?? null, lcps: final?.lcps ?? [], appReady, scanReady, arMarks,
      tbtToAppReady: fcp !== null && appReady !== null ? blockingTime(tasks, fcp, appReady) : null,
      tbtToScanReady: fcp !== null && scanReady !== null ? blockingTime(tasks, fcp, scanReady) : null,
      longTaskTotalToScanReady: scanReady !== null ? tasks.filter(t => t.start <= scanReady).reduce((s, t) => s + t.duration, 0) : null,
      // filled in by score()
      atAppReady: totalsUntil([], 0), atScanReady: null, all: totalsUntil([], 0), windowRequests: [], windowTotals: null,
      snapshots: { scanReady: scanSnap, afterSteps: afterSnap },
      steps, notes, console: consoleLines.slice(0, 60), environment, cpu: { referenceMs: cpuReference, endMs: cpuEnd, slowdown }, targetKeys: [...targets], contentScenes: withContent, requests,
    });
  } finally {
    await close();
    teardown = null;
  }
};

// ---------------------------------------------------------------- report

const ms = (v: number | null) => (v === null ? "–" : `${(v / 1000).toFixed(2)} s`);
const md = (cells: string[]) => `| ${cells.join(" | ")} |`;

const summarize = (results: RunResult[]) => {
  const m = (pick: (r: RunResult) => number | null | undefined) => median(results.map(pick));
  const kinds = [...KINDS, "all", "local"] as const;
  const kindTable = (pick: (r: RunResult) => Totals | null) =>
    Object.fromEntries(kinds.map(k => [k, {
      requests: m(r => pick(r)?.[k].requests), transfer: m(r => pick(r)?.[k].transfer), decoded: m(r => pick(r)?.[k].decoded),
    }]));
  return {
    runs: results.length,
    version: results.find(r => r.version)?.version ?? null,
    fcp: m(r => r.fcp), lcp: m(r => r.lcp?.t), appReady: m(r => r.appReady), scanReady: m(r => r.scanReady),
    tbtToAppReady: m(r => r.tbtToAppReady), tbtToScanReady: m(r => r.tbtToScanReady), longTaskTotalToScanReady: m(r => r.longTaskTotalToScanReady),
    heapAtScanReady: m(r => r.snapshots.scanReady?.heapUsed), heapAfterSteps: m(r => r.snapshots.afterSteps?.heapUsed),
    texturesAtScanReady: m(r => r.snapshots.scanReady?.gl.textures), texturesAfterSteps: m(r => r.snapshots.afterSteps?.gl.textures),
    buffersAtScanReady: m(r => r.snapshots.scanReady?.gl.buffers), buffersAfterSteps: m(r => r.snapshots.afterSteps?.gl.buffers),
    vaosAtScanReady: m(r => r.snapshots.scanReady?.gl.vertexArrays), vaosAfterSteps: m(r => r.snapshots.afterSteps?.gl.vertexArrays),
    stepsTransfer: m(r => r.afterWindow?.all.transfer), stepsRequests: m(r => r.afterWindow?.all.requests),
    xrJsStart: m(r => r.xrJsStart), firstWindowContent: m(r => r.firstWindowContent), stepsFoundLoaded: m(r => r.stepsFoundLoaded), stepsWithContent: m(r => r.stepsWithContent),
    perRun: results.map(r => ({ run: r.run, cpuSlowdown: r.cpu?.slowdown ?? null, xrJsStart: r.xrJsStart ?? null, firstWindowContent: r.firstWindowContent ?? null, stepsFoundLoaded: r.stepsFoundLoaded ?? null, stepsWithContent: r.stepsWithContent ?? null, steps: r.steps.length })),
    atAppReady: kindTable(r => r.atAppReady), atScanReady: kindTable(r => r.atScanReady), window: kindTable(r => r.windowTotals), all: kindTable(r => r.all),
    lcpElement: results.map(r => r.lcp?.element ?? r.lcp?.url ?? null),
    cameraShim: results.map(r => r.environment?.cameraShim ?? null),
    notes: [...new Set(results.flatMap(r => r.notes))],
  };
};

const printTables = (s: ReturnType<typeof summarize>) => {
  const lines = [
    md(["Metric", "Median"]), md(["---", "---"]),
    md(["FCP", ms(s.fcp)]), md(["LCP", ms(s.lcp)]), md(["App ready", ms(s.appReady)]), md(["Scan ready", ms(s.scanReady)]),
    md(["TBT-like, FCP → app ready", ms(s.tbtToAppReady)]), md(["TBT-like, FCP → scan ready", ms(s.tbtToScanReady)]),
    md(["Long tasks total → scan ready", ms(s.longTaskTotalToScanReady)]),
    md(["CPU slowdown measured per run (×4 set)", s.perRun.map(p => (p.cpuSlowdown === null ? "–" : `×${p.cpuSlowdown.toFixed(1)}`)).join(" / ")]),
    md(["xr.js request start", ms(s.xrJsStart)]),
    md(["First window content request (after scan ready, before the first step)", s.firstWindowContent === null ? "none" : `+${ms(s.firstWindowContent)}`]),
    md(["Steps found loaded (of the steps with content)", s.perRun.map(p => `${p.stepsFoundLoaded ?? "–"} of ${p.stepsWithContent ?? `${p.steps} (all steps)`}`).join(" / ")]),
    md(["JS heap at scan ready / after steps", `${formatBytes(s.heapAtScanReady)} / ${formatBytes(s.heapAfterSteps)}`]),
    md(["WebGL textures at scan ready / after steps", `${s.texturesAtScanReady ?? "–"} / ${s.texturesAfterSteps ?? "–"}`]),
    md(["WebGL buffers at scan ready / after steps", `${s.buffersAtScanReady ?? "–"} / ${s.buffersAfterSteps ?? "–"}`]),
    md(["WebGL vertex arrays at scan ready / after steps", `${s.vaosAtScanReady ?? "–"} / ${s.vaosAfterSteps ?? "–"}`]),
    "",
    md(["Kind", "→ app ready (req · transfer · decoded)", "→ scan ready", "10 s after scan ready", "whole run"]),
    md(["---", "---", "---", "---", "---"]),
  ];
  for (const k of [...KINDS, "all", "local"] as const) {
    const cell = (t: Record<string, { requests: number | null; transfer: number | null; decoded: number | null }>) =>
      `${t[k].requests ?? "–"} · ${formatBytes(t[k].transfer)} · ${formatBytes(t[k].decoded)}`;
    lines.push(md([k, cell(s.atAppReady), cell(s.atScanReady), cell(s.window), cell(s.all)]));
  }
  console.log(lines.join("\n"));
};

const main = async () => {
  mkdirSync(settings.out, { recursive: true });
  const results: RunResult[] = [];
  // `--first n`: continue an interrupted series – runs before n are read back from `--out`
  const first = Number(arg("first", "1"));
  for (let i = 1; i < first; i++) results.push(JSON.parse(readFileSync(join(settings.out, `run-${i}.json`), "utf8")) as RunResult);
  // `--rescore`: no browser – every stored run classified and totalled again by score() (after a change here), written to
  // `<out>/rescored/`; the recorded runs stay as they are
  const rescore = flag("rescore");
  const outDir = rescore ? join(settings.out, "rescored") : settings.out;
  if (rescore) {
    mkdirSync(outDir, { recursive: true });
    results.length = 0;
    // `--config <game.config.json>`: the scenes with content for runs recorded without them (the same content version)
    const configFile = arg("config");
    const scenesWithContent = configFile ? contentScenes(JSON.parse(readFileSync(configFile, "utf8"))) : undefined;
    for (let i = 1; i <= settings.runs; i++) {
      const stored = JSON.parse(readFileSync(join(settings.out, `run-${i}.json`), "utf8")) as RunResult;
      const r = score({ ...stored, contentScenes: stored.contentScenes ?? scenesWithContent });
      writeFileSync(join(outDir, `run-${i}.json`), JSON.stringify(r, null, 2));
      results.push(r);
    }
  }
  for (let i = first; i <= settings.runs && !rescore; i++) {
    console.log(`run ${i}/${settings.runs}: ${settings.url}`);
    const result = await run(i);
    writeFileSync(join(settings.out, `run-${i}.json`), JSON.stringify(result, null, 2));
    console.log(`  FCP ${ms(result.fcp)} · LCP ${ms(result.lcp?.t ?? null)} · app ready ${ms(result.appReady)} · scan ready ${ms(result.scanReady)} · CPU ×${result.cpu?.slowdown?.toFixed(1) ?? "–"}${result.notes.length ? ` · ${result.notes.join("; ")}` : ""}`);
    results.push(result);
  }
  const summary = { settings: { ...settings, device: settings.device, emulation: DEVICE, cpu: CPU_SLOWDOWN, network: NETWORK }, ...summarize(results) };
  writeFileSync(join(outDir, "summary.json"), JSON.stringify(summary, null, 2));
  printTables(summary);
  console.log(`\nraw: ${outDir}`);
};

main().catch(error => {
  console.error(error);
  process.exit(1);
});
