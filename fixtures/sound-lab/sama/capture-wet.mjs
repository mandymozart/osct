// #433 wet verification (extended for #472): bundles wet-browser.ts (engine applySound, #450 transport, Master limiter, factory Sama)
// and renders it beside the pinned donor in headless Edge. Usage: node capture-wet.mjs [evidence dir] [debug port]
import { execFileSync, spawn } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { donorRevision, golden } from "./donor.mjs";

const root = new URL("../../../", import.meta.url);
const rootPath = fileURLToPath(root);
const evidence = resolve(process.argv[2] ?? join(process.env.LOCALAPPDATA ?? tmpdir(), "osct-workflow/472-proof/wet"));
const port = Number(process.argv[3] ?? 9391);
const browser = process.env.SAMA_BROWSER ?? "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const { build } = createRequire(new URL("scripts/package.json", root))("esbuild");
await mkdir(evidence, { recursive: true });

const donorCheckout = process.env.SAMA_DONOR_CHECKOUT ?? "C:/Development/samarecordings";
const source = execFileSync("git", ["show", `${donorRevision}:theme/sama/assets/js/motion.js`], { cwd: donorCheckout, encoding: "utf8" });
const section = (start, end) => {
  const from = source.indexOf(start), to = source.indexOf(end, from + start.length);
  if (from < 0 || to < 0) throw new Error("Cannot locate pinned donor section " + start);
  return source.slice(from, to);
};
// The donor's own play(), wind(), bus(), filterEnv(), LFO and synths; performance.now follows the offline clock.
const donorGlue = [
  "function donorWet(ctx, destination, preset) {",
  "var performance = { now: () => ctx.currentTime * 1000 };",
  "var timers = [];",
  "var setTimeout = (callback, ms) => { const timer = { callback, time: ctx.currentTime + ms / 1000 }; timers.push(timer); return timer; };",
  "var clearTimeout = timer => { if (timer) timer.cancelled = true; };",
  section("var DEF = ", "var saved = "),
  "var SND = JSON.parse(JSON.stringify(DEF)); SND.presets = { cue: preset }; SND.mute = {};",
  "var on = true, awake = () => {};",
  section("var RANGE = ", "var buses = {}"),
  "var buses = {}, master = null, noiseBuf = null, winds = {};",
  "function out() { if (!master) { master = ctx.createGain(); master.gain.value = SND.master; master.connect(destination); } return master; }",
  section("function noise()", "// Samples:"),
  section("function env(", "// A sample preset"),
  section("var plucks = ", "// The volume of each event"),
  "SND.vol = {};",
  section("function play(", "// Wind: continuous"),
  section("var gustAt = ", "// Awake while sound plays"),
  "return {",
  "  play: () => play('cue'),",
  "  prime: () => bus('cue'),",
  "  wind: level => wind('cue', level, 1),",
  "  tick() {",
  "    timers.filter(t => !t.cancelled && t.time <= ctx.currentTime).forEach(t => { t.cancelled = true; t.callback(); });",
  "    var pr = SND.presets.cue; if (pr.lfo && pr.lfo.routes.length && buses.cue) { bus('cue'); if (liveRoutes(pr)) { var b = buses.cue, m = srcMod('cue'), ct = ctx.currentTime; b.vca.gain.setTargetAtTime(m.gain, ct, .02); } }",
  "  },",
  "  cut: () => modded('cue', 'fx').cut,",
  "  lfo: () => lfoValue('cue'),",
  "};",
  "}",
].join("\n");

const factory = new URL("server/api/src/factory/osct/", root);
const json = async path => JSON.parse(await readFile(new URL(path, factory), "utf8"));
const instrument = await json("instruments/sama-instrument.json");
const presets = {};
for (const id of Object.keys(golden.presets)) {
  const preset = await json(`presets/sama-${id}.json`);
  presets[id] = { name: preset.name, values: preset.values };
}
const donor = Object.fromEntries(Object.entries(golden.presets).map(([id, p]) => {
  const lfo = { shape: "sine", rate: 1, fade: 0, amount: 1, retrig: 1, routes: [] };
  return [id, { ...p, lfo }];
}));

const aliases = {
  name: "osct-aliases",
  setup(b) {
    b.onResolve({ filter: /^@engine\// }, a => ({ path: join(rootPath, "engine/src", a.path.slice(8) + ".ts") }));
    b.onResolve({ filter: /^@shared\// }, a => ({ path: join(rootPath, "shared", a.path.slice(8) + ".ts") }));
    b.onResolve({ filter: /\?worker&url$/ }, a => ({ path: join(a.resolveDir, a.path.replace(/\?worker&url$/, "")), namespace: "worklet-url" }));
    b.onLoad({ filter: /.*/, namespace: "worklet-url" }, async a => ({
      contents: `export default ${JSON.stringify("data:text/javascript;base64," + (await readFile(a.path)).toString("base64"))};`, loader: "js",
    }));
  },
};
const bundle = await build({
  entryPoints: [fileURLToPath(new URL("wet-browser.ts", import.meta.url))], bundle: true, format: "esm", target: "es2022",
  write: false, plugins: [aliases], logLevel: "silent",
});
const page = `<!doctype html><meta charset="utf-8"><title>#433 wet</title><script>${donorGlue}</script><script type="module" src="/wet.js"></script>`;
let finish, fail;
const result = new Promise((ok, no) => { finish = ok; fail = no; });
const server = createServer(async (request, response) => {
  try {
    const url = request.url ?? "";
    if (url === "/") response.writeHead(200, { "content-type": "text/html" }).end(page);
    else if (url === "/wet.js") response.writeHead(200, { "content-type": "text/javascript" }).end(bundle.outputFiles[0].text);
    else if (url === "/inputs.json") response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ instrument, presets, donor }));
    else if (request.method === "POST") {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = Buffer.concat(chunks);
      const pcm = url.match(/^\/pcm\/([a-z0-9-]+)$/)?.[1], png = url.match(/^\/png\/([a-z0-9-]+)$/)?.[1];
      if (pcm) await writeFile(join(evidence, pcm + ".wav"), body);
      else if (png) await writeFile(join(evidence, png + ".png"), body);
      response.writeHead(204).end();
      if (url === "/result") finish(JSON.parse(body.toString("utf8")));
    } else response.writeHead(404).end();
  } catch (error) { response.writeHead(500).end(); fail(error); }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const profile = join(evidence, "..", "edge-wet-" + process.pid);
const child = spawn(browser, ["--headless=new", "--disable-gpu", "--disable-extensions", "--no-first-run", "--no-default-browser-check",
  "--autoplay-policy=no-user-gesture-required", "--remote-debugging-port=" + port, "--user-data-dir=" + profile,
  "http://127.0.0.1:" + server.address().port], { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
let stderr = "";
child.stderr.on("data", c => { stderr = (stderr + c).slice(-3000); });
child.once("exit", code => fail(new Error("Edge exited " + code + "\n" + stderr)));
const timeout = setTimeout(() => fail(new Error("Edge did not report\n" + stderr)), 600000);
try {
  const metrics = await result;
  const proof = {
    donorRevision, osctRevision: execFileSync("git", ["rev-parse", "HEAD"], { cwd: rootPath, encoding: "utf8" }).trim(),
    capturedAt: new Date().toISOString(), capture: "48 kHz OfflineAudioContext in headless Edge, seeded Math.random, applySound + prepared Master limiter + SoundTransport",
    ...metrics,
  };
  await writeFile(join(evidence, "result.json"), JSON.stringify(proof, null, 2) + "\n");
  console.log(JSON.stringify(proof, null, 2));
} finally {
  clearTimeout(timeout);
  child.kill();
  server.close();
}
