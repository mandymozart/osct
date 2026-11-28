/** Render the pinned donor's bus and the factory modules in Chromium with identical input and randomness. */
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { transform } from "sucrase";

const exec = promisify(execFile);
const pin = "093670e787f51124aed2fd28092d275edfaca9e4";
const [donorRepo, evidence, browser = process.env.OSCT_FACTORY_BROWSER] = process.argv.slice(2);
assert(donorRepo && evidence && browser, "Supply donor checkout, evidence directory and a Chromium executable");
const output = resolve(evidence);
await mkdir(output, { recursive: true });
const donorFile = "theme/sama/assets/js/motion.js";
const { stdout } = await exec("git", ["show", `${pin}:${donorFile}`], { cwd: donorRepo });
const start = stdout.indexOf("\tvar irs = {};");
const end = stdout.indexOf("\t// Samples:", start);
assert(start >= 0 && end > start);
const donorFx = stdout.slice(start, end);
const root = resolve(import.meta.dirname, "../../..");
const modules = new Map();
for (const id of ["drive", "filter", "delay", "reverb"]) {
  const source = await readFile(join(root, `server/api/src/factory/osct/plugins/sama-${id}/index.ts`), "utf8");
  modules.set(`/${id}.js`, transform(source, { transforms: ["typescript"], filePath: `sama-${id}.ts`, disableESTransforms: true }).code);
}

async function browserProof(donorSource) {
  const defaults = { drive: 0, cut: 12000, res: .7, env: 0, edecay: .3, dtime: .41, dfb: .3, dmix: .32, dwidth: .6, rsize: 1.6, rmix: 1.14, rwidth: .8 };
  const cases = [
    { name: "early-mono", at: .005 },
    { name: "stereo-parallel", stereo: true },
    { name: "dry", values: { dmix: 0, rmix: 0 } },
    { name: "positive-envelope", values: { drive: .4, cut: 700, res: 4, env: .75, edecay: .4 } },
    { name: "negative-envelope", values: { drive: .8, cut: 8000, env: -.8 } },
    { name: "centered-echo", branch: "delay", values: { dwidth: 0 } },
    { name: "wide-echo", branch: "delay", values: { dwidth: 1, dfb: .65 } },
    { name: "centered-room", branch: "reverb", values: { rwidth: 0, rsize: 2.2 } },
    { name: "wide-room", branch: "reverb", values: { rwidth: 1, rmix: 1.5 } },
    { name: "edit-live", stereo: true, move: { cut: 800, res: 3, drive: .5, dtime: .2, dfb: .55, dwidth: 1, rmix: .9, rwidth: .2 } },
    { name: "delay-insert", branch: "delay", insert: true },
    { name: "reverb-insert", branch: "reverb", insert: true },
    { name: "dispose-tails", dispose: true },
  ];
  const ids = ["drive", "filter", "delay", "reverb"];
  const factories = new Map();
  for (const id of ids) {
    const candidate = await import(`/${id}.js`);
    candidate.register({ registerSoundModule(_type, _spec, factory) { factories.set(id, factory); } });
  }
  const donor = new Function("ctx", "values", "destination", `
    const SND = { presets: { cue: { fx: values } } }, buses = {};
    const out = () => destination, modded = () => values;
    ${donorSource}
    return { input: bus("cue"), nodes: buses.cue, update: () => bus("cue"), trigger: () => filterEnv("cue", values) };
  `);

  function seedRandom() {
    let state = 724026088;
    return () => ((state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296);
  }

  async function render(which, test) {
    const ctx = new OfflineAudioContext(2, 48000 * 4, 48000);
    const values = { ...defaults, ...test.values };
    const settings = { ...values, mode: test.insert ? "insert" : "wet" };
    const master = ctx.createGain();
    master.gain.value = .8;
    master.connect(ctx.destination);
    let setup;
    const random = Math.random;
    Math.random = seedRandom();
    try {
      if (which === "donor") {
        const { input, nodes, update, trigger } = donor(ctx, values, master);
        if (test.branch && !test.insert) nodes.flt.disconnect(master);
        if (test.branch === "delay") nodes.rmix.disconnect(master);
        if (test.branch === "reverb") nodes.dmix.disconnect(master);
        setup = { input, update, trigger, stop: () => master.disconnect() };
      } else {
        const units = ids.map(id => factories.get(id)({ context: ctx, live: { values, fired: {} }, settings }));
        const [drive, filter, delay, reverb] = units;
        const before = ctx.createStereoPanner();
        before.connect(drive.input);
        drive.output.connect(filter.input);
        if (!test.branch) filter.output.connect(master);
        if (test.branch !== "reverb") filter.output.connect(delay.input), delay.output.connect(master);
        if (test.branch !== "delay") filter.output.connect(reverb.input), reverb.output.connect(master);
        setup = {
          input: before,
          update: () => units.forEach(unit => unit.tick?.(0)),
          trigger: () => filter.fire("trigger"),
          stop: () => units.forEach(unit => unit.dispose()),
        };
      }
    } finally {
      Math.random = random;
    }
    const source = ctx.createBufferSource();
    const buffer = ctx.createBuffer(test.stereo ? 2 : 1, 16000, ctx.sampleRate);
    for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
      const samples = buffer.getChannelData(channel);
      const base = channel === 0 ? 350 : 521;
      samples[0] = .45;
      for (let index = 1; index < samples.length; index++) {
        samples[index] = .37 * (Math.sin(2 * Math.PI * base * index / ctx.sampleRate)
          + .4 * Math.sin(2 * Math.PI * 3700 * index / ctx.sampleRate)) * (1 - index / samples.length) ** 2;
      }
    }
    source.buffer = buffer;
    source.connect(setup.input);
    const at = test.at ?? .65;
    source.start(at);

    const scheduled = [];
    if (values.env) scheduled.push([at - .002, setup.trigger]);
    if (test.move) scheduled.push([at + .074, () => { Object.assign(values, test.move); setup.update(); }]);
    if (test.dispose) scheduled.push([at + .52, setup.stop]);
    for (const [time, run] of scheduled) {
      ctx.suspend(time).then(() => { run(); return ctx.resume(); });
    }
    return ctx.startRendering();
  }

  function metrics(left, right, test) {
    let peak = 0, error = 0, signal = 0, firstDifference = null;
    const energy = [0, 0], referenceEnergy = [0, 0];
    for (let channel = 0; channel < 2; channel++) {
      const a = left.getChannelData(channel), b = right.getChannelData(channel);
      for (let i = 0; i < a.length; i++) {
        if (!Number.isFinite(a[i]) || !Number.isFinite(b[i])) throw Error("Non-finite sample");
        const difference = a[i] - b[i];
        if (Math.abs(difference) > .0004 && (firstDifference === null || i < firstDifference)) firstDifference = i;
        peak = Math.max(peak, Math.abs(difference));
        error += difference ** 2;
        energy[channel] += b[i] ** 2;
        referenceEnergy[channel] += a[i] ** 2;
        signal += a[i] ** 2;
      }
    }
    // Blink may cut a feedback cycle on either delay edge. Find each isolated
    // repeat's offset against the donor within a single 128-frame render quantum.
    const shifts = [];
    if (test.branch === "delay") {
      const next = test.values?.dtime ?? defaults.dtime;
      const a = left.getChannelData(0), b = right.getChannelData(0);
      for (const repeat of [1, 2, 3, 4]) {
        const from = Math.round((.65 + next * repeat + .01) * left.sampleRate);
        const to = from + Math.round(.18 * left.sampleRate);
        let offset = 0, minimum = Infinity;
        for (let shift = -128; shift <= 128; shift++) {
          let residual = 0;
          for (let i = from; i < to; i++) residual += (a[i] - b[i + shift]) ** 2;
          if (residual < minimum) {
            minimum = residual;
            offset = shift;
          }
        }
        shifts.push({ repeat, frames: offset, residualRms: Math.sqrt(minimum / (to - from)) });
      }
    }
    return {
      peakDelta: peak, relativeRmsDelta: Math.sqrt(error / signal), firstDifference, energy, shifts,
      energyDeltaDb: energy.map((value, index) => 10 * Math.log10(value / referenceEnergy[index])),
    };
  }

  async function pcm(name, buffer) {
    const interleaved = new Float32Array(buffer.length * 2);
    for (let channel = 0; channel < 2; channel++) {
      const samples = buffer.getChannelData(channel);
      for (let i = 0; i < buffer.length; i++) interleaved[i * 2 + channel] = samples[i];
    }
    const response = await fetch(`/pcm/${name}`, { method: "POST", body: interleaved });
    if (!response.ok) throw Error(`Could not save ${name}`);
  }

  const results = [];
  for (const test of cases) {
    const a = await render("donor", test);
    const b = await render("factory", test);
    const check = metrics(a, b, test);
    const earliestFeedback = test.at === undefined && !test.move ? .65 + (test.values?.dtime ?? defaults.dtime) * 1.8 : (test.at ?? .65) + .025;
    results.push({ case: test.name, reverbOnly: test.branch === "reverb", earliestFeedback, ...check });
    await pcm(`${test.name}-donor`, a);
    await pcm(`${test.name}-factory`, b);
  }
  await fetch("/result", { method: "POST", body: JSON.stringify({ results }) });
}

function makeWav(pcm) {
  const header = Buffer.alloc(44);
  header.write("RIFF");
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(3, 20); // Float PCM.
  header.writeUInt16LE(2, 22);
  header.writeUInt32LE(48000, 24);
  header.writeUInt32LE(48000 * 8, 28);
  header.writeUInt16LE(8, 32);
  header.writeUInt16LE(32, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

let finish, fail;
const done = new Promise((resolve, reject) => { finish = resolve; fail = reject; });
const server = createServer(async (request, response) => {
  try {
    const path = request.url;
    if (path === "/") {
      response.writeHead(200, { "content-type": "text/html" });
      response.end('<script type="module" src="/test.js"></script>');
    } else if (path === "/test.js" || modules.has(path)) {
      response.writeHead(200, { "content-type": "text/javascript" });
      response.end(modules.get(path) ?? `(${browserProof.toString()})(${JSON.stringify(donorFx)}).catch(error => fetch("/result", {method:"POST", body:JSON.stringify({ error: String(error) })}));`);
    } else if (request.method === "POST" && (/^\/pcm\/[a-z-]+$/.test(path) || path === "/result")) {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = Buffer.concat(chunks);
      if (path === "/result") finish(JSON.parse(body.toString("utf8")));
      else await writeFile(join(output, `${path.slice("/pcm/".length)}.wav`), makeWav(body));
      response.end();
    } else {
      response.writeHead(404).end();
    }
  } catch (error) {
    response.writeHead(500).end();
    fail(error);
  }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const proc = spawn(browser, ["--headless=new", "--no-first-run", "--disable-extensions", "--mute-audio",
  `--user-data-dir=${join(output, "profile")}`, `http://127.0.0.1:${server.address().port}`], { windowsHide: true, stdio: "ignore" });
proc.on("error", fail);
const timeout = setTimeout(() => fail(new Error("FX render did not finish in 45 seconds")), 45000);
try {
  const result = await done;
  const report = { donor: `${pin}:${donorFile}`, sampleRate: 48000, ...result };
  await writeFile(join(output, "result.json"), JSON.stringify(report, null, 2) + "\n");
  assert(!result.error, result.error);
  for (const entry of result.results) {
    assert(entry.energy.every(value => value > 0), `${entry.case}: rendered silence`);
    if (entry.peakDelta < .0004 && entry.relativeRmsDelta < .002) continue;
    // Check both launch timing and audible energy even when the feedback phase
    // differs. The WAVs retain the unaligned PCM and the report retains the deltas.
    assert(!entry.reverbOnly && entry.firstDifference >= Math.round(entry.earliestFeedback * report.sampleRate) &&
      (entry.shifts.length > 0 || entry.relativeRmsDelta < .25) && entry.energyDeltaDb.every(value => Math.abs(value) < .1) &&
      entry.shifts.every(shift => shift.residualRms < .0004), JSON.stringify(entry));
  }
  console.log(`Compared ${result.results.length} donor/factory render pairs at ${output}`);
} finally {
  clearTimeout(timeout);
  server.closeAllConnections();
  if (proc.pid && process.platform === "win32") {
    await exec("taskkill", ["/T", "/F", "/PID", String(proc.pid)], { windowsHide: true }).catch(() => {});
  } else {
    proc.kill();
  }
  server.close();
}
