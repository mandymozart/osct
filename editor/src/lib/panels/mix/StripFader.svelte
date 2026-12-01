<script lang="ts">
  import { FLOOR_DB, TOP_DB, formatDb, gainDb, meterPosition } from "@engine/audio/meters";
  import { gainFromDb } from "#lib/logic/mix.js";

  /**
   * A strip's fader (#435, M5, M13 option b – Ableton's form): a triangle on the meter itself, no track of its own. The
   * bars and the column beside them are the handle; the triangle's tip points at the bus's `gain` on the meter's own
   * scale from a gutter right of the bars. It stops at the 0 dB mark (a bus never boosts) while the meter runs on to +3. A
   * drag moves it from where it is (Shift: fine), a double click sets 0 dB, the arrows step 0.5 dB (Page 6 dB), Home is
   * 0 dB, End is silence. While a wire owns the gain (M12) the gutter carries the Inspector knob's identity
   * (`faces/Knob.svelte`): a 2px control-green line over the wire's range (`range`, from `soundRanges`) and a filled
   * control-green marker where the wire has it now (`live`) – nothing driven is drawn over the bars, whose green is the
   * meter's (design review, 2026-11-29). It sits inside the meter section (`StripMeter`), so its top and bottom are the bars'.
   */
  let { gain, live, range, label, disabled = false, quiet = false, oninput, onchange }: {
    /** The authored gain, linear */
    gain: number;
    /** Where a wire has the gain now (linear), when one owns it */
    live?: number;
    /** The gains the wires can reach (linear, low and high), when one owns it */
    range?: readonly [number, number];
    label: string;
    disabled?: boolean;
    /** Not heard (muted, outside the solo): the triangle greys, the value stays */
    quiet?: boolean;
    oninput: (gain: number) => void;
    onchange: (gain: number) => void;
  } = $props();

  const at = (linear: number) => (1 - meterPosition(Math.max(FLOOR_DB, Math.min(0, gainDb(linear))))) * 100;
  const capTop = $derived(at(gain));
  const liveTop = $derived(live === undefined ? undefined : at(live));
  const rangeTops = $derived(range ? [at(Math.max(range[0], range[1])), at(Math.min(range[0], range[1]))] as const : undefined);
  const db = $derived(gainDb(gain));
  const stopTop = at(1);
  let track = $state<HTMLElement>();
  let dragging = $state(false);
  let press: { id: number; y: number; start: number; moved: boolean } | null = null;

  const toGain = (value: number) => value <= FLOOR_DB ? 0 : gainFromDb(Math.min(0, value));
  const down = (e: PointerEvent) => {
    if (disabled || e.button !== 0) return;
    e.stopPropagation();
    press = { id: e.pointerId, y: e.clientY, start: Number.isFinite(db) ? Math.max(FLOOR_DB, db) : FLOOR_DB, moved: false };
    dragging = true;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  };
  const move = (e: PointerEvent) => {
    if (!press || press.id !== e.pointerId || !track) return;
    const height = track.getBoundingClientRect().height || 1;
    const perPx = (TOP_DB - FLOOR_DB) / height * (e.shiftKey ? .1 : 1);
    const next = toGain(press.start - (e.clientY - press.y) * perPx);
    press.moved = true;
    if (next !== gain) oninput(next);
  };
  const up = (e: PointerEvent) => {
    if (!press || press.id !== e.pointerId) return;
    const moved = press.moved;
    press = null;
    dragging = false;
    if (moved) onchange(gain);
  };
  const key = (e: KeyboardEvent) => {
    if (disabled) return;
    const from = Number.isFinite(db) ? db : FLOOR_DB;
    const step = e.key === "ArrowUp" ? .5 : e.key === "ArrowDown" ? -.5 : e.key === "PageUp" ? 6 : e.key === "PageDown" ? -6 : 0;
    const next = step ? toGain(from + step) : e.key === "Home" ? 1 : e.key === "End" ? 0 : undefined;
    if (next === undefined) return;
    e.preventDefault();
    oninput(next);
    onchange(next);
  };
</script>


<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div class="fader" class:disabled class:quiet class:dragging bind:this={track} role="slider" tabindex={disabled ? -1 : 0} aria-label={label} aria-orientation="vertical"
  aria-valuemin={FLOOR_DB} aria-valuemax={0} aria-valuenow={Number.isFinite(db) ? +db.toFixed(1) : FLOOR_DB} aria-valuetext="{formatDb(db)} dB"
  aria-disabled={disabled} onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} onkeydown={key}
  onclick={e => e.stopPropagation()} ondblclick={e => { e.stopPropagation(); if (!disabled) { oninput(1); onchange(1); } }}
  data-help-name="Fader" data-help="The bus's gain, on the meter itself (as in Ableton): drag the triangle or the meter (Shift: fine), the arrow keys step 0.5 dB, Page 6 dB, Home is 0 dB, End is silence; a double click sets 0 dB. It stops at the 0 dB mark – a bus never boosts – while the meter runs on to +3. While a wire owns the gain, the green line beside the triangle is the range the wire can move it through and the green marker is where it has it now, as on the gain knob; the triangle stays the authored value.">
  <i class="above" style:height="{stopTop}%"></i>
  <i class="stop" style:top="{stopTop}%"></i>
  {#if dragging}<i class="guide" style:top="{capTop}%"></i>{/if}
  {#if rangeTops}<i class="range" style:top="{rangeTops[0]}%" style:height="{rangeTops[1] - rangeTops[0]}%"></i>{/if}
  {#if liveTop !== undefined}<i class="now" style:top="{liveTop}%"></i>{/if}
  <svg class="tri" style:top="{capTop}%" viewBox="0 0 11 12" aria-hidden="true"><path d="M.75 6 10 1v10z" /></svg>
</div>

<style>
  /* The handle covers the bars (`--bars`, set by StripMeter) and the triangle's column beside them: the meter is the slider */
  .fader { --column: 1.375rem; --tri-w: 11px; --tri-h: 12px; position: relative; flex: none; z-index: 3;
    width: calc(var(--bars, .6875rem) + var(--column)); margin: .375rem 0 1rem calc(-1 * (var(--bars, .6875rem) + .25rem));
    cursor: ns-resize; touch-action: none; outline: none; }
  .fader::before { content: ""; position: absolute; top: 0; bottom: 0; left: var(--bars, .6875rem); right: 0; }
  @media (hover: hover) { .fader:not(.disabled):hover::before { background: var(--hover-background); } }
  .fader.dragging::before { background: var(--hover-background); }
  .fader.disabled { cursor: default; opacity: .5; }
  /* Above the 0 dB stop: the meter runs on to +3, the fader does not */
  .above { position: absolute; top: 0; left: var(--bars, .6875rem); width: .375rem;
    background: repeating-linear-gradient(135deg, var(--muted) 0 1px, transparent 1px 3px); opacity: .5; }
  .stop { position: absolute; left: -1px; width: calc(var(--bars, .6875rem) + .5rem); border-top: 2px solid var(--text); margin-top: -1px; z-index: 2; }
  .guide { position: absolute; left: -.375rem; width: calc(var(--bars, .6875rem) + .375rem); border-top: 1px solid var(--signal-accent); z-index: 4; }
  /* Hovered or held, the triangle grows by a second fixed size, not a transform: a scale with a transition gave it a
     compositing layer of its own for each hover, above the stage's WebGL canvas (#477, the black flash over the stage) */
  .tri { --size: 1; position: absolute; left: var(--bars, .6875rem); width: calc(var(--tri-w) * var(--size)); height: calc(var(--tri-h) * var(--size));
    margin-top: calc(var(--tri-h) * var(--size) / -2); z-index: 5; overflow: visible; }
  .tri path { fill: var(--text); stroke: var(--text); stroke-width: 1; stroke-linejoin: round; }
  /* M12 in the knob's identity (D4: the control signal's green), in the gutter beside the triangle, never on the bars */
  .range { position: absolute; left: calc(var(--bars, .6875rem) + var(--tri-w) + 2px); width: 2px; background: var(--signal-control); z-index: 3; }
  .now { position: absolute; left: calc(var(--bars, .6875rem) + var(--tri-w) + 3px - .25rem); width: .5rem; height: .5rem; margin-top: -.25rem;
    border-radius: 50%; background: var(--signal-control); z-index: 4; }
  @media (hover: hover) { .fader:not(.disabled):hover .tri { --size: 1.25; } }
  .fader.dragging .tri { --size: 1.25; }
  .fader.dragging .tri path { fill: var(--signal-accent); stroke: var(--signal-accent); }
  .fader:focus-visible .tri { outline: 2px solid var(--signal-accent); outline-offset: 2px; }
  .fader.quiet .tri path { fill: var(--muted); stroke: var(--muted); }
  @media (pointer: coarse) {
    .fader { --column: 2.75rem; --tri-w: 16px; --tri-h: 18px; }
  }
</style>
