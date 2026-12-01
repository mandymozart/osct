/**
 * `npm run perf:textures` (#302 step 7): the WebGL textures of the reader in a real WebGL context, headless Edge.
 *
 *   npm run perf:textures -- --check                 # plan 3a's proofs on the committed fixtures; exits 1 on a failure
 *   npm run perf:textures -- --files <dir>           # the bench: every <name>.<webp|jpg|png> beside a <name>.ktx2 in <dir>
 *   npm run perf:textures                            # the bench on the committed fixture pair
 *
 * Plain Node (22+, `--experimental-strip-types`) and the DevTools protocol, like `baseline.ts`. It starts the reader's
 * Vite dev server (http, a free port of 5174–5199) for `client/perf/textures.html`, a small static server for `--files`
 * (same range), and Edge on a free port of 9333–9399 with its own profile; it stops all three and removes the profile
 * when it ends, fails or is stopped (Ctrl+C). The bench runs under a 4× CPU slowdown (the page only).
 *
 * Bench output per file: transfer, the transcode format (fails on RGBA32 – the loader's fallback would hide a missing
 * format), the main-thread time until `renderer.initTexture()` returned (median of `--runs`, default 10), the GPU bytes
 * from the GL upload calls, original against KTX2; then the GPU ratio of the converted files alone and with the
 * GLB-embedded maps of the same scenes (`--embedded <count>x<px>`, step 0: 12 × 512 base-colour maps, unchanged).
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { createServer as createHttpServer, type Server } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";

const arg = (name: string, fallback?: string): string | undefined => {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 ? process.argv[at + 1] : fallback;
};
const flag = (name: string): boolean => process.argv.includes(`--${name}`);

const CLIENT = resolve(import.meta.dirname, "../../client");
const EDGE = process.env.OSCT_PERF_BROWSER ?? "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const BROWSER_PORTS = { first: 9333, last: 9399 };
const SERVER_PORTS = { first: 5174, last: 5199 };
const RUNS = Number(arg("runs", "10"));
const EMBEDDED = /^(\d+)x(\d+)$/.exec(arg("embedded", "12x512")!);
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

const isFree = (port: number): Promise<boolean> =>
  new Promise(resolve => {
    const server = createServer();
    server.once("error", () => resolve(false));
    server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
  });
const freePort = async ({ first, last }: { first: number; last: number }, taken: number[] = []): Promise<number> => {
  for (let port = first; port <= last; port++) if (!taken.includes(port) && (await isFree(port))) return port;
  throw new Error(`No free port in ${first}–${last}`);
};

// ---------------------------------------------------------------- the processes this run starts, stopped whatever happens

let vite: ChildProcess | null = null;
let edge: ChildProcess | null = null;
let files: Server | null = null;
const profile = join(tmpdir(), "osct-perf-302", `profile-${process.pid}`);

const killTree = (child: ChildProcess | null) => {
  if (!child?.pid || child.exitCode !== null) return;
  // Windows: npx / vite spawn children – end the whole tree
  if (process.platform === "win32") spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  else child.kill("SIGTERM");
};
let stopped = false;
const stop = async () => {
  if (stopped) return;
  stopped = true;
  killTree(edge);
  killTree(vite);
  files?.close();
  await sleep(800);
  try {
    rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  } catch {
    console.warn(`profile not removed: ${profile}`);
  }
};
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => void stop().finally(() => process.exit(130)));

// ---------------------------------------------------------------- a small CDP client

class Cdp {
  private id = 0;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  private ws: WebSocket;
  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.onmessage = event => {
      const msg = JSON.parse(String(event.data));
      const p = msg.id !== undefined ? this.pending.get(msg.id) : undefined;
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message));
      else p.resolve(msg.result);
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
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }
  close() {
    this.ws.close();
  }
}

const waitFor = async (url: string, ms: number): Promise<void> => {
  const end = Date.now() + ms;
  for (;;) {
    try {
      if ((await fetch(url)).ok) return;
    } catch { /* not up yet */ }
    if (Date.now() > end) throw new Error(`${url} did not answer`);
    await sleep(250);
  }
};

const TYPES: Record<string, string> = { ".ktx2": "image/ktx2", ".webp": "image/webp", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png" };

/** The bench's file pairs in `dir`: `<name>.<webp|jpg|png>` with `<name>.ktx2` (or `<name>.<level>.ktx2`, the largest) */
const pairsIn = (dir: string): Array<{ name: string; original: string; ktx2: string }> => {
  const names = readdirSync(dir);
  return names.filter(n => /\.(webp|jpe?g|png)$/i.test(n)).flatMap(original => {
    const base = original.replace(/\.\w+$/, "");
    const ktx2 = names.filter(n => n.startsWith(`${base}.`) && n.endsWith(".ktx2") && !/broken/.test(n))
      .sort((a, b) => statSync(join(dir, b)).size - statSync(join(dir, a)).size)[0];
    return ktx2 ? [{ name: base, original, ktx2 }] : [];
  });
};

const kb = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`;
const mib = (bytes: number) => `${(bytes / 1048576).toFixed(2)} MiB`;

const main = async () => {
  const check = flag("check");
  const dir = arg("files");
  const vitePort = await freePort(SERVER_PORTS);
  const filesPort = dir ? await freePort(SERVER_PORTS, [vitePort]) : 0;
  const browserPort = await freePort(BROWSER_PORTS);

  vite = spawn(process.platform === "win32" ? "npx.cmd" : "npx", ["vite", "--mode", "http", "--port", String(vitePort), "--strictPort", "--host", "127.0.0.1"], {
    cwd: CLIENT, stdio: "ignore", shell: process.platform === "win32",
  });
  const origin = `http://127.0.0.1:${vitePort}`;
  await waitFor(`${origin}/perf/textures.html`, 60_000);

  let list: Array<{ name: string; original: string; ktx2: string }>;
  if (dir) {
    const root = resolve(dir);
    files = createHttpServer((req, res) => {
      const name = decodeURIComponent((req.url ?? "/").split(/[?#]/)[0].slice(1));
      const file = join(root, name);
      if (name.includes("..") || !existsSync(file)) return void res.writeHead(404).end();
      res.writeHead(200, { "Content-Type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream", "Access-Control-Allow-Origin": "*", "Timing-Allow-Origin": "*", "Cache-Control": "no-store" });
      createReadStream(file).pipe(res);
    }).listen(filesPort, "127.0.0.1");
    list = pairsIn(root).map(p => ({ name: p.name, original: `http://127.0.0.1:${filesPort}/${p.original}`, ktx2: `http://127.0.0.1:${filesPort}/${p.ktx2}` }));
  } else {
    list = [{ name: "fixture picture (1024 × 512)", original: "/perf/fixtures/picture.png", ktx2: "/perf/fixtures/picture.1024.ktx2" }];
  }

  rmSync(profile, { recursive: true, force: true });
  mkdirSync(profile, { recursive: true });
  edge = spawn(EDGE, [
    "--headless=new", `--remote-debugging-port=${browserPort}`, `--user-data-dir=${profile}`, "--no-first-run",
    "--no-default-browser-check", "--disable-extensions", "--disable-sync", "--ignore-gpu-blocklist", "--window-size=400,300", "about:blank",
  ], { stdio: "ignore" });
  let ws = "";
  for (let i = 0; i < 100 && !ws; i++) {
    try {
      ws = ((await (await fetch(`http://127.0.0.1:${browserPort}/json/version`)).json()) as { webSocketDebuggerUrl: string }).webSocketDebuggerUrl;
    } catch {
      await sleep(100);
    }
  }
  const cdp = await Cdp.connect(ws);
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  await cdp.send("Runtime.enable", {}, sessionId);
  if (!check) await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 }, sessionId);
  const query = check ? "mode=check" : `mode=bench&runs=${RUNS}&files=${encodeURIComponent(JSON.stringify(list))}`;
  await cdp.send("Page.navigate", { url: `${origin}/perf/textures.html?${query}` }, sessionId);
  let result: any = null;
  const end = Date.now() + (check ? 60_000 : 600_000);
  while (!result && Date.now() < end) {
    await sleep(250);
    const { result: value } = await cdp.send("Runtime.evaluate", { expression: "JSON.stringify(window.__textures ?? null)", returnByValue: true }, sessionId);
    result = JSON.parse(value.value ?? "null");
  }
  await cdp.send("Browser.close").catch(() => {});
  cdp.close();
  if (!result) throw new Error("the page gave no result in time");

  console.log(`GPU: ${result.renderer}`);
  if (check) {
    console.log(`Transcode format: ${result.format}`);
    console.log(`needsUpdate before the fill, then filled: ${JSON.stringify(result.earlyFill)}`);
    console.log(`Filled: ${JSON.stringify(result.filled)} · swaps: ${JSON.stringify(result.swaps)} · fallback: ${JSON.stringify(result.morph)}`);
    console.log(`Compressed formats offered: ${(result.extensions ?? []).join(", ")}`);
  } else {
    console.log(`| File | Size | Transfer orig / KTX2 | Format | Upload ms (4× CPU, median of ${RUNS}) orig / KTX2 | Load + transcode ms | GPU bytes orig / KTX2 |`);
    console.log("|---|---|---|---|---|---|---|");
    let gpuOriginal = 0;
    let gpuKtx2 = 0;
    for (const row of result.rows ?? []) {
      gpuOriginal += row.original.gpuBytes;
      gpuKtx2 += row.ktx2.gpuBytes;
      console.log(`| ${row.name} | ${row.width}×${row.height} | ${kb(row.original.transfer)} / ${kb(row.ktx2.transfer)} | ${row.ktx2.format} | ${row.original.uploadMs.toFixed(1)} / ${row.ktx2.uploadMs.toFixed(1)} | ${row.ktx2.loadAndTranscodeMs.toFixed(0)} | ${mib(row.original.gpuBytes)} / ${mib(row.ktx2.gpuBytes)} |`);
    }
    const embedded = EMBEDDED ? Number(EMBEDDED[1]) * Number(EMBEDDED[2]) ** 2 * 4 * (4 / 3) : 0;
    console.log(`GPU bytes, converted files: ${mib(gpuKtx2)} of ${mib(gpuOriginal)} = ${((100 * gpuKtx2) / gpuOriginal).toFixed(1)} %`);
    if (embedded) console.log(`With the GLB-embedded maps (${EMBEDDED![1]} × ${EMBEDDED![2]}², RGBA8 + mips, unchanged): ${mib(gpuKtx2 + embedded)} of ${mib(gpuOriginal + embedded)} = ${((100 * (gpuKtx2 + embedded)) / (gpuOriginal + embedded)).toFixed(1)} %`);
  }
  if (!result.ok) {
    console.error(`FAILED:\n- ${result.failures.join("\n- ")}`);
    process.exitCode = 1;
  } else console.log(check ? "--check: all proofs passed" : "bench: every file got a compressed format");
};

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => stop());
