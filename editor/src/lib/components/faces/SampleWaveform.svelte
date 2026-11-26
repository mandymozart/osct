<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { contentUrl } from "@engine/content/game-config";
  import type { SampleWaveformDisplay } from "@shared/types/sound";
  import { loadSamplePeaks, sampleEnvelope, sampleWindow, type SamplePeaks, type SampleWindow } from "./sample-waveform.js";

  let { src, display, base, read, compact = false }: {
    src?: string;
    display: SampleWaveformDisplay;
    base: (key: string) => number | undefined;
    read: (key: string) => number | undefined;
    compact?: boolean;
  } = $props();

  let host: HTMLDivElement;
  let trace: HTMLCanvasElement;
  let overlay: HTMLCanvasElement;
  let visible = $state(false);
  let sample = $state.raw<SamplePeaks>();
  let error = $state(false);

  onMount(() => {
    let intersecting = false;
    const sync = () => { visible = intersecting && !document.hidden; };
    const observer = new IntersectionObserver(([entry]) => { intersecting = entry.isIntersecting; sync(); });
    observer.observe(host);
    document.addEventListener("visibilitychange", sync);
    return () => { observer.disconnect(); document.removeEventListener("visibilitychange", sync); };
  });

  $effect(() => {
    const url = src && contentUrl(src);
    sample = undefined;
    error = false;
    if (!url || !visible) return;
    const entry = loadSamplePeaks(url);
    let current = true;
    entry.ready.then(result => { if (current) sample = result; }, () => { if (current) error = true; });
    return () => { current = false; entry.release(); };
  });

  $effect(() => {
    const data = sample;
    if (!data || !visible) return;
    const background = trace.getContext("2d"), foreground = overlay.getContext("2d");
    if (!background || !foreground) return;
    let width = 0, height = 0, previous = "";
    let ink = "", muted = "", signal = "";
    const field = (name: string | undefined, live: boolean) => {
      if (!name) return;
      const value = (live ? read(name) : undefined) ?? base(name);
      return Number.isFinite(value) ? value : undefined;
    };
    const region = (live: boolean) => {
      const window = sampleWindow(data, {
        start: field(display.start, live), length: field(display.length, live), attack: field(display.attack, live),
        release: field(display.release, live), pitch: field(display.pitch, live), reverse: field(display.reverse, true),
      });
      const pixel = (fraction: number) => Math.round(fraction * (width - 1)) + .5;
      return { start: pixel(window.start), attackEnd: pixel(window.attackEnd), releaseStart: pixel(window.releaseStart), releaseEnd: pixel(window.releaseEnd), end: pixel(window.end) };
    };
    const paintRegion = (range: SampleWindow, color: string, live: boolean) => {
      const ctx = foreground;
      const { start, attackEnd, releaseStart, end } = range;
      ctx.fillStyle = ctx.strokeStyle = color;
      ctx.globalAlpha = live ? .12 : .08;
      ctx.fillRect(start, 0, end - start, height);
      ctx.globalAlpha = live ? .95 : .65;
      // Keep the authored handles visible at the bottom when the modulation crosses them.
      const top = live ? 2 : 5, bottom = height - top;
      ctx.beginPath(); ctx.moveTo(start, bottom);
      let cursor = start;
      const lineTo = (x: number) => ctx.lineTo(x, bottom - (bottom - top) * sampleEnvelope(range, x));
      const curveTo = (to: number) => {
        const steps = Math.min(24, Math.ceil(Math.abs(to - cursor)));
        for (let i = 1; i <= steps; i++) lineTo(cursor + (to - cursor) * i / steps);
        cursor = to;
      };
      lineTo(start);
      // After two attack lengths the level is above 99.7%. The sustain needs only one segment.
      curveTo(start + Math.sign(end - start) * Math.min(2 * Math.abs(attackEnd - start), Math.abs(releaseStart - start)));
      lineTo(releaseStart); cursor = releaseStart;
      curveTo(end);
      ctx.lineTo(end, bottom); ctx.stroke();
      ctx.fillRect(start - .5, bottom - 3, 1, 5); ctx.fillRect(end - .5, bottom - 3, 1, 5);
      ctx.globalAlpha = 1;
    };
    const paintLive = () => {
      if (!width || !height) return;
      const authored = region(false), live = region(true);
      const position = display.playhead && read(display.playhead);
      const head = typeof position === "number" && position >= 0 && position <= 1 ? Math.round(position * (width - 1)) : -1;
      const a = Object.values(authored).join(","), b = Object.values(live).join(",");
      const next = a + "|" + b + "|" + head;
      if (next === previous) return;
      previous = next;
      foreground.clearRect(0, 0, width, height);
      if (display.start || display.length || display.attack || display.release) {
        paintRegion(authored, ink, false);
        if (a !== b) paintRegion(live, signal, true);
      }
      if (head >= 0) {
        foreground.fillStyle = ink;
        foreground.fillRect(head, 0, 1.5, height);
        foreground.beginPath(); foreground.moveTo(head - 3, 0);
        foreground.lineTo(head + 4, 0); foreground.lineTo(head + .5, 5); foreground.fill();
      }
    };
    const paintTrace = () => {
      width = trace.clientWidth; height = trace.clientHeight;
      if (!width || !height) return;
      const dpr = Math.min(devicePixelRatio || 1, 2);
      for (const canvas of [trace, overlay]) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      }
      background.setTransform(dpr, 0, 0, dpr, 0, 0);
      foreground.setTransform(dpr, 0, 0, dpr, 0, 0);
      const style = getComputedStyle(host);
      ink = style.getPropertyValue("--text").trim(); muted = style.getPropertyValue("--muted").trim();
      signal = style.getPropertyValue("--signal-control").trim();
      background.fillStyle = style.getPropertyValue("--line").trim();
      background.fillRect(0, height / 2, width, 1);
      background.fillStyle = muted;
      const n = data.low.length, amplitude = Math.max(1, height / 2 - 5);
      for (let x = 0; x < width; x++) {
        const from = Math.floor(x * n / width), to = Math.max(from + 1, Math.floor((x + 1) * n / width));
        let low = data.low[from], high = data.high[from];
        for (let i = from + 1; i < to; i++) { low = Math.min(low, data.low[i]); high = Math.max(high, data.high[i]); }
        background.fillRect(x, height / 2 - high * amplitude, 1, Math.max(1, (high - low) * amplitude));
      }
      previous = "";
      paintLive();
    };
    untrack(paintTrace);
    const resize = new ResizeObserver(paintTrace);
    resize.observe(trace);
    const scheme = matchMedia("(prefers-color-scheme: dark)");
    scheme.addEventListener("change", paintTrace);
    const theme = new MutationObserver(paintTrace);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-scheme"] });
    const timer = window.setInterval(paintLive, 1000 / 30);
    return () => { clearInterval(timer); resize.disconnect(); theme.disconnect(); scheme.removeEventListener("change", paintTrace); };
  });
</script>

<div bind:this={host} class="sample-waveform" class:compact role="img"
  aria-label={sample ? `Sample waveform, ${sample.duration.toFixed(2)} seconds` : "Sample waveform"}
  title="Sample waveform · the outline shows the selected region and fades, green follows modulation, and the cursor tracks playback">
  <div class="plot">
    <canvas bind:this={trace} aria-hidden="true" hidden={!sample}></canvas>
    <canvas bind:this={overlay} aria-hidden="true" hidden={!sample}></canvas>
    {#if !sample}<span class="status">{!src ? "No sample selected" : error ? "Waveform unavailable" : "Loading waveform…"}</span>{/if}
  </div>
  {#if !compact && sample}<div class="times"><span>0 s</span><span>{Number(sample.duration.toFixed(2))} s</span></div>{/if}
</div>

<style>
  .sample-waveform { width: 100%; min-width: 0; color: var(--text); }
  .plot { position: relative; height: 4.5rem; background: var(--surface-head); box-shadow: inset 0 0 0 1px var(--line); overflow: hidden; }
  canvas { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
  .times { display: flex; justify-content: space-between; color: var(--muted); font-size: var(--text-small); font-variant-numeric: tabular-nums; }
  .status { position: absolute; inset: 0; display: grid; place-content: center; color: var(--muted); font-size: var(--text-small); }
  .compact, .compact .plot { height: 100%; }
  .compact .status { white-space: nowrap; overflow: hidden; }
</style>
