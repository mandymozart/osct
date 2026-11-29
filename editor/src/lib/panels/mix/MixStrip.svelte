<script lang="ts">
  import { formatDb, gainDb, levelDb } from "@engine/audio/meters";
  import type { MeterReading } from "#lib/logic/mix-meters.svelte.js";
  import StripMeter from "./StripMeter.svelte";

  /**
   * One strip of the Mix (#435): a view of one `bus` module, made of sections stacked in the deck's order – the head
   * (name, the *3D* marker), the meter, the readouts (*max*, *gain*) and, on Master, the output mode. Slice 2 adds the
   * fader, Mute and Solo and *out* as further sections; routing (B) and channel sections (C) come later the same way.
   */
  let { label, word, spatial = false, master = false, selected = false, selectable = true, reading, gain, ceiling, outputMode, enter,
    onselect, onclear, onenter }: {
    label: string;
    word?: string;
    spatial?: boolean;
    master?: boolean;
    selected?: boolean;
    selectable?: boolean;
    reading?: MeterReading;
    /** The bus's authored gain (linear) – shown read-only until the fader (slice 2) */
    gain?: number;
    ceiling?: number;
    outputMode?: "speakers" | "headphones";
    /** A group's strip: its name opens the group */
    enter?: string;
    onselect?: () => void;
    onclear?: () => void;
    onenter?: () => void;
  } = $props();

  const max = $derived(reading ? Math.max(reading.max[0], reading.max[1]) : 0);
  const maxDb = $derived(max > 0 ? levelDb(max) : -Infinity);
  const clip = $derived(max > 1);
  const SPATIAL_HINT = "Spatial sources are placed by the scene";
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions, a11y_no_noninteractive_element_interactions -->
<div class="strip" class:master class:selected role="group" aria-label="{label} strip" onclick={() => { if (selectable) onselect?.(); }}>
  <div class="head" title={master ? "Master" : `${label}${word ? ` · ${word}` : ""}`}>
    <b>{label}</b>
    {#if word}<small>{word}</small>{/if}
    {#if spatial}
      <i class="s3d" title={SPATIAL_HINT} data-help-name="3D" data-help="{SPATIAL_HINT}: a source with a spatial route runs into this bus (directly, through effects or a group). Its place in the room comes from the scene, not from a pan here.">3D</i>
    {/if}
    {#if enter}
      <button type="button" class="enter" aria-label="Open the group {label}" title="Open the group" onclick={e => { e.stopPropagation(); onenter?.(); }}>›</button>
    {/if}
  </div>
  <StripMeter {reading} {ceiling} labels={master} />
  <button type="button" class="readout max" class:clip onclick={e => { e.stopPropagation(); onclear?.(); }}
    title="The highest level since it was cleared – click to clear it"
    data-help-name="max" data-help="The highest level this strip measured since you last cleared it (after its fader; on Master after the limiter). It turns red once it went above 0 dBFS, and the lamp above the meter lights. A click clears it and nothing else: the sound and the bus's values stay as they are.">
    <span>max</span>{formatDb(maxDb)}
  </button>
  {#if !master}
    <div class="readout gain" data-help-name="gain" data-help="The bus's gain, in dB (its gain value 1 is 0 dB, 0.5 is −6.0 dB). Set it on the bus's card or in the Inspector.">
      <span>gain</span>{formatDb(gainDb(gain ?? 1))} dB
    </div>
  {:else}
    <div class="readout mode" data-help-name="Output" data-help="How the preview renders spatial sources: Headphones or Speaker. Read from the preview's setting; it is not set here.">
      <span>out</span>{outputMode === "headphones" ? "Headphones" : "Speaker"}
    </div>
  {/if}
</div>

<style>
  .strip { position: relative; flex: none; width: 6rem; display: flex; flex-direction: column; border-right: 1px solid var(--line); background: var(--surface); cursor: pointer; }
  .strip.master { width: 6.5rem; border-right: 0; border-left: 2px solid var(--selected-background); position: sticky; right: 0; z-index: 2; cursor: default; }
  .strip.selected { background: var(--within-background); outline: 2px solid var(--signal-accent); outline-offset: -2px; z-index: 1; }
  /* D4 (M3): the head tinted like its Logic card – a bus card's kind colour is its audio outlet's */
  .head { --kind: var(--signal-audio); height: 1.75rem; display: flex; align-items: center; gap: .25rem; padding: 0 .5rem; white-space: nowrap;
    border-bottom: 1px solid color-mix(in srgb, var(--kind) 22%, var(--line)); background: color-mix(in srgb, var(--kind) 9%, var(--surface-head)); }
  .master .head { --kind: var(--muted); }
  .head b { font-weight: 600; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .head small { color: var(--muted); font-size: .625rem; }
  .s3d { flex: none; font: 600 .5625rem/1 var(--font); font-style: normal; padding: 2px 3px; border: 1px solid var(--muted); color: var(--text); letter-spacing: .02em; cursor: help; }
  .enter { border: 0; background: none; color: var(--muted); font: inherit; padding: 0 .125rem; cursor: pointer; }
  @media (hover: hover) { .enter:hover { color: var(--text); } }
  .readout { height: 1.25rem; margin: 0 .5rem; display: flex; align-items: center; justify-content: space-between; font: inherit; font-size: .6875rem; white-space: nowrap;
    color: var(--text); border: 0; background: none; padding: 0; }
  .readout span { color: var(--muted); font-size: .625rem; }
  button.readout { cursor: pointer; }
  @media (hover: hover) { button.readout:hover { background: var(--hover-background); } }
  .readout.max.clip { color: var(--danger); font-weight: 600; }
  .readout.gain { background: var(--control-background); padding: 0 .375rem; margin-top: .125rem; }
  .readout.mode { margin-bottom: .5rem; }
  .readout:last-child { margin-bottom: .5rem; }
</style>
