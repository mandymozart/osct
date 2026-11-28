import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { checkGolden, donorRevision, dryReference, golden } from "./donor.mjs";

const root = new URL("../../../", import.meta.url);
const factory = new URL("server/api/src/factory/osct/plugins/", root);
const proofDir = new URL("../.local/sama-dry/", import.meta.url);
const browser = process.env.SAMA_BROWSER ?? "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const { build } = createRequire(new URL("scripts/package.json", root))("esbuild");
const browserVersion = process.env.SAMA_BROWSER_VERSION;

await checkGolden();
const distribution = new URL("server/api/src/factory/osct/", root);
const doc = async path => JSON.parse(await readFile(new URL(path, distribution), "utf8"));
const instrument = await doc("instruments/sama-instrument.json");
const defaults = Object.fromEntries(Object.entries(instrument.controls)
  .map(([id, control]) => [id, control.spec.default]));
const namedVoices = ["noise", "sine", "wind", "fm", "pluck", "grain"];
const namedWaves = ["sine", "triangle", "square", "random"];
const concordance = {};
for (const [id, preset] of Object.entries(golden.presets)) {
  const { name, instrument, values } = await doc("presets/sama-" + id + ".json");
  const { start, attack, release, ...voice } = preset.p;
  const expected = {
    ...voice, ...preset.fx, level: 0, mul: 1,
    synth: namedVoices.indexOf(preset.synth), lfoShape: namedWaves.indexOf(preset.lfo.shape),
    lfoRate: preset.lfo.rate, lfoFade: preset.lfo.fade, lfoAmount: preset.lfo.amount, lfoRetrig: preset.lfo.retrig,
  };
  const actual = { ...defaults, ...values };
  if (name !== preset.name || instrument.kind !== "factory" || instrument.bundle !== "osct" ||
      instrument.item !== "sama-instrument" || preset.lfo.routes.length !== 0 ||
      Object.keys(actual).length !== Object.keys(expected).length ||
      Object.entries(expected).some(([control, value]) => actual[control] !== value)) {
    throw new Error("Preset differs from the pinned donor controls: " + id);
  }
  concordance[id] = { name, controls: Object.keys(actual).length, stored: Object.keys(values).length };
}

await mkdir(proofDir, { recursive: true });
const pluginIds = ["voice", "noise", "sine", "wind", "fm", "pluck", "grain", "lfo"];
const code = new Map(await Promise.all(pluginIds.map(async name => {
  const id = "sama-" + name;
  const compiled = await build({
    entryPoints: [fileURLToPath(new URL(id + "/index.ts", factory))],
    bundle: true, format: "esm", target: "es2020", write: false,
  });
  return [id, compiled.outputFiles[0].text];
})));
const testPage = '<!doctype html><script type="module" src="/dry-browser.mjs"></script>';
const browserCode = await readFile(new URL("dry-browser.mjs", import.meta.url), "utf8");
const js = { "content-type": "text/javascript" };
const json = { "content-type": "application/json" };

let finish;
let fail;
const result = new Promise((resolve, reject) => { finish = resolve; fail = reject; });
const server = createServer(async (request, response) => {
  try {
    const url = request.url;
    const plugin = url?.match(/^\/plugin\/(sama-[a-z]+)\.mjs$/)?.[1];
    const capture = url?.match(/^\/pcm\/([a-z-]+-(?:osct|donor))$/)?.[1];
    if (url === "/") {
      response.writeHead(200, { "content-type": "text/html" }).end(testPage);
    } else if (url === "/dry-browser.mjs") {
      response.writeHead(200, js).end(browserCode);
    } else if (url === "/donor.mjs") {
      response.writeHead(200, js).end(dryReference + "\nexport { donor };");
    } else if (url === "/inputs.json") {
      response.writeHead(200, json).end(JSON.stringify(golden));
    } else if (plugin && code.has(plugin)) {
      response.writeHead(200, js).end(code.get(plugin));
    } else if (request.method === "POST" && (capture || url === "/result")) {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const bytes = Buffer.concat(chunks);
      if (capture) await writeFile(new URL(capture + ".wav", proofDir), bytes);
      response.writeHead(204).end();
      if (!capture) finish(JSON.parse(bytes.toString("utf8")));
    } else response.writeHead(404).end();
  } catch (error) {
    response.writeHead(500).end();
    fail(error);
  }
});

server.listen(0, "127.0.0.1");
await once(server, "listening");
const profile = join(tmpdir(), "osct-433-sama-edge-" + process.pid);
const child = spawn(browser, [
  "--headless=new", "--disable-gpu", "--disable-extensions", "--no-first-run", "--no-default-browser-check",
  "--user-data-dir=" + profile, "http://127.0.0.1:" + server.address().port,
], { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
let stderr = "";
child.stderr.on("data", chunk => { stderr = (stderr + String(chunk)).slice(-3000); });
child.once("error", fail);
child.once("exit", code => fail(new Error("Offline browser exited " + code + "\n" + stderr)));
const timeout = setTimeout(() => fail(new Error("Offline browser did not report\n" + stderr)), 45000);

try {
  const metrics = await result;
  if (metrics.error) throw new Error(metrics.error);
  const proof = {
    donorRevision,
    osctRevision: execFileSync("git", ["rev-parse", "HEAD"], { cwd: fileURLToPath(root), encoding: "utf8" }).trim(),
    capturedAt: new Date().toISOString(),
    browser: browserVersion ?? browser,
    capture: "48 kHz browser OfflineAudioContext, seeded white noise and stochastic voices, dry before FX",
    providerCodeSha256: Object.fromEntries([...code].map(([id, source]) => [id, createHash("sha256").update(source).digest("hex")])),
    concordance,
    ...metrics,
  };
  await writeFile(new URL("metrics.json", proofDir), JSON.stringify(proof, null, 2) + "\n");
  console.log(fileURLToPath(proofDir), JSON.stringify(proof, null, 2));
} finally {
  clearTimeout(timeout);
  child.kill();
  server.close();
}
