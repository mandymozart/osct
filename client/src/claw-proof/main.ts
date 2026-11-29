import { Quaternion, Vector3, type Matrix4 } from "three";
import { acquireAudio } from "@engine/audio/context";
import type { ClawOutputMode } from "@engine/audio/claw-spatial-audio";
import { contentUrl, getExperience, getTarget, loadGameConfiguration } from "@engine/content/game-config";
import { ArScene } from "@engine/scene/ar-scene";
import * as sceneSoundEngine from "@engine/scene/scene-sound";
import { ImageTracker } from "@engine/scene/xr8-tracker";
import { ArState } from "@engine/types/scene";
import { createComparison, matchDry, referenceDistance, referenceWidth } from "./comparison";
import { ProofTracker } from "./tracker";
import "./proof.css";

const sceneId = "the-switch";
const targetId = "screen";
const clawPath = [2];
const clawAddress = "screen/2";
const cueDir = "/assets/content/entries/screen/";
const cueURL = (source: string) => cueDir + "claw-" + source + ".wav";

function element<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

function knob(id: string, suffix: string, change: (value: number) => void) {
  const input = element<HTMLInputElement>(id);
  const dial = input.parentElement!;
  const output = document.querySelector<HTMLOutputElement>('output[for="' + id + '"]')!;
  const min = Number(input.min), max = Number(input.max), step = Number(input.step || 1);
  function render() {
    const value = input.valueAsNumber;
    dial.style.setProperty("--angle", (-135 + 270 * (value - min) / (max - min)) + "deg");
    output.value = input.value + suffix;
    input.setAttribute("aria-valuetext", output.value);
    change(value);
  }
  input.addEventListener("input", render);
  input.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
    event.preventDefault();
    input.focus();
    input.setPointerCapture(event.pointerId);
    const start = input.valueAsNumber;
    const move = (next: PointerEvent) => {
      if (next.pointerId !== event.pointerId) return;
      const ticks = Math.round((event.clientY - next.clientY + next.clientX - event.clientX) / 120 * (max - min) / step);
      input.valueAsNumber = Math.max(min, Math.min(max, start + ticks * step));
      render();
    };
    input.addEventListener("pointermove", move);
    input.addEventListener("lostpointercapture", () => input.removeEventListener("pointermove", move), { once: true });
  });
  render();
  return input;
}

async function launch() {
  if (!import.meta.env.DEV || import.meta.env.MODE !== "claw-proof") {
    throw new Error("Start this page through the local Claw proof launcher.");
  }
  const configError = await loadGameConfiguration({
    bundled: async () => {
      const response = await fetch("/game.config.json");
      if (!response.ok) throw new Error("The local proof build is missing.");
      return response.json();
    },
  });
  if (configError || getExperience().id !== "claw-proof") throw new Error("The Claw proof content could not be loaded.");
  const original = getTarget(targetId)?.entity;
  if (!original) throw new Error("The switch is missing its screen.");

  const params = new URLSearchParams(location.search);
  const deviceCamera = params.get("tracking") === "camera";
  const diagnostics = params.has("inspect");
  const stage = element("stage");
  const start = element<HTMLButtonElement>("start");
  const trigger = element<HTMLButtonElement>("trigger");
  const video = element<HTMLButtonElement>("video");
  const sounds = element<HTMLInputElement>("sounds");
  const tracking = element<HTMLInputElement>("tracking");
  const pose = element<HTMLSelectElement>("pose");
  const source = element<HTMLSelectElement>("source");
  const route = element<HTMLSelectElement>("route");
  const mode = element<HTMLSelectElement>("mode");
  const status = element("status");
  const link = element<HTMLAnchorElement>("tracker-link");
  if (deviceCamera) {
    element("simulation").hidden = true;
    link.href = "?";
    link.textContent = "Use simulated camera";
  }
  const comparison = createComparison();
  let distance = referenceDistance, rolloff = 1;
  knob("width", " cm", value => comparison.setWidth(value / 100));
  knob("distance", " cm", value => { distance = value / 100; comparison.setDistance(distance, rolloff); });
  knob("rolloff", "", value => { rolloff = value; comparison.setDistance(distance, rolloff); });
  knob("muffle", "%", value => comparison.setMuffle(value / 100));
  const applyRoute = () => comparison.setRoute(route.value);
  const applyMode = () => comparison.setMode(mode.value as ClawOutputMode);
  applyRoute();
  applyMode();
  route.addEventListener("change", applyRoute);
  mode.addEventListener("change", applyMode);

  let activeSource = "mono";
  let version = 0;
  let found = false;
  let running = false;
  let ready = false;
  let error = "";
  let timeout: number | undefined;
  let tracker: ProofTracker | undefined;
  let currentRenderer: ReturnType<typeof comparison.createRenderer> | undefined;
  let currentTrim: Awaited<ReturnType<typeof matchDry>> | undefined;
  const claw = () => scene.inspect()?.nodeObject(targetId, clawPath);
  const expectedChannels = () => activeSource === "mono" ? 1 : 2;
  function renderStatus() {
    trigger.disabled = !running || !found || !ready;
    video.disabled = !running || !found;
    status.textContent = error || (!running ? "Start the scene to enable audio."
      : !found ? "Waiting for the target." : !ready ? "Preparing the selected cue…" : "Target tracked · cue ready.");
  }

  const scene = new ArScene(stage, {
    createTracker: ({ container, options }) => deviceCamera
      ? new ImageTracker(container, options, "/assets/xr8/")
      : (tracker = new ProofTracker(options)),
    sound: () => sounds.checked,
    soundEngine: sceneSoundEngine,
    spatialAudio: (id, address) => {
      if (id !== sceneId || address !== clawAddress) return;
      const selected = activeSource;
      const selection = version;
      return (context, tap, dry) => {
        const renderer = comparison.createRenderer(context, tap, dry);
        currentRenderer = renderer;
        const orientation = claw()?.getWorldQuaternion(new Quaternion()).toArray() ?? [0, 0, 0, 1];
        void matchDry(contentUrl(cueURL(selected)), context.sampleRate, orientation).then(trim => {
          if (selection !== version) return;
          if (tap.channelCount !== expectedChannels()) throw new Error("Unexpected decoded cue channel count.");
          currentTrim = trim;
          comparison.setTrim(trim);
          window.clearTimeout(timeout);
          error = "";
          ready = true;
          renderStatus();
        }).catch(reason => {
          if (selection !== version) return;
          error = String(reason);
          renderStatus();
        });
        return renderer;
      };
    },
  });

  function moveCamera() {
    const camera = scene.inspect()?.camera;
    const sourceObject = claw();
    if (!camera || !sourceObject || deviceCamera) return;
    const centre = sourceObject.getWorldPosition(new Vector3());
    const z = pose.value === "far" ? 0.50 : referenceDistance;
    const x = pose.value === "left" ? -0.19 : pose.value === "right" ? 0.19 : 0;
    camera.position.copy(centre).add(new Vector3(x, 0, z));
    camera.quaternion.identity();
    camera.updateMatrixWorld(true);
  }

  const useCue = (sample: string) => {
    if (sample === activeSource) return;
    activeSource = sample;
    const selection = ++version;
    ready = false;
    error = "";
    currentRenderer = undefined;
    currentTrim = undefined;
    window.clearTimeout(timeout);
    timeout = window.setTimeout(() => {
      if (selection !== version || ready) return;
      error = "The selected cue did not decode. Select another cue to retry.";
      renderStatus();
    }, 12000);
    const entity = structuredClone(original);
    const sampler = entity.children?.[2]?.components?.find(component => component.type === "sound");
    if (sampler?.type !== "sound") throw new Error("The Switch is missing the Claw sampler.");
    sampler.src = cueURL(sample);
    scene.overrideEntity(targetId, entity);
    renderStatus();
  };

  source.addEventListener("change", () => { if (running) useCue(source.value); });
  // The scene receives model taps on document. The same readiness gate covers
  // those taps and the button while the new sampler and its dry trim load.
  stage.addEventListener("click", event => { if (trigger.disabled) event.stopPropagation(); });
  scene.on("targetFound", id => {
    if (id !== targetId) return;
    found = true;
    moveCamera();
    renderStatus();
  });
  scene.on("targetLost", id => {
    if (id !== targetId) return;
    found = false;
    renderStatus();
  });
  scene.on("status", (value, reason) => {
    if (value === "error") {
      error = String(reason?.message ?? "The scene could not start.");
      renderStatus();
    }
  });
  tracking.addEventListener("change", () => tracker?.setFound(tracking.checked));
  pose.addEventListener("change", moveCamera);
  trigger.addEventListener("click", () => { void scene.inspect()?.fireSound?.(clawAddress, "trigger"); });
  video.addEventListener("click", () => { scene.inspect()?.tap(targetId); });
  window.addEventListener("pagehide", () => { void scene.dispose(); });
  if (diagnostics) {
    // The #427 instrumented run can insert probes at the real patch and read actual controls.
    Object.assign(window, { clawProof: {
      scene, comparison, setAnchor: (matrix: Matrix4) => tracker?.setAnchor(matrix),
      get renderer() { return currentRenderer; },
      get trim() { return currentTrim; },
      referenceWidth,
    } });
  }

  start.addEventListener("click", async () => {
    start.disabled = true;
    status.textContent = "Starting the scene…";
    // Resume under the user's gesture. SceneSound takes its own lease on the same context.
    const bootstrap = acquireAudio();
    try {
      await bootstrap?.unlock();
      await scene.load(sceneId);
      await scene.setState(ArState.RUNNING);
      if (scene.status !== "running") return;
      running = true;
      useCue(source.value);
      tracker?.setFound(tracking.checked);
      if (!ready && timeout === undefined) {
        timeout = window.setTimeout(() => {
          if (ready) return;
          error = "The Claw cue did not decode. Select the other cue to retry.";
          renderStatus();
        }, 12000);
      }
      await scene.inspect()?.unlockSound?.();
      start.hidden = true;
      renderStatus();
    } catch (reason) {
      error = String(reason);
      renderStatus();
    } finally {
      bootstrap?.release();
      if (!running) start.disabled = false;
    }
  });
  start.disabled = false;
  renderStatus();
}

void launch().catch(error => { element("status").textContent = String(error); });
