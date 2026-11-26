<script lang="ts">
  let { label, value, min, max, step = .01, integer = false, unit = "", reset, compact = false, showLabel = !compact, range, read, onreset, onchange }: {
    label: string; value: number; min: number; max: number; step?: number; integer?: boolean; unit?: string;
    reset?: number; compact?: boolean; showLabel?: boolean; range?: [number, number]; read?: () => number | undefined;
    onreset?: () => void; onchange: (value: number) => void;
  } = $props();

  const fraction = (v: number) => Math.max(0, Math.min(1, (v - min) / (max - min || 1)));
  function point(radius: number, progress: number) {
    const angle = (135 + 270 * progress) * Math.PI / 180;
    return { x: 22 + radius * Math.cos(angle), y: 22 + radius * Math.sin(angle) };
  }
  function arc(radius: number, start: number, end: number) {
    const a = point(radius, start), b = point(radius, end);
    return `M ${a.x} ${a.y} A ${radius} ${radius} 0 ${end - start > 2 / 3 ? 1 : 0} 1 ${b.x} ${b.y}`;
  }

  const display = $derived(String(Number(value.toPrecision(6))) + (unit ? " " + unit : ""));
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

  const limit = (v: number) => Math.max(min, Math.min(max, Number((integer ? Math.round(v) : v).toPrecision(12))));
  const increment = (fine: boolean) => integer ? Math.max(1, step) : step / (fine ? 10 : 1);
  function restore() { if (onreset) onreset(); else onchange(limit(reset ?? (min + max) / 2)); }
  function keydown(event: KeyboardEvent) {
    const amount = increment(event.shiftKey);
    switch (event.key) {
      case "ArrowRight": case "ArrowUp": onchange(limit(value + amount)); break;
      case "ArrowLeft": case "ArrowDown": onchange(limit(value - amount)); break;
      case "PageUp": onchange(limit(value + 10 * amount)); break;
      case "PageDown": onchange(limit(value - 10 * amount)); break;
      case "Home": onchange(min); break;
      case "End": onchange(max); break;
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
    hand = { id: event.pointerId, y: event.clientY, start: value };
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

<span class="knob nodrag nowheel" class:compact tabindex="0" role="slider" aria-label={label}
  aria-valuemin={min} aria-valuemax={max} aria-valuenow={value} aria-valuetext={display}
  title={label + " · " + display + " · Drag up or down. Shift for fine steps. Double-click or Delete to reset."}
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
