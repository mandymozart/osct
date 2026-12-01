import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { installNativeObservation, layoutChannels, probeFrames, probeStarts, probeWav,
  rate, registerRecorder, sourceFrames, sustain, tailFrames } from "./probes.mjs";

assert.ok(process.argv[2], "Usage: node capture.mjs <evidence-directory>");
const output = resolve(process.argv[2]);
const version = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
assert.equal(execFileSync("git", ["status", "--porcelain"], { encoding: "utf8" }), "", "Candidate must be clean");
const port = Number(process.env.OSCT_CLAW_CDP_PORT ?? 9366);
const local = "http://127.0.0.1:" + port;
const proofPort = Number(process.env.OSCT_CLAW_PROOF_PORT ?? 5195);
const url = "http://127.0.0.1:" + proofPort + "/claw-proof.html?inspect";
const preview = await fetch(url, { signal: AbortSignal.timeout(5000) });
assert.ok(preview.ok && (await preview.text()).includes('id="trigger"'), "Start the isolated Claw proof first");
const socketCheck = createServer();
await new Promise((resolve, reject) => {
  socketCheck.once("error", reject);
  socketCheck.listen({ host: "127.0.0.1", port, exclusive: true }, () => socketCheck.close(resolve));
});
const profile = await mkdtemp(join(tmpdir(), "osct-427-edge-"));
await mkdir(output, { recursive: true });
const edgePath = process.env.OSCT_CLAW_EDGE ?? "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const edge = spawn(edgePath, ["--headless=new", "--no-first-run", "--enable-automation", "--disable-background-networking", "--disable-extensions",
  "--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader", "--window-size=1160,960",
  "--remote-debugging-port=" + port, "--user-data-dir=" + profile, "about:blank"], { windowsHide: true, stdio: "ignore" });
const exited = new Promise(resolve => {
  edge.once("exit", resolve);
  edge.once("error", resolve);
});
console.log(JSON.stringify({ edgePid: edge.pid, profile, port }));
let socket;
let call;
let ownsBrowser = false;
const exceptions = [];

async function until(read, label, limit = 100) {
  for (let i = 0; i < limit; i++) {
    const result = await read();
    if (result) return result;
    await delay(120);
  }
  throw new Error("Timed out waiting for " + label);
}

async function setup() {
  const page = await until(async () => {
    try {
      return (await (await fetch(local + "/json/list")).json()).find(item => item.type === "page");
    } catch {
      return undefined;
    }
  }, "Edge CDP");
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  let sequence = 0;
  const pending = new Map();
  socket.addEventListener("message", ({ data }) => {
    const message = JSON.parse(data);
    if (message.method === "Runtime.exceptionThrown") exceptions.push(message.params.exceptionDetails.text);
    const next = pending.get(message.id);
    if (!next) return;
    pending.delete(message.id);
    clearTimeout(next.timeout);
    if (message.error) next.reject(new Error(message.error.message));
    else next.resolve(message.result);
  });
  call = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence;
    const timeout = setTimeout(() => {
      pending.delete(id);
      reject(new Error(method + " timed out"));
    }, 20000);
    pending.set(id, { resolve, reject, timeout });
    socket.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(expression) {
  const result = await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
  return result.result.value;
}
const pageRun = (fn, ...args) => evaluate("(" + fn + ")(" + args.map(arg => JSON.stringify(arg)).join(",") + ")");
const control = (id, value) => pageRun((id, value) => measureClaw.control(id, value), id, value);
const ready = () => evaluate("!document.querySelector('#trigger').disabled");

function captureCase(config, recorderCode) {
  return (async () => {
    const { control, edges, starts, automation, compressors, worklets, media } = measureClaw;
    const { camera, nodeObject, soundValue } = clawProof.scene.inspect();
    const source = nodeObject("screen", [2]);
    const { context, output, spatialOutput, channelCount } = clawProof.renderer;
    const incoming = to => edges.filter(edge => edge.to === to).map(edge => edge.from);
    const destinations = from => edges.filter(edge => edge.from === from).map(edge => edge.to);
    const [speakerReturn, headphoneReturn] = incoming(spatialOutput);
    const [speakerDelay] = incoming(speakerReturn);
    const speakers = incoming(speakerDelay);
    const headphones = incoming(headphoneReturn);
    const gains = speakers.map(panner => incoming(panner)[0]);
    const split = incoming(gains[0])[0];
    const tap = channelCount === 1 ? split : incoming(split)[0];
    const dryPan = destinations(tap).find(node => node instanceof StereoPannerNode);
    // The shared Master is one gain into one limiter wired to the destination: the
    // #442 limiter worklet, or the native compressor when the worklet cannot load.
    const limiters = [...worklets].filter(([, name]) => name === "osct-master-limiter").map(([node]) => node)
      .concat(compressors).filter(node => destinations(node).includes(context.destination));
    const limiter = limiters.at(-1);
    const masterInputs = limiter ? [...new Set(incoming(limiter))] : [];
    const [master] = masterInputs;
    const [duck] = destinations(output);
    const [page] = destinations(duck);
    // Between Page and Master the combined graph has the scene's bus channels and
    // session output (#434). Find that chain and record it: it is not measured.
    const chainFrom = start => {
      const previous = new Map([[start, undefined]]);
      const queue = [start];
      while (queue.length) {
        const node = queue.shift();
        if (node === master) break;
        for (const next of destinations(node)) {
          if (next instanceof AudioNode && !previous.has(next) && !(next instanceof AudioWorkletNode)) {
            previous.set(next, node);
            queue.push(next);
          }
        }
      }
      if (!previous.has(master)) return undefined;
      const chain = [];
      for (let node = previous.get(master); node && node !== start; node = previous.get(node)) chain.unshift(node);
      return chain;
    };
    const chain = page && master ? chainFrom(page) : undefined;
    if (speakers.length !== channelCount || headphones.length !== channelCount || !dryPan || !limiter ||
        masterInputs.length !== 1 || !(master instanceof GainNode) || !chain) {
      throw new Error("Unexpected placed Claw / sampler route");
    }
    const masterChain = () => ({
      limiter: worklets.get(limiter) ?? limiter.constructor.name,
      master: master.gain.value,
      chain: chain.map(node => ({
        node: node.constructor.name,
        ...(node instanceof GainNode ? { gain: node.gain.value } : {}),
        ...(node instanceof StereoPannerNode ? { pan: node.pan.value, channelCount: node.channelCount } : {}),
      })),
    });
    const video = media.at(-1).mediaElement;
    if (!video.paused) control("video");
    const deadline = performance.now() + 4500;
    while (!video.paused || page.gain.value < 0.9999 || !measureClaw.hrtfReadyFrame) {
      if (performance.now() > deadline) throw new Error("Voice ducking or native HRTF has not settled");
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    control("width", config.width);
    control("route", config.route);
    control("mode", config.mode);
    measureClaw.setPan(dryPan.pan, config.pan);
    const centre = source.getWorldPosition(camera.position.clone());
    const rotation = source.getWorldQuaternion(camera.quaternion.clone());
    const offset = centre.clone().set(config.emitter ?? 0, 0, 0).applyQuaternion(rotation);
    camera.position.copy(centre).add(centre.clone().fromArray(config.camera)).sub(offset);
    const yaw = camera.quaternion.clone().setFromAxisAngle(centre.clone().set(0, 1, 0), config.yaw);
    const pitch = camera.quaternion.clone().setFromAxisAngle(centre.clone().set(1, 0, 0), config.pitch);
    camera.quaternion.copy(yaw.multiply(pitch));
    camera.updateMatrixWorld(true);
    if (!window.clawRecorderLoaded) {
      const asset = URL.createObjectURL(new Blob([recorderCode], { type: "text/javascript" }));
      try {
        await context.audioWorklet.addModule(asset);
        window.clawRecorderLoaded = true;
      } finally {
        URL.revokeObjectURL(asset);
      }
    }
    await new Promise(resolve => setTimeout(resolve, 280));
    const params = [speakerReturn.gain, headphoneReturn.gain];
    const nodePositions = nodes => nodes.map(node => ({
      xyz: [node.positionX.value, node.positionY.value, node.positionZ.value],
      model: node.panningModel, reference: node.refDistance, rolloff: node.rolloffFactor,
    }));
    const readState = () => ({
      sampleRate: context.sampleRate,
      camera: camera.matrixWorld.toArray(),
      claw: source.matrixWorld.toArray(),
      speakers: nodePositions(speakers),
      headphones: nodePositions(headphones),
      alignmentFrames: Math.round(speakerDelay.delayTime.value * context.sampleRate),
      emitterGains: gains.map(gain => gain.gain.value),
      routeWeights: params.map(param => param.value),
      pan: dryPan.pan.value,
      pitch: soundValue("screen/2", "pitch"),
      duck: duck.gain.value,
      page: page.gain.value,
      masterChain: masterChain(),
      trim: clawProof.trim,
      muffle: document.getElementById("muffle").valueAsNumber,
      videoPaused: video.paused,
      frame: Math.round(context.currentTime * context.sampleRate),
      playhead: soundValue("screen/2", "playhead"),
    });
    const before = readState();
    const steadySchedule = params.map(param => automation.get(param)?.at(-1));
    let during;
    let switchBefore;
    let switchAfter;
    let activeTimer;
    let switchTimer;
    let afterTimer;
    const checkpoints = params.map(param => automation.get(param)?.length ?? 0);
    const transportCountBefore = starts.length;
    const points = [tap, output, master, limiter, speakerReturn, headphoneReturn];
    const recorder = new AudioWorkletNode(context, "claw-recorder", {
      numberOfInputs: points.length, channelCount: 2, channelCountMode: "explicit",
      outputChannelCount: [2], processorOptions: { frames: 119808, points: points.length },
    });
    try {
      const captured = new Promise((resolve, reject) => {
        recorder.onprocessorerror = () => reject(new Error("Native recorder failed"));
        recorder.port.onmessage = ({ data }) => {
          if (!data.armed) {
            resolve(data);
            return;
          }
          if (document.querySelector("#trigger").disabled) {
            reject(new Error("Cue no longer ready"));
            return;
          }
          control("trigger");
          // A silent native branch can report its last rendered AudioParam
          // value. Observe the value again while the sustain feeds both paths.
          activeTimer = setTimeout(() => { during = readState(); }, 1200);
          if (config.next) {
            switchTimer = setTimeout(() => {
              switchBefore = readState();
              control("mode", config.next);
              afterTimer = setTimeout(() => { switchAfter = readState(); }, 140);
            }, 1450);
          }
        };
      });
      points.forEach((node, input) => node.connect(recorder, 0, input));
      recorder.connect(context.destination);
      const { frame, tracks, missing, silent, unexpected } = await captured;
      return {
        frame, missing, silent, unexpected, channelCount, steadySchedule, before, during,
        after: readState(), switchBefore, switchAfter,
        readinessFrame: measureClaw.hrtfReadyFrame,
        schedule: params.map((param, index) => (automation.get(param) ?? []).slice(checkpoints[index])),
        voices: starts.slice(transportCountBefore),
        pcm: tracks.map(track => {
          const bytes = new Uint8Array(track.buffer);
          let encoded = "";
          for (let position = 0; position < bytes.length; position += 16384) {
            encoded += String.fromCharCode(...bytes.subarray(position, position + 16384));
          }
          return btoa(encoded);
        }),
      };
    } finally {
      clearTimeout(activeTimer);
      clearTimeout(switchTimer);
      clearTimeout(afterTimer);
      points.forEach(node => node.disconnect(recorder));
      recorder.disconnect();
    }
  })();
}

const poses = {
  centre: { camera: [0, 0, 0.25], yaw: 0, pitch: 0 },
  moved: { camera: [0.12, 0.04, 0.32], yaw: 0.37, pitch: -0.1 },
};
const modes = ["speakers", "headphones"];
const cases = [];
function add(name, config) {
  cases.push({ name, layout: "mono", route: "spatial", width: 0, pan: 0, ...poses.centre, ...config });
}
for (const mode of modes) {
  for (const [pose, transform] of Object.entries(poses)) {
    add(mode + "-" + pose + "-mono", { mode, ...transform });
    for (const side of [-1, 1]) {
      add(mode + "-" + pose + "-offset-" + side, { mode, ...transform, emitter: side * .1 });
    }
  }
  for (const side of [-1, 1]) {
    for (const distance of [25, 50]) {
      const axis = distance / 100 / Math.sqrt(2);
      add(mode + "-bearing-" + side + "-" + distance, { mode, camera: [-side * axis, 0, axis] });
    }
  }
  for (const pan of [-1, 0, 1]) {
    add(mode + "-dry-pan-" + pan, { mode, route: "dry", pan });
    if (pan !== 0) add(mode + "-spatial-pan-" + pan, { mode, pan });
  }
  add(mode + "-mono-width", { mode, width: 20 });
  for (const [pose, transform] of Object.entries(poses)) {
    for (const width of [0, 20]) {
      add(mode + "-" + pose + "-stereo-" + width, { layout: "stereo", mode, width, ...transform });
    }
  }
  add(mode + "-dry-stereo", { layout: "stereo", mode, route: "dry" });
  for (const layout of Object.keys(layoutChannels)) {
    for (const width of [0, 20]) {
      const next = mode === "speakers" ? "headphones" : "speakers";
      add(mode + "-" + layout + "-switch-" + width, { layout, mode, width, next });
    }
  }
}

try {
  await setup();
  const identity = await call("Browser.getBrowserCommandLine");
  ownsBrowser = identity.arguments.includes("--user-data-dir=" + profile);
  assert.ok(ownsBrowser, "The debugging socket does not belong to the spawned Edge profile");
  const browser = await call("Browser.getVersion");
  await call("Page.enable");
  await call("Runtime.enable");
  const files = Object.fromEntries(Object.keys(layoutChannels).map(layout => [layout, probeWav(layout)]));
  const wavs = Object.fromEntries(Object.entries(files).map(([layout, bytes]) => [layout, bytes.toString("base64")]));
  for (const [layout, bytes] of Object.entries(files)) await writeFile(join(output, layout + ".wav"), bytes);
  await call("Page.addScriptToEvaluateOnNewDocument", { source: "(" + installNativeObservation + ")(" + JSON.stringify(wavs) + ")" });
  await call("Page.navigate", { url });
  await until(() => evaluate("Boolean(document.getElementById('start') && !document.getElementById('start').disabled)"), "proof start");
  await control("mode", "headphones");
  await control("start");
  await until(ready, "first cue");
  const coldHeadphones = await until(() => pageRun(() => {
    const { spatialOutput } = clawProof.renderer;
    const { edges, automation, hrtfReadyFrame } = measureClaw;
    const returns = edges.filter(edge => edge.to === spatialOutput).map(edge => edge.from);
    if (!hrtfReadyFrame || returns[1]?.gain.value !== 1) return null;
    return { hrtfReadyFrame, events: returns.map(node => automation.get(node.gain)) };
  }), "native cold HRTF readiness and fade");
  for (const [id, value] of Object.entries({ distance: 25, rolloff: 1, muffle: 0 })) await control(id, value);
  const manifest = {
    revision: version, browser, rate, url, coldHeadphones, probeStarts, probeFrames, tailFrames, sustain, sourceFrames,
    points: ["tap", "claw", "pre-limiter", "final", "speaker-return", "headphone-return"],
    sources: Object.fromEntries(Object.entries(files).map(([layout, bytes]) => [layout, {
      sha256: createHash("sha256").update(bytes).digest("hex"), channels: layoutChannels[layout],
    }])),
    cases: {}, rejectedCaptures: {}, exceptions,
  };
  for (const layout of Object.keys(layoutChannels)) {
    await control("source", layout);
    await until(ready, layout + " cue");
    for (const config of cases.filter(item => item.layout === layout)) {
      for (let attempt = 1; attempt <= 4; attempt++) {
        const { pcm, ...result } = await pageRun(captureCase, config, "(" + registerRecorder + ")()");
        assert.equal(result.before.sampleRate, rate);
        assert.equal(result.channelCount, layoutChannels[layout]);
        const invalid = result.missing || result.unexpected.some(count => count !== 0);
        const captureName = invalid ? config.name + ".rejected-" + attempt : config.name;
        for (const [index, base64] of pcm.entries()) {
          await writeFile(join(output, captureName + "." + manifest.points[index >> 1] + "." + (index % 2) + ".f32"), Buffer.from(base64, "base64"));
        }
        const collection = invalid ? manifest.rejectedCaptures : manifest.cases;
        collection[captureName] = { config, ...result };
        await writeFile(join(output, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
        console.log(captureName, result.frame, result.voices.length, "missing:", result.missing);
        if (!invalid) break;
        if (attempt === 4) throw new Error(config.name + ": no gap-free native capture in four attempts");
      }
    }
  }
  const screenshot = await call("Page.captureScreenshot", { format: "png" });
  await writeFile(join(output, "proof.png"), Buffer.from(screenshot.data, "base64"));
  assert.deepEqual(exceptions, []);
} finally {
  if (socket?.readyState === WebSocket.OPEN) {
    if (ownsBrowser) await Promise.race([call("Browser.close").catch(() => {}), delay(1200)]);
    socket.close();
  }
  if (await Promise.race([exited.then(() => false), delay(2500, true)]) && edge.pid) {
    execFileSync("taskkill", ["/PID", String(edge.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    await exited;
  }
}
