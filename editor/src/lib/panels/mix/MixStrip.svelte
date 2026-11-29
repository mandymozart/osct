<script lang="ts">
  import { FLOOR_DB, formatDb, gainDb, levelDb } from "@engine/audio/meters";
  import type { MeterReading } from "#lib/logic/mix-meters.svelte.js";
  import { gainFromDb, parseDb, type MixOut } from "#lib/logic/mix.js";
  import ScrubNumber from "#lib/components/ScrubNumber.svelte";
  import Toggle from "#lib/components/Toggle.svelte";
  import StripMeter from "./StripMeter.svelte";
  import StripFader from "./StripFader.svelte";

  /**
   * One strip of the Mix (#435): a view of one `bus` module, made of sections stacked in the deck's order – the head
   * (name, the *3D* marker), the meter with the fader, the readouts (*max*, *gain*, *now*), Mute and Solo, *out* and, on
   * Master, the output mode. Routing (B) and channel sections (C) come later the same way. Every control writes the bus
   * module through `onvalue` / `onout` – the strip keeps no value of its own.
   */
  let { label, word, spatial = false, master = false, selected = false, selectable = true, reading, gain, ceiling, outputMode, enter,
    controls = false, editable = false, live, heard, mute = false, solo = false, outs = [], route, fixedOut,
    onselect, onclear, onenter, onvalue, onout }: {
    label: string;
    word?: string;
    spatial?: boolean;
    master?: boolean;
    selected?: boolean;
    selectable?: boolean;
    reading?: MeterReading;
    /** The bus's authored gain (linear) */
    gain?: number;
    /** The strip edits a bus module (not Master, not the scene's bus) */
    controls?: boolean;
    editable?: boolean;
    /** Where a wire has the gain now (M12), when one owns it */
    live?: number;
    /** The engine's solo and mute rule: false dims the strip */
    heard?: boolean;
    mute?: boolean;
    solo?: boolean;
    /** Where the bus may go, and where it goes now (its key) */
    outs?: MixOut[];
    route?: string;
    /** The level's own bus: its out is fixed (one level up, or Master) */
    fixedOut?: string;
    ceiling?: number;
    outputMode?: "speakers" | "headphones";
    /** A group's strip: its name opens the group */
    enter?: string;
    onselect?: () => void;
    onclear?: () => void;
    onenter?: () => void;
    onvalue?: (key: "gain" | "mute" | "solo", value: number | boolean | null) => void;
    onout?: (choice: MixOut) => void;
  } = $props();

  const setGain = (linear: number) => onvalue?.("gain", linear);
  const dim = $derived(heard === false);

  const max = $derived(reading ? Math.max(reading.max[0], reading.max[1]) : 0);
  const maxDb = $derived(max > 0 ? levelDb(max) : -Infinity);
  const clip = $derived(max > 1);
  const SPATIAL_HINT = "Spatial sources are placed by the scene";
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions, a11y_no_noninteractive_element_interactions -->
<div class="strip" class:master class:selected class:dim role="group" aria-label="{label} strip" onclick={() => { if (selectable) onselect?.(); }}>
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
  <StripMeter {reading} {ceiling} labels={master}>
    {#if controls}
      <StripFader gain={gain ?? 1} {live} label="{label} fader" disabled={!editable} oninput={setGain} onchange={() => {}} />
    {/if}
  </StripMeter>
  <button type="button" class="readout max" class:clip onclick={e => { e.stopPropagation(); onclear?.(); }}
    title="The highest level since it was cleared – click to clear it"
    data-help-name="max" data-help="The highest level this strip measured since you last cleared it (after its fader; on Master after the limiter). It turns red once it went above 0 dBFS, and the lamp above the meter lights. A click clears it and nothing else: the sound and the bus's values stay as they are.">
    <span>max</span>{formatDb(maxDb)}
  </button>
  {#if controls}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="readout gain" onclick={e => e.stopPropagation()} data-help-name="gain" data-help="The bus's gain in dB – the fader's value, the same as the gain knob on its card (gain 1 is 0 dB, 0.5 is −6.0 dB). Type a value (0 dB is the top; -inf is silence) or slide on it. Kept apart from max, which is what was measured.">
      <span>gain</span>
      <ScrubNumber value={gainDb(gain ?? 1)} label="{label} gain" unit="dB" step={0.1} min={FLOOR_DB} disabled={!editable}
        format={formatDb} parse={parseDb} validate={v => v > 0 ? "0 dB is the top" : null}
        oninput={db => setGain(gainFromDb(db))} />
    </div>
    {#if live !== undefined}
      <div class="readout now" data-help-name="now" data-help="A wire owns this bus's gain (a control wire into its gain): now is where the wire has it at this moment – the outlined cap on the fader. The fader and gain stay the authored value the wire moves from.">
        <span>now</span>{formatDb(gainDb(live))} dB
      </div>
    {/if}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="switches" onclick={e => e.stopPropagation()}>
      <label class="switch"><span>Mute</span>
        <Toggle on={mute} label="{label} Mute" disabled={!editable} onchange={on => onvalue?.("mute", on || null)}
          help="Mute: the bus is silent, with what runs into it. Its fader, gain and Solo keep their values. Saved with the graph: the reader hears it muted as well." />
      </label>
      <label class="switch"><span>Solo</span>
        <Toggle on={solo} label="{label} Solo" disabled={!editable} onchange={on => onvalue?.("solo", on || null)}
          help="Solo: only soloed buses are heard, with what keeps them audible – the buses they run or send into (the scene's bus, Master) and the ones that feed them. Several solos add up; Mute still wins. A strip that is not heard dims; its fader and Mute keep their values. Saved with the graph, as the reader plays it." />
      </label>
    </div>
  {/if}
  {#if !master && (fixedOut || controls)}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="out" onclick={e => e.stopPropagation()} data-help-name="out" data-help="Where the bus goes: Master, the scene's bus or another bus of this level that would not close a loop. Choosing one rewires the bus's one route on the canvas; its other wires (sends) stay. The level's own bus goes one level up.">
      {#if fixedOut || !outs.length}
        <span class="fixed">→ {fixedOut ?? "–"}</span>
      {:else}
        <select aria-label="{label} out" disabled={!editable} value={route ?? ""}
          onchange={e => { const choice = outs.find(o => o.key === e.currentTarget.value); if (choice) onout?.(choice); }}>
          {#if !route}<option value="" disabled>→ none</option>{/if}
          {#each outs as choice (choice.key)}<option value={choice.key}>→ {choice.label}</option>{/each}
        </select>
      {/if}
    </div>
  {/if}
  {#if master}
    <div class="readout mode" data-help-name="Output" data-help="How the preview renders spatial sources: Headphones or Speaker. Read from the preview's setting; it is not set here.">
      <span>out</span>{outputMode === "headphones" ? "Headphones" : "Speaker"}
    </div>
  {/if}
</div>

<style>
  .strip { position: relative; flex: none; width: 6rem; display: flex; flex-direction: column; border-right: 1px solid var(--line); background: var(--surface); cursor: pointer; }
  .strip.master { width: 6.5rem; border-right: 0; border-left: 2px solid var(--selected-background); position: sticky; right: 0; z-index: 5; cursor: default; }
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
  .readout.gain :global(.scrub) { flex: 1; min-width: 0; margin-left: .25rem; }
  .readout.gain :global(.frame) { height: 1.25rem; background: transparent; border: 0; }
  .readout.gain :global(input) { text-align: right; font-size: .6875rem; padding: 0 .1875rem 0 0; }
  .readout.gain :global(.unit) { padding-right: 0; font-size: .6875rem; color: var(--text); }
  .readout.now, .readout.now span { color: var(--signal-control); }
  .switches { display: flex; flex-direction: column; margin: .125rem .5rem 0; }
  .switch { height: 1.75rem; display: flex; align-items: center; justify-content: space-between; cursor: pointer; }
  .out { height: 1.75rem; margin: .25rem .5rem .5rem; display: flex; align-items: center; }
  .out select { width: 100%; min-width: 0; height: 1.75rem; font-size: .6875rem; }
  .out .fixed { color: var(--muted); font-size: .6875rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  /* M11: a strip the solo rule does not hear dims; its values stay as they are */
  .strip.dim .head b, .strip.dim .readout, .strip.dim .switch > span { color: var(--muted); }
  .strip.dim :global(.fill), .strip.dim :global(.peak) { opacity: .25; }
  @media (pointer: coarse) {
    .strip { width: 6.5rem; }
    .switch, .out, .out select { height: 2.75rem; }
    .readout.gain, .readout.gain :global(.frame) { height: 2.75rem; }
  }
</style>
