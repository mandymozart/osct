<script lang="ts">
  import type { Asset } from "#lib/api.js";
  import { getContext } from "svelte";
  import { waveformBars, type SamplePeaks } from "#lib/components/faces/sample-waveform.js";
  import Icon, { type IconName } from "#lib/components/Icon.svelte";
  import ModelPreview from "./ModelPreview.svelte";
  import { audioDelivery, createLibraryPreviews, LIBRARY_PREVIEWS, previewRevision, type LibraryPreviews } from "./library-preview.js";

  /** Shared by tiles, rows and the selected drawer. Start media work near the viewport. */
  let { asset, square = false, controls = true, detail = false, compact = false }: {
    asset: Asset; square?: boolean; controls?: boolean; detail?: boolean; compact?: boolean;
  } = $props();
  const getPreviews = getContext<() => LibraryPreviews>(LIBRARY_PREVIEWS)
    ?? (() => createLibraryPreviews(() => ({ urls: new Set(), revision: "" })));

  const ICONS: Record<string, IconName> = { glb: "model", gltf: "model", video: "video", image: "image", audio: "layers", subtitles: "type" };
  let loaded = $state(false);
  let failed = $state(false);
  let visible = $state(false);
  let pinned = $state(false);
  let box = $state<HTMLElement>();
  let video = $state<HTMLVideoElement>();
  let peaks = $state<SamplePeaks>();
  let extra = $state<string>();
  let retry = $state(0);
  const waveWidth = $derived(compact ? 57 : detail ? 284 : 116);
  const bars = $derived(peaks ? waveformBars(peaks, waveWidth, !detail) : []);

  $effect(() => {
    const { kind, url } = asset;
    if (!visible || (kind !== "subtitles" && kind !== "hdri" && kind !== "shader")) return;
    const controller = new AbortController();
    const { signal } = controller;
    failed = false;
    extra = undefined;
    void getPreviews().media(signal, async () => {
      const { hdrPoster, subtitleExcerpt, textPreview } = await import("./media-preview.js");
      if (kind === "hdri") return hdrPoster(url, signal);
      const text = await textPreview(url, signal);
      return kind === "subtitles" ? subtitleExcerpt(text) : text.trim().slice(0, 240);
    }).then(value => {
      if (signal.aborted) return;
      extra = value;
      failed = !value;
    }, () => { if (!signal.aborted) failed = true; });
    return () => controller.abort();
  });

  $effect(() => {
    if (!box || asset.kind === "image") return;
    if (typeof IntersectionObserver === "undefined") {
      visible = true;
      return;
    }
    const observer = new IntersectionObserver(entries => {
      visible = entries.some(entry => entry.isIntersecting);
    }, { rootMargin: "200px" });
    observer.observe(box);
    return () => observer.disconnect();
  });

  $effect(() => {
    if (asset.kind !== "audio" || !visible) return;
    void retry;
    failed = false;
    peaks = undefined;
    const url = audioDelivery(asset);
    if (!url) {
      failed = true;
      return;
    }
    const previews = getPreviews();
    const request = previews.peaks(url, JSON.stringify([previewRevision(asset), url, asset.imported ? previews.inventory().revision : null]));
    let live = true;
    void request.ready.then(
      value => { if (live) peaks = value; },
      () => { if (live) failed = true; },
    );
    return () => {
      live = false;
      request.release();
    };
  });

  $effect(() => {
    const media = video;
    if (!media) return;
    return () => {
      pinned = false;
      media.pause();
      media.removeAttribute("src");
      media.load();
    };
  });

  const play = () => void video?.play().catch(() => {});
  const stop = () => {
    if (!video || pinned) return;
    video.pause();
    video.currentTime = 0.1;
  };
  const toggle = () => {
    pinned = !pinned;
    if (pinned) play();
    else stop();
  };
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="thumb" class:square class:compact bind:this={box} onmouseenter={asset.kind === "video" ? play : undefined} onmouseleave={asset.kind === "video" ? stop : undefined} class:pending={(asset.kind === "image" || asset.kind === "video") && !loaded && !failed}>
  {#if asset.kind === "image" && !failed}
    <img src={asset.url} alt="" draggable="false" loading="lazy" decoding="async" class:loaded onload={() => (loaded = true)} onerror={() => (failed = true)} />
  {:else if asset.kind === "video" && !failed}
    {#if visible}
      <!-- svelte-ignore a11y_media_has_caption -->
      <video bind:this={video} src={`${asset.url}#t=0.1`} draggable="false" preload="metadata" muted playsinline loop class:loaded
        onloadeddata={() => (loaded = true)} onerror={() => (failed = true)}></video>
      {#if controls}<button type="button" class="play" class:on={pinned} aria-pressed={pinned} title={pinned ? "Stop" : "Play (muted)"} onclick={toggle}>
        <Icon name={pinned ? "pause" : "play"} size="0.9em" />
      </button>{/if}
    {/if}
  {:else if asset.kind === "audio" && peaks && !failed}
    <svg class="wave" viewBox="0 0 {waveWidth} 60" preserveAspectRatio="none" role="img" aria-label="Audio waveform">
      <path class="axis" d="M0,30 H{waveWidth}" />
      {#each bars as bar (bar.x)}
        <rect x={bar.x} y={30 - bar.high * 28} width={bar.width} height={Math.max(1, (bar.high - bar.low) * 28)} />
      {/each}
    </svg>
  {:else if asset.kind === "glb" || asset.kind === "gltf"}
    {#if detail || visible}
      <ModelPreview {asset} {detail} active={visible} previews={getPreviews()} />
    {/if}
  {:else if asset.kind === "hdri" && extra}
    <img src={extra} class="loaded" alt="Tone-mapped HDR panorama" draggable="false" />
  {:else if (asset.kind === "subtitles" || asset.kind === "shader") && extra && !compact}
    <pre class="excerpt" aria-label={asset.kind === "subtitles" ? "Subtitle cue" : "Shader source excerpt"}>{extra}</pre>
  {:else}
    <div class="fallback" title={failed ? "Preview unavailable" : asset.kind}>
      <Icon name={ICONS[asset.kind] ?? "layers"} size={compact ? "1em" : "1.75em"} stroke={1.5} />
      {#if !compact && failed}
        <span>{asset.kind === "audio" ? "Waveform unavailable" : "Preview unavailable"}</span>
        {#if detail && asset.kind === "audio"}<button class="pill" type="button" onclick={() => retry++}>Retry waveform</button>{/if}
      {/if}
    </div>
  {/if}
</div>

<style>
  .thumb.compact { height: 2rem; aspect-ratio: auto; }
  .fallback { display: grid; justify-items: center; gap: .3rem; text-align: center; font-size: var(--text-small); }
  .wave { width: 94%; height: 70%; fill: var(--text); }
  .axis { stroke: currentColor; stroke-width: 1; opacity: .4; }
  .excerpt { width: 100%; margin: 0; padding: 1.45rem .4rem; font: var(--text-small) monospace; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 100%; overflow: hidden; }
  .thumb { position: relative; display: flex; align-items: center; justify-content: center; aspect-ratio: 4 / 3; background: var(--surface-head); border-radius: var(--control-radius); overflow: hidden; color: var(--muted); }
  .thumb.square { aspect-ratio: 1; background: var(--control-background); }
  .thumb img, .thumb video { width: 100%; height: 100%; object-fit: contain; opacity: 0; transition: opacity .2s; }
  .thumb img.loaded, .thumb video.loaded { opacity: 1; }
  .thumb.pending::before { content: ""; position: absolute; inset: 0; background: linear-gradient(90deg, transparent, var(--hover-background), transparent); transform: translateX(-100%); animation: sweep 1.2s ease-in-out infinite; }
  @keyframes sweep { to { transform: translateX(100%); } }
  @media (prefers-reduced-motion: reduce) { .thumb.pending::before { animation: none; transform: none; background: var(--hover-background); } }
  .play { position: absolute; right: .25rem; bottom: .25rem; display: inline-flex; align-items: center; justify-content: center; width: 1.5rem; height: 1.5rem; padding: 0; border: 1px solid var(--line); border-radius: var(--control-radius); background: var(--surface); color: var(--text); opacity: .85; }
  .play.on { background: var(--pressed-background); color: var(--pressed-color); }
  @media (pointer: coarse) { .play { width: var(--control-height); height: var(--control-height); } }
</style>
