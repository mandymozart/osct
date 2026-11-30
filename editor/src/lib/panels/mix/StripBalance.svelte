<script lang="ts">
  import ScrubNumber from "#lib/components/ScrubNumber.svelte";
  import { balanceText, panFromBalance, parseBalance } from "#lib/logic/mix.js";

  /**
   * A strip's balance (#435, M14 option a – RME TotalMix's bar; M10: the word is *balance*): a thin horizontal bar with a
   * centre notch, filled from the centre to the handle, and the readout under it (`L20`, `<C>`, `R35`) that can be typed.
   * It writes the bus's `pan` (−1 … 1) in whole steps: a sideways drag moves it from where it is, one step per `STEP_PX`
   * pixels whatever the strip's width (Shift: ten times finer, from where it is when Shift changes), a double click or Home
   * centres it, Left / Right step 1, Page 10. `locked` (a bus that carries spatial sources) draws it dashed at
   * centre with the *3D* marker and takes no input; the stored `pan` stays untouched.
   */
  let { pan, label, disabled = false, locked = false, hint, onvalue }: {
    /** The bus's `pan`, −1 … 1 */
    pan: number;
    label: string;
    disabled?: boolean;
    locked?: boolean;
    /** The locked hint (*Spatial sources are placed by the scene*) */
    hint?: string;
    /** The new `pan` (null: centre, the default) */
    onvalue: (pan: number | null) => void;
  } = $props();

  const steps = $derived(locked ? 0 : Math.round(pan * 100));
  const x = $derived(50 + steps / 2);
  const inert = $derived(disabled || locked);
  let dragging = $state(false);
  /** A drag: pixels per step – C to L100 is 100 px (slice 3 moved 2.5 steps per px on a 6rem strip: too twitchy) */
  const STEP_PX = 1;
  const FINE = 10;
  let press: { id: number; x: number; start: number; fine: boolean } | null = null;

  const set = (value: number) => {
    const next = Math.max(-100, Math.min(100, Math.round(value)));
    if (next !== steps) onvalue(panFromBalance(next));
  };
  const down = (e: PointerEvent) => {
    if (inert || e.button !== 0) return;
    e.stopPropagation();
    press = { id: e.pointerId, x: e.clientX, start: steps, fine: e.shiftKey };
    dragging = true;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  };
  const move = (e: PointerEvent) => {
    if (!press || press.id !== e.pointerId) return;
    const perPx = (fine: boolean) => 1 / STEP_PX / (fine ? FINE : 1);
    // Shift pressed or let go mid-drag: go on from where the handle is, without a jump
    if (e.shiftKey !== press.fine) press = { ...press, x: e.clientX, start: press.start + (e.clientX - press.x) * perPx(press.fine), fine: e.shiftKey };
    set(press.start + (e.clientX - press.x) * perPx(press.fine));
  };
  const up = (e: PointerEvent) => {
    if (!press || press.id !== e.pointerId) return;
    press = null;
    dragging = false;
  };
  const key = (e: KeyboardEvent) => {
    if (inert) return;
    const step = e.key === "ArrowRight" || e.key === "ArrowUp" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1
      : e.key === "PageUp" ? 10 : e.key === "PageDown" ? -10 : 0;
    if (!step && e.key !== "Home") return;
    e.preventDefault();
    set(step ? steps + step : 0);
  };
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="balance" class:locked onclick={e => e.stopPropagation()} title={locked ? hint : undefined}
  data-help-name="balance" data-help={locked
    ? `${hint}: a source with a spatial route runs into this bus, so its place comes from the scene, not from a balance here. The bar stays at centre and takes no input; a pan stored on the bus is kept.`
    : "The bus's balance (its pan), as in RME TotalMix: it turns one side of the bus's stereo image down – it does not move a sound. Drag sideways (Shift: fine), Left / Right step 1, Page 10, Home or a double click centres it. Type L20, R35, C or a number from −100 to 100 in the readout."}>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div class="row">
  <div class="bar" class:dragging class:disabled role="slider" tabindex={inert ? -1 : 0} aria-label="{label} balance"
    aria-valuemin={-100} aria-valuemax={100} aria-valuenow={steps} aria-valuetext={locked ? `centre, locked: ${hint}` : balanceText(steps)}
    aria-disabled={inert} onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} onkeydown={key}
    ondblclick={e => { e.stopPropagation(); if (!inert) set(0); }}>
    <i class="rail"></i>
    {#if !locked && steps}<i class="amount" style:left="{Math.min(50, x)}%" style:width="{Math.abs(x - 50)}%"></i>{/if}
    <i class="notch"></i>
    <i class="handle" style:left="{x}%"></i>
  </div>
  {#if locked}<i class="s3d" aria-hidden="true">3D</i>{/if}
  </div>
  <div class="readout">
    <span class="word">balance</span>
    {#if locked}
      <span class="fixed">&lt;C&gt;</span>
    {:else}
      <ScrubNumber value={steps} label="{label} balance" step={1} min={-100} max={100} integer {disabled}
        format={balanceText} parse={parseBalance} validate={v => Math.abs(v) > 100 ? "L100 … R100" : null}
        oninput={v => set(v)} />
    {/if}
  </div>
</div>

<style>
  .balance { height: 1.875rem; margin: .25rem .5rem 0; display: flex; flex-direction: column; justify-content: flex-end; }
  .row { display: flex; align-items: center; gap: .25rem; flex: none; }
  .bar { position: relative; height: .625rem; flex: 1; min-width: 0; cursor: ew-resize; touch-action: none; outline: none; }
  .rail { position: absolute; left: 0; right: 0; top: 3px; height: 4px; background: var(--within-background); }
  .notch { position: absolute; left: calc(50% - .5px); top: 0; width: 1px; height: 100%; background: var(--muted); }
  .amount { position: absolute; top: 3px; height: 4px; background: var(--text); }
  .handle { position: absolute; top: 0; width: 3px; height: 100%; margin-left: -1.5px; background: var(--text); }
  @media (hover: hover) { .bar:not(.disabled):hover .rail { background: var(--hover-background); box-shadow: 0 0 0 3px var(--hover-background); } }
  .bar.dragging .handle, .bar.dragging .amount { background: var(--signal-accent); }
  .bar:focus-visible { outline: 2px solid var(--signal-accent); outline-offset: 1px; }
  .bar.disabled { cursor: default; opacity: .5; }
  .locked .bar { cursor: not-allowed; opacity: 1; }
  .locked .rail { background: none; border-top: 1px dashed var(--muted); top: 5px; height: 0; box-shadow: none !important; }
  .locked .handle { background: var(--muted); }
  .readout { height: 1rem; display: flex; align-items: center; justify-content: space-between; font-size: .6875rem; white-space: nowrap; }
  .word { color: var(--muted); font-size: .625rem; }
  .fixed { color: var(--muted); display: inline-flex; align-items: center; gap: .25rem; }
  /* locked: the 3D marker at the bar's end, so the readout keeps room for "balance" and "<C>" */
  .s3d { flex: none; font: 600 .5625rem/1 var(--font); font-style: normal; padding: 1px 2px; border: 1px solid var(--muted); color: var(--text); }
  .readout :global(.scrub) { flex: 0 1 3rem; min-width: 0; }
  .readout :global(.frame) { height: 1rem; background: transparent; border: 0; }
  .readout :global(input) { text-align: right; font-size: .6875rem; padding: 0; }
  @media (pointer: coarse) {
    .balance { height: 4.75rem; }
    .bar { height: 2.75rem; }
    .rail, .amount { top: calc(1.375rem - 2px); }
    .locked .rail { top: 1.375rem; }
    .readout, .readout :global(.frame) { height: 1.75rem; }
  }
</style>
