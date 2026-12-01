// #475 PCM proof: bundles batch-browser.ts (applySound, the #475 SoundTransport batch, Master limiter) and renders it in a
// 48 kHz OfflineAudioContext in headless Edge. Usage: node capture-batch.mjs [evidence dir] [debug port]
import { execFileSync, spawn } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

const root = new URL("../../../", import.meta.url);
const rootPath = fileURLToPath(root);
const evidence = resolve(process.argv[2] ?? join(process.env.LOCALAPPDATA ?? tmpdir(), "osct-workflow/475/pcm"));
const port = Number(process.argv[3] ?? 9375);
const browser = process.env.SAMA_BROWSER ?? "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const { build } = createRequire(new URL("scripts/package.json", root))("esbuild");
await mkdir(evidence, { recursive: true });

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
  entryPoints: [fileURLToPath(new URL("batch-browser.ts", import.meta.url))], bundle: true, format: "esm", target: "es2022",
  write: false, plugins: [aliases], logLevel: "silent",
});
const page = `<!doctype html><meta charset="utf-8"><title>#475 batch</title><script type="module" src="/batch.js"></script>`;
let finish, fail;
const result = new Promise((ok, no) => { finish = ok; fail = no; });
const server = createServer(async (request, response) => {
  try {
    const url = request.url ?? "";
    if (url === "/") response.writeHead(200, { "content-type": "text/html" }).end(page);
    else if (url === "/batch.js") response.writeHead(200, { "content-type": "text/javascript" }).end(bundle.outputFiles[0].text);
    else if (request.method === "POST") {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = Buffer.concat(chunks);
      const pcm = url.match(/^\/pcm\/([a-z0-9-]+)$/)?.[1];
      if (pcm) await writeFile(join(evidence, pcm + ".wav"), body);
      response.writeHead(204).end();
      if (url === "/result") finish(JSON.parse(body.toString("utf8")));
    } else response.writeHead(404).end();
  } catch (error) { response.writeHead(500).end(); fail(error); }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const profile = join(evidence, "..", "edge-batch-" + process.pid);
const child = spawn(browser, ["--headless=new", "--disable-gpu", "--disable-extensions", "--no-first-run", "--no-default-browser-check",
  "--autoplay-policy=no-user-gesture-required", "--remote-debugging-port=" + port, "--user-data-dir=" + profile,
  "http://127.0.0.1:" + server.address().port], { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
let stderr = "";
child.stderr.on("data", c => { stderr = (stderr + c).slice(-3000); });
child.once("exit", code => fail(new Error("Edge exited " + code + "\n" + stderr)));
const timeout = setTimeout(() => fail(new Error("Edge did not report\n" + stderr)), 300000);
try {
  const metrics = await result;
  const proof = {
    osctRevision: execFileSync("git", ["rev-parse", "HEAD"], { cwd: rootPath, encoding: "utf8" }).trim(),
    capturedAt: new Date().toISOString(),
    capture: "48 kHz OfflineAudioContext in headless Edge; applySound + prepared Master limiter + #475 SoundTransport; A hard left, B hard right; first non-zero frame per channel (-1 = silent)",
    ...metrics,
  };
  await writeFile(join(evidence, "result.json"), JSON.stringify(proof, null, 2) + "\n");
  console.log(JSON.stringify(proof, null, 2));
} finally {
  clearTimeout(timeout);
  child.kill();
  server.close();
}
