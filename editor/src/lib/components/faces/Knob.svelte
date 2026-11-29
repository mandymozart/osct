<script lang="ts">
  import { contentUrl } from "@engine/content/game-config";
  import type { AssetKnobBinding } from "#lib/logic/sound-face.js";
  import { loadSamplePeaks } from "./sample-waveform.js";

  let { label, value, min: declaredMin, max: declaredMax, step = .01, integer = false, unit: declaredUnit = "", asset, reset, compact = false, showLabel = !compact, range, read, format, onreset, onchange }: {
    asset?: AssetKnobBinding; label: string; value: number; min: number; max: number; step?: number; integer?: boolean; unit?: string;
    reset?: number; compact?: boolean; showLabel?: boolean; range?: [number, number]; read?: () => number | undefined;
    onreset?: () => void; onchange: (value: number) => void;
    /** How the value reads instead of the number and unit (a bus gain in dB, #435) */
    format?: (value: number) => string;
  } = $props();

  let element: HTMLElement;
  let duration = $state<number>();
  const source = $derived(asset?.src);
  $effect(() => {
    duration = undefined;
    if (!source || !element) return;
    const url = contentUrl(source);
    let entry: ReturnType<typeof loadSamplePeaks> | undefined;
    let current = true;
    const observer = new IntersectionObserver(([visibility]) => {
      if (!current || !visibility.isIntersecting || entry) return;
      entry = loadSamplePeaks(url);
      entry.ready.then(sample => {
        if (current && Number.isFinite(sample.duration) && sample.duration > 0) duration = sample.duration;
      }, () => {}); // Without duration the knob retains its declared units and bounds.
      observer.disconnect();
    });
    observer.observe(element);
    return () => { current = false; observer.disconnect(); entry?.release(); };
  });
  // Keep parameter values, wire ranges and live readings in native units until drawing the dial.
  const secondsPerUnit = $derived(asset?.role === "start" && duration ? duration : 1);
  const max = $derived(asset?.role === "length" && duration ? Math.min(declaredMax, duration) : declaredMax);
  const min = $derived(Math.min(declaredMin, max));
  const shown = $derived(duration && asset ? Math.max(min, Math.min(max, value)) : value);
  const unit = $derived(duration && asset ? "s" : declaredUnit);
  const fineStep = $derived(duration && asset
    ? Math.min(.01, 10 ** Math.floor(Math.log10((max - min) * secondsPerUnit / 50 || .01))) / secondsPerUnit : step);
  const fraction = (v: number) => Math.max(0, Math.min(1, (v - min) / (max - min || 1)));
  function point(radius: number, progress: number) {
    const angle = (135 + 270 * progress) * Math.PI / 180;
    return { x: 22 + radius * Math.cos(angle), y: 22 + radius * Math.sin(angle) };
  }
  function arc(radius: number, start: number, end: number) {
    const a = point(radius, start), b = point(radius, end);
    return `M ${a.x} ${a.y} A ${radius} ${radius} 0 ${end - start > 2 / 3 ? 1 : 0} 1 ${b.x} ${b.y}`;
  }

  const display = $derived(format ? format(shown) : String(Number((shown * secondsPerUnit).toPrecision(6))) + (unit ? " " + unit : ""));
  let live = $state<number>();
  $effect(() => {
    const sample = read;
    live = undefined;
    if (!range || !sample) return;
    const update = () => { live = sample(); };
    update();
    const timer = window.setInterval(update, 80);
    return () => window.clearInterval(timer);
  });
  const dot = $derived(live !== undefined && Number.isFinite(live) ? point(20, fraction(live)) : undefined);

  const limit = (v: number, ceiling = max) => Math.max(declaredMin, Math.min(ceiling, Number((integer ? Math.round(v) : v).toPrecision(12))));
  const increment = (fine: boolean) => integer ? Math.max(1, fineStep) : fineStep / (fine ? 10 : 1);
  function restore() { if (onreset) onreset(); else onchange(limit(reset ?? (min + max) / 2, declaredMax)); }
  function keydown(event: KeyboardEvent) {
    const amount = increment(event.shiftKey);
    switch (event.key) {
      case "ArrowRight": case "ArrowUp": onchange(limit(shown + amount)); break;
      case "ArrowLeft": case "ArrowDown": onchange(limit(shown - amount)); break;
      case "PageUp": onchange(limit(shown + 10 * amount)); break;
      case "PageDown": onchange(limit(shown - 10 * amount)); break;
      case "Home": onchange(limit(min)); break;
      case "End": onchange(limit(max)); break;
      case "Delete": case "Backspace": restore(); break;
      default: return;
    }
    event.stopPropagation();
    event.preventDefault();
  }

  let hand: { id: number; y: number; start: number } | undefined;
  function down(event: PointerEvent) {
    if (event.button !== 0 || hand) return;
    const control = event.currentTarget as HTMLElement;
    control.focus();
    control.setPointerCapture(event.pointerId);
    hand = { id: event.pointerId, y: event.clientY, start: shown };
    event.stopPropagation();
    event.preventDefault();
  }
  function move(event: PointerEvent) {
    if (hand?.id !== event.pointerId) return;
    const travel = (hand.y - event.clientY) * (max - min) / (event.shiftKey ? 600 : 150);
    const quantum = increment(event.shiftKey);
    onchange(limit(hand.start + Math.round(travel / quantum) * quantum));
    event.stopPropagation();
  }
  function release(event: PointerEvent) {
    if (hand?.id === event.pointerId) hand = undefined;
  }
</script>

<span bind:this={element} class="knob nodrag nowheel" class:compact tabindex="0" role="slider" aria-label={label}
  aria-valuemin={min * secondsPerUnit} aria-valuemax={max * secondsPerUnit} aria-valuenow={shown * secondsPerUnit} aria-valuetext={display}
  title={label + " · " + display + (shown !== value ? " · Authored: " + value + " " + declaredUnit : "") + " · Drag up or down. Shift for fine steps. Double-click or Delete to reset."}
  onkeydown={keydown} onpointerdown={down} onpointermove={move} onpointerup={release}
  onpointercancel={release} onlostpointercapture={release}
  onclickcapture={e => e.stopPropagation()} ondblclickcapture={e => { e.stopPropagation(); restore(); }}>
  <svg viewBox="-6 -6 56 56" aria-hidden="true">
    <path class="rail" d={arc(15, 0, 1)} />
    <path class="value-arc" d={arc(15, 0, fraction(value))} />
    {#if range}
      <path class="modulation" d={arc(20, fraction(range[0]), fraction(range[1]))} />
      {#if dot}<circle class="live-dot" r="2.8" cx={dot.x} cy={dot.y} />{/if}
    {/if}
  </svg>
  <span class="caption"><b>{display}</b>{#if showLabel}<small>{label}</small>{/if}</span>
</span>

<style>
  .knob { display: inline-flex; flex-direction: column; align-items: center; max-width: 100%; color: var(--text); cursor: ns-resize; touch-action: none; user-select: none; border-radius: .25rem; }
  .knob:focus-visible { outline: 2px solid var(--text); outline-offset: 1px; }
  svg { display: block; flex: none; width: 44px; height: 44px; }
  path { fill: none; stroke-linecap: round; stroke-width: 3.5; }
  .rail { stroke: color-mix(in srgb, var(--muted) 55%, var(--surface)); }
  .value-arc { stroke: var(--text); }
  .modulation { stroke: var(--signal-control); stroke-width: 2; }
  .live-dot { fill: var(--signal-control); }
  .caption { display: flex; flex-direction: column; align-items: center; line-height: 1.2; }
  b { font-size: .75rem; font-variant-numeric: tabular-nums; }
  small { font-size: .6875rem; color: var(--muted); overflow-wrap: anywhere; }
  .compact { flex-direction: row; vertical-align: middle; }
  .compact svg { width: 24px; height: 24px; }
  .compact small { font-size: .625rem; }
  .compact .caption { align-items: flex-start; line-height: 1.05; }
  .compact b { font-size: .625rem; white-space: nowrap; }
</style>
