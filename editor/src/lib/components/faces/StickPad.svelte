<script lang="ts" module>
  export interface StickPosition { x: number; y: number }
</script>

<script lang="ts">
  import { onMount, untrack } from "svelte";

  let { x, y, disabled, read, change }: StickPosition & {
    disabled: boolean;
    read?: (axis: keyof StickPosition) => number | undefined;
    change: (position: StickPosition) => void;
  } = $props();

  let pad: HTMLButtonElement;
  let visible = $state(false);
  let liveX = $state<number>();
  let liveY = $state<number>();
  const shownX = $derived(liveX ?? x);
  const shownY = $derived(liveY ?? y);

  onMount(() => {
    let intersecting = false;
    const sync = () => { visible = intersecting && !document.hidden; };
    const observer = new IntersectionObserver(([entry]) => { intersecting = entry.isIntersecting; sync(); });
    observer.observe(pad);
    document.addEventListener("visibilitychange", sync);
    return () => { observer.disconnect(); document.removeEventListener("visibilitychange", sync); };
  });

  function effective(value: number | undefined) {
    return value !== undefined && Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : undefined;
  }

  $effect(() => {
    const sample = read;
    if (!visible || disabled || !sample) {
      liveX = liveY = undefined;
      return;
    }
    const update = () => {
      liveX = effective(sample("x"));
      liveY = effective(sample("y"));
    };
    untrack(update);
    const timer = window.setInterval(update, 80);
    return () => window.clearInterval(timer);
  });

  const limit = (value: number) => Math.max(-1, Math.min(1, Number(value.toFixed(6))));
  let hand: { id: number; last?: StickPosition } | undefined;

  function place(event: PointerEvent) {
    if (hand?.id !== event.pointerId) return;
    const rect = (event.currentTarget as HTMLButtonElement).getBoundingClientRect();
    if (disabled || !rect.width || !rect.height) return;
    const point = {
      x: limit(2 * (event.clientX - rect.left) / rect.width - 1),
      y: limit(1 - 2 * (event.clientY - rect.top) / rect.height),
    };
    if (point.x === hand.last?.x && point.y === hand.last?.y) return;
    hand.last = point;
    change(point);
  }

  function down(event: PointerEvent) {
    if (disabled || event.button !== 0 || hand) return;
    const pad = event.currentTarget as HTMLButtonElement;
    pad.focus({ preventScroll: true });
    pad.setPointerCapture(event.pointerId);
    hand = { id: event.pointerId };
    event.stopPropagation();
    event.preventDefault();
    place(event);
  }

  function release(event: PointerEvent) {
    if (hand?.id !== event.pointerId) return;
    if (event.type === "pointerup") place(event);
    hand = undefined;
    const pad = event.currentTarget as HTMLButtonElement;
    if (pad.hasPointerCapture(event.pointerId)) pad.releasePointerCapture(event.pointerId);
  }

  function keydown(event: KeyboardEvent) {
    if (event.key === "Delete" || event.key === "Backspace") event.stopPropagation();
    if (disabled || event.altKey || event.ctrlKey || event.metaKey) return;
    const step = event.shiftKey ? .01 : .1;
    let point: StickPosition;
    switch (event.key) {
      case "ArrowLeft": point = { x: limit(x - step), y }; break;
      case "ArrowRight": point = { x: limit(x + step), y }; break;
      case "ArrowUp": point = { x, y: limit(y + step) }; break;
      case "ArrowDown": point = { x, y: limit(y - step) }; break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
    change(point);
  }
</script>

<button bind:this={pad} type="button" class="xy-pad nodrag nopan nowheel nokey" {disabled} aria-label="XY pad"
  title="X {shownX}, Y {shownY}. Click or drag to set the base values. Arrow keys adjust, Shift for fine steps. Enter or Space centers the base."
  onpointerdown={down} onpointermove={place} onpointerup={release} onpointercancel={release} onlostpointercapture={release}
  onkeydown={keydown}
  onclickcapture={event => { event.stopPropagation(); if (!disabled && event.detail === 0) change({ x: 0, y: 0 }); }}
  ondblclickcapture={event => event.stopPropagation()}>
  <span class="xy-dot" aria-hidden="true" style:left="{(shownX + 1) * 50}%" style:top="{(1 - shownY) * 50}%"></span>
</button>

<style>
  .xy-pad {
    position: relative; display: block; box-sizing: border-box; inline-size: 2.5rem; block-size: 2.5rem; padding: 0;
    border: 1px solid var(--line); border-radius: .25rem; background: var(--surface); color: var(--text);
    cursor: crosshair; touch-action: none; user-select: none;
  }
  .xy-pad:disabled { cursor: default; }
  .xy-pad:focus-visible { outline: 2px solid var(--text); outline-offset: 1px; }
  .xy-pad::before, .xy-pad::after { content: ""; position: absolute; background: var(--muted); opacity: .55; pointer-events: none; }
  .xy-pad::before { inset: 50% 0 auto; block-size: 1px; }
  .xy-pad::after { inset: 0 auto 0 50%; inline-size: 1px; }
  .xy-dot {
    position: absolute; z-index: 1; inline-size: .5rem; block-size: .5rem; box-sizing: border-box;
    transform: translate(-50%, -50%); border: 1px solid var(--text); border-radius: 50%; background: var(--signal-control);
    pointer-events: none;
  }
</style>
