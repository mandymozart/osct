<script lang="ts">
  import { FLOOR_DB, TOP_DB, formatDb, gainDb, meterPosition } from "@engine/audio/meters";
  import { gainFromDb } from "#lib/logic/mix.js";

  /**
   * A strip's fader (#435, M5): the bus's `gain` on the meter's own scale, ending at the 0 dB line (a bus's gain ends at 1).
   * The cap is the authored gain; a drag moves it from where it is (Shift: fine), a double click sets 0 dB, the arrows step
   * 0.5 dB (Page 6 dB), End is silence. While a wire owns the gain (M12) a second, outlined cap and a bar follow where the
   * wire has it now (`live`). It sits inside the meter section, so its top and bottom are the bars'.
   */
  let { gain, live, label, disabled = false, oninput, onchange }: {
    /** The authored gain, linear */
    gain: number;
    /** Where a wire has the gain now (linear), when one owns it */
    live?: number;
    label: string;
    disabled?: boolean;
    oninput: (gain: number) => void;
    onchange: (gain: number) => void;
  } = $props();

  const at = (linear: number) => (1 - meterPosition(Math.max(FLOOR_DB, Math.min(0, gainDb(linear))))) * 100;
  const capTop = $derived(at(gain));
  const liveTop = $derived(live === undefined ? undefined : at(live));
  const db = $derived(gainDb(gain));
  let track = $state<HTMLElement>();
  let press: { id: number; y: number; start: number; moved: boolean } | null = null;

  const toGain = (value: number) => value <= FLOOR_DB ? 0 : gainFromDb(Math.min(0, value));
  const down = (e: PointerEvent) => {
    if (disabled || e.button !== 0) return;
    e.stopPropagation();
    press = { id: e.pointerId, y: e.clientY, start: Number.isFinite(db) ? Math.max(FLOOR_DB, db) : FLOOR_DB, moved: false };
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
<div class="fader" class:disabled bind:this={track} role="slider" tabindex={disabled ? -1 : 0} aria-label={label} aria-orientation="vertical"
  aria-valuemin={FLOOR_DB} aria-valuemax={0} aria-valuenow={Number.isFinite(db) ? +db.toFixed(1) : FLOOR_DB} aria-valuetext="{formatDb(db)} dB"
  aria-disabled={disabled} onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} onkeydown={key}
  onclick={e => e.stopPropagation()} ondblclick={e => { e.stopPropagation(); if (!disabled) { oninput(1); onchange(1); } }}
  data-help-name="Fader" data-help="The bus's gain on the meter's scale: drag the cap (Shift: fine), the arrow keys step 0.5 dB, Page 6 dB, Home is 0 dB, End is silence; a double click sets 0 dB. It ends at the 0 dB line – a bus never boosts. While a wire owns the gain, the outlined cap and the bar show where the wire has it now; the white cap stays the authored value.">
  <i class="rail" style:top="{at(1)}%"></i>
  {#if liveTop !== undefined}
    <i class="range" style:top="{Math.min(capTop, liveTop)}%" style:height="{Math.abs(liveTop - capTop)}%"></i>
    <i class="cap live" style:top="{liveTop}%"></i>
  {/if}
  <i class="cap" style:top="{capTop}%"></i>
</div>

<style>
  .fader { position: relative; flex: none; width: 1.5rem; margin: .375rem 0 1rem .125rem; cursor: ns-resize; touch-action: none; outline: none; }
  .fader.disabled { cursor: default; opacity: .5; }
  .fader:focus-visible .cap:not(.live) { outline: 2px solid var(--signal-accent); outline-offset: 1px; }
  .rail { position: absolute; left: calc(50% - 1px); width: 2px; bottom: 0; background: var(--line); }
  .cap { position: absolute; left: .125rem; right: .125rem; height: .625rem; margin-top: -.3125rem; background: var(--text); z-index: 3; }
  .cap::after { content: ""; position: absolute; left: .1875rem; right: .1875rem; top: .25rem; height: 2px; background: var(--surface); }
  /* M12: where the wire has the gain now (D4: the control signal's green) */
  .cap.live { background: transparent; border: 2px solid var(--signal-control); z-index: 2; }
  .cap.live::after { display: none; }
  .range { position: absolute; left: calc(50% - 2px); width: 4px; background: var(--signal-control); opacity: .55; }
  @media (pointer: coarse) {
    .fader { width: 2.25rem; }
    .cap { height: 1rem; margin-top: -.5rem; }
    .cap::after { top: .4375rem; }
  }
</style>
