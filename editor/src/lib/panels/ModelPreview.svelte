<script lang="ts">
  import type { Asset } from "#lib/api.js";
  import { previewRevision, type LibraryPreviews } from "./library-preview.js";
  import type { ModelGeneration } from "./model-preview-cache.js";
  import type { createModelStage, PreviewView } from "./model-preview-stage.js";

  let { asset, detail, active, previews }: {
    asset: Asset; detail: boolean; active: boolean; previews: LibraryPreviews;
  } = $props();
  let canvas = $state<HTMLCanvasElement>();
  let generation = $state.raw<ModelGeneration>();
  let frameBox = $state<HTMLElement>();
  let stage = $state.raw<ReturnType<typeof createModelStage>>();
  let poster = $state<string>();
  let failed = $state("");
  let paused = $state(true);
  let inView = $state(false);
  let started = $state(false);
  let pageVisible = $state(false);
  let lastView: PreviewView | undefined;

  $effect(() => {
    const media = matchMedia("(prefers-reduced-motion: reduce)");
    paused = media.matches;
    const motion = () => { if (media.matches) paused = true; };
    const visibility = () => { pageVisible = !document.hidden; };
    visibility();
    document.addEventListener("visibilitychange", visibility);
    media.addEventListener("change", motion);
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      media.removeEventListener("change", motion);
    };
  });

  $effect(() => {
    if (!frameBox || !detail) return;
    const observer = new IntersectionObserver(([entry]) => { inView = entry.isIntersecting; });
    observer.observe(frameBox);
    return () => observer.disconnect();
  });

  $effect(() => {
    if (active) started = true;
  });

  $effect(() => {
    if (!started) return;
    const inventory = previews.inventory();
    const isCurrent = () => previews.inventory().revision === inventory.revision;
    return previews.model(asset, previewRevision(asset), inventory, isCurrent, next => { generation = next; }, detail);
  });

  $effect(() => {
    const current = generation;
    const target = canvas;
    if (!current || (detail && !target)) return;
    const isCurrent = () => generation === current && current.isCurrent();
    const controller = new AbortController();
    const { signal } = controller;
    let release: (() => void) | undefined;
    failed = "";
    poster = undefined;
    stage = undefined;
    const load = async () => {
      if (!target) {
        const image = await current.poster();
        if (!signal.aborted && isCurrent()) poster = image;
        return;
      }
      const [snapshot, { parseModel, disposeModel }, { createModelStage }] = await Promise.all([
        current.ready, import("./model-preview.js"), import("./model-preview-stage.js"),
      ]);
      const model = await parseModel(snapshot, signal);
      try {
        signal.throwIfAborted();
        if (!isCurrent()) {
          disposeModel(model);
          return;
        }
        const viewer = createModelStage(model, target, () => { paused = true; }, lastView);
        const resize = new ResizeObserver(() => viewer.size(target.clientWidth, target.clientHeight));
        release = () => {
          resize.disconnect();
          lastView = viewer.view();
          viewer.dispose();
          disposeModel(model);
        };
        viewer.size(target.clientWidth, target.clientHeight);
        resize.observe(target);
        stage = viewer;
      } catch (error) {
        if (release) release();
        else disposeModel(model);
        release = undefined;
        throw error;
      }
    };
    void load().catch(error => {
      if (signal.aborted || !isCurrent()) return;
      failed = error instanceof Error && error.message.startsWith("Missing model dependency:")
        ? error.message : "3D preview unavailable";
    });
    return () => {
      controller.abort();
      release?.();
    };
  });

  $effect(() => {
    const viewer = stage;
    if (!viewer || !inView || !pageVisible || paused) return;
    let frame: number;
    let last: number | undefined;
    const rotate = (now: number) => {
      if (last !== undefined) viewer.orbit((now - last) / 1000);
      last = now;
      frame = requestAnimationFrame(rotate);
    };
    frame = requestAnimationFrame(rotate);
    return () => cancelAnimationFrame(frame);
  });
</script>

<div class="model" bind:this={frameBox}>
  {#if detail}
    <!-- A renderer owns its context. Replacing the canvas gives the next generation a fresh one. -->
    {#key generation}
      <canvas bind:this={canvas} aria-label="Interactive 3D model" class:ready={!!stage && active && !failed}></canvas>
    {/key}
  {:else if poster}
    <img src={poster} alt="3D model thumbnail" draggable="false" />
  {/if}
  {#if failed}
    <div class="message" title={failed}>{failed}
      {#if detail}<button class="pill" type="button" onclick={() => previews.revalidate()}>Retry model</button>{/if}
    </div>
  {:else if detail && stage && active}
    <div class="controls">
      <button class="pill" type="button" onclick={() => paused = !paused}>{paused ? "Resume orbit" : "Pause orbit"}</button>
      <button class="pill" type="button" onclick={() => { paused = true; stage?.reset(); }}>Reset view</button>
    </div>
  {:else if !poster}
    <span class="message">3D preview</span>
  {/if}
</div>

<style>
  .model { position: absolute; inset: 0; display: grid; place-items: center; overflow: hidden; }
  canvas, img { width: 100%; height: 100%; object-fit: contain; display: block; }
  canvas { position: absolute; inset: 0 0 auto; height: calc(100% - 2.1rem); visibility: hidden; touch-action: none; }
  canvas.ready { visibility: visible; }
  .controls { position: absolute; bottom: .35rem; display: flex; gap: .25rem; flex-wrap: wrap; justify-content: center; }
  .controls button { background: var(--surface); }
  .message { display: grid; justify-items: center; gap: .25rem; padding: .2rem; font-size: var(--text-small); text-align: center; overflow-wrap: anywhere; }
</style>
