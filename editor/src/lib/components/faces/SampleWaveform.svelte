<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { contentUrl } from "@engine/content/game-config";
  import type { SampleWaveformDisplay } from "@shared/types/sound";
  import { loadSamplePeaks, sampleEnvelope, sampleWindow, waveformBars, type SamplePeaks, type SampleWindow } from "./sample-waveform.js";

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
    let ink = "", paper = "", muted = "", signal = "";
    // The full face reserves a baseline for its two time labels.
    const plotBottom = () => height - (compact ? 3 : 14);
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
      if (live) {
        ctx.globalAlpha = .09;
        ctx.fillRect(start, 0, end - start, plotBottom());
      }
      ctx.globalAlpha = live ? 1 : .7;
      // Keep the authored handles visible at the bottom when the modulation crosses them.
      const top = live ? 2.5 : 4.5, bottom = plotBottom() - (live ? 2 : 0);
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
      // Endpoint brackets distinguish the authored and live windows from the playback cursor.
      const inward = Math.sign(end - start);
      ctx.fillRect(start, bottom - .5, inward * 3, 1);
      ctx.fillRect(end, bottom - .5, -inward * 3, 1);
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
        foreground.fillStyle = paper;
        foreground.fillRect(head - 1, 0, 3, plotBottom());
        foreground.fillStyle = ink;
        foreground.fillRect(head, 0, 1.5, plotBottom());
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
      signal = style.getPropertyValue("--signal-control").trim(); paper = style.getPropertyValue("--surface").trim();
      const bottom = plotBottom(), middle = Math.round((bottom + 4) / 2);
      const amplitude = Math.max(1, (bottom - 8) / 2);
      background.fillStyle = style.getPropertyValue("--line").trim();
      background.fillRect(0, middle, width, 1);
      if (!compact) {
        for (let i = 0; i <= 4; i++) {
          background.fillRect(Math.round(i * (width - 1) / 4), bottom + 1, 1, i % 2 === 0 ? 3 : 2);
        }
      }
      background.fillStyle = muted;
      for (const bar of waveformBars(data, width, compact)) {
        const top = Math.round(middle - bar.high * amplitude);
        const foot = Math.round(middle - bar.low * amplitude);
        background.fillRect(bar.x, top, bar.width, Math.max(1, foot - top));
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
  .sample-waveform { position: relative; width: 100%; min-width: 0; color: var(--text); }
  .plot { position: relative; height: 3.5rem; background: var(--surface); border-block: 1px solid var(--line); box-sizing: border-box; overflow: hidden; }
  canvas { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
  .times { position: absolute; inset: auto .2rem .1rem; display: flex; justify-content: space-between; color: var(--muted); font: .625rem/1 ui-monospace, monospace; font-variant-numeric: tabular-nums; pointer-events: none; }
  .status { position: absolute; inset: 0; display: grid; place-content: center; color: var(--muted); font-size: var(--text-small); }
  .compact, .compact .plot { height: 100%; }
  .compact .status { white-space: nowrap; overflow: hidden; }
</style>
