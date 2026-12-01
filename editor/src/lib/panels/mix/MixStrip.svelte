<script lang="ts">
  import { FLOOR_DB, formatDb, gainDb, levelDb } from "@engine/audio/meters";
  import type { MeterReading } from "#lib/logic/mix-meters.svelte.js";
  import { gainFromDb, parseDb, type MixOut } from "#lib/logic/mix.js";
  import ScrubNumber from "#lib/components/ScrubNumber.svelte";
  import LetterButton from "#lib/components/LetterButton.svelte";
  import StripMeter from "./StripMeter.svelte";
  import StripFader from "./StripFader.svelte";
  import StripBalance from "./StripBalance.svelte";

  /**
   * One strip of the Mix (#435): a view of one `bus` module, made of sections stacked in the deck's order – the head
   * (name, the *3D* marker), *balance* (M14), the meter with the fader on it (M13 b), the readouts (*max*, *gain*, *now*), the
   * M and S buttons, *out* and, on
   * Master, the output mode. Routing (B) and channel sections (C) come later the same way. Every control writes the bus
   * module through `onvalue` / `onout` – the strip keeps no value of its own.
   */
  let { label, word, spatial = false, master = false, selected = false, selectable = true, reading, gain, ceiling, outputMode, enter,
    controls = false, editable = false, live, range, colour, heard, mute = false, solo = false, pan = 0, outs = [], route, fixedOut,
    onselect, onclear, onenter, onvalue, onout, onoutput }: {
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
    /** The gains the wires can reach (linear), when one owns the gain */
    range?: readonly [number, number];
    /**
     * The strip's colour: exactly its card's on the Logic canvas (`stripColour` → `boxColour`; Tilman 2026-11-29: *"no
     * specific bus colors unless they are different types of nodes. I want that to be in sync."*). The head takes it as
     * the card's head does, the body faintly – one column (*"the entire strip should have the color with the header bar"*);
     * none: neutral
     */
    colour?: string;
    /** The engine's solo and mute rule: false dims the strip */
    heard?: boolean;
    mute?: boolean;
    solo?: boolean;
    /** The bus's balance (`pan`, −1 … 1) */
    pan?: number;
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
    /** Master: *Output ›* enters the experience's Output face (#446) */
    onoutput?: () => void;
    onenter?: () => void;
    onvalue?: (key: "gain" | "mute" | "solo" | "pan", value: number | boolean | null) => void;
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
<div class="strip" class:master class:selected class:dim class:coloured={!!colour} style:--kind={colour} role="group" aria-label="{label} strip" onclick={() => { if (selectable) onselect?.(); }}>
  <!-- design review 2026-11-29: no "group" / "bus" word in the head (a group keeps its ›); the full name in the title -->
  <div class="head" title={master ? "Master" : `${label}${word ? ` (${word === "bus" ? "this level's own bus" : "a group"})` : ""}`}>
    <b>{label}</b>
    {#if spatial}
      <i class="s3d" title={SPATIAL_HINT} data-help-name="3D" data-help="{SPATIAL_HINT}: a source with a spatial route runs into this bus (directly, through effects or a group). Its place in the room comes from the scene, not from a pan here.">3D</i>
    {/if}
    {#if enter}
      <button type="button" class="enter" aria-label="Open the group {label}" title="Open the group" onclick={e => { e.stopPropagation(); onenter?.(); }}>›</button>
    {/if}
  </div>
  {#if controls}
    <StripBalance {pan} {label} disabled={!editable} locked={spatial} hint={SPATIAL_HINT} onvalue={value => onvalue?.("pan", value)} />
  {:else}
    <div class="balance-space" aria-hidden="true"></div>
  {/if}
  <StripMeter {reading} {ceiling} labels={master}>
    {#if controls}
      <StripFader gain={gain ?? 1} {live} {range} label="{label} fader" disabled={!editable} quiet={dim} oninput={setGain} onchange={() => {}} />
    {/if}
  </StripMeter>
  <button type="button" class="readout max" class:clip aria-label="Clear max ({formatDb(maxDb)})" onclick={e => { e.stopPropagation(); onclear?.(); }}
    title="Clear max – the highest level since it was cleared"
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
    <!-- The *now* line is kept on every strip (empty while no wire drives the gain): M/S and out stay in one row across strips -->
    {#if live !== undefined}
      <div class="readout now" data-help-name="now" data-help="A wire owns this bus's gain (a control wire into its gain): now is where the wire has it at this moment – the green marker beside the fader. The fader and gain stay the authored value the wire moves from.">
        <span>now</span>{formatDb(gainDb(live))} dB
      </div>
    {:else}
      <div class="readout now-space" aria-hidden="true"></div>
    {/if}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="ms" role="group" aria-label="Mute and Solo {label}" onclick={e => e.stopPropagation()}>
      <LetterButton letter="M" name="Mute" label="Mute {label}" pressed={mute} disabled={!editable} onchange={on => onvalue?.("mute", on || null)}
        help="Mute: the bus is silent, with what runs into it. Its fader, gain and Solo keep their values. Saved with the graph: the reader hears it muted as well." />
      <LetterButton letter="S" name="Solo" label="Solo {label}" pressed={solo} disabled={!editable} onchange={on => onvalue?.("solo", on || null)}
        help="Solo: only soloed buses are heard, with what keeps them audible – the buses they run or send into (the scene's bus, Master) and the ones that feed them. Several solos add up; Mute still wins. A strip that is not heard dims; its fader and Mute keep their values. Saved with the graph, as the reader plays it." />
    </div>
  {:else}
    <!-- No controls (the scene's bus, Master): the gain, now and M/S rows' room, so out lines up with the other strips -->
    <div class="controls-space" aria-hidden="true"></div>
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
    <div class="readout mode" data-help-name="Output" data-help="How your preview renders spatial sources: Headphones or Speakers – your own preview setting, as the reader's own; the experience does not store it. Switch it on the Output face's device out (Output ›).">
      <span>out</span>{outputMode === "headphones" ? "Headphones" : "Speakers"}
    </div>
    {#if onoutput}
      <button type="button" class="output-enter" onclick={e => { e.stopPropagation(); onoutput?.(); }}
        data-help-name="Output ›" data-help="Opens the experience's Output face in Logic: the buses, Master, the limiter and the device out, with the Headphones switch.">Output ›</button>
    {/if}
  {/if}
</div>

<style>
  /* a short panel scrolls the strips up and down: no row of a strip shrinks */
  .strip > :global(*) { flex-shrink: 0; }
  .strip { position: relative; flex: none; width: 6rem; display: flex; flex-direction: column; border-right: 1px solid var(--line); background: var(--surface); cursor: pointer; }
  /* Its card's colour (RULES #38 D4, Tilman 2026-11-29): the head as the card's head, the body faintly – one column; the
     meter's track stays the surface, so its zones read on every colour */
  .strip.coloured { background: color-mix(in srgb, var(--kind) 6%, var(--surface)); }
  .strip.coloured :global(.bar), .strip.coloured :global(.lamp:not(.on)) { background: var(--surface); }
  .strip.master { width: 6.5rem; border-right: 0; border-left: 2px solid var(--selected-background); position: sticky; right: 0; z-index: 5; cursor: default; }
  .strip.selected { outline: 2px solid var(--signal-accent); outline-offset: -2px; z-index: 1; }
  /* selected without a colour of its own (the scene's bus): the ground darkens a step, the bars and the rail a step more */
  .strip.selected:not(.coloured) { background: var(--within-background); }
  .strip.selected:not(.coloured) :global(.bar), .strip.selected:not(.coloured) :global(.lamp:not(.on)), .strip.selected:not(.coloured) :global(.balance:not(.locked) .rail) { background: var(--pressed-background); }
  /* D4 (M3): the head tinted exactly as its Logic card's head (the kind's colour at 9 %, a line at 22 %) */
  .head { height: 1.75rem; display: flex; align-items: center; gap: .25rem; padding: 0 .5rem; white-space: nowrap;
    border-bottom: 1px solid color-mix(in srgb, var(--kind) 22%, transparent); background: color-mix(in srgb, var(--kind) 9%, var(--control-background)); }
  .strip { --kind: var(--muted); }
  .head b { font-weight: 600; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
    .s3d { flex: none; font: 600 .625rem/1 var(--font); font-style: normal; padding: 2px 3px; border: 1px solid var(--muted); color: var(--text); letter-spacing: .02em; cursor: help; }
  .enter { border: 0; background: none; color: var(--muted); font: inherit; padding: 0 .125rem; cursor: pointer; }
  @media (hover: hover) { .enter:hover { color: var(--text); } }
  .readout { height: 1.25rem; margin: 0 .5rem; display: flex; align-items: center; justify-content: space-between; font: inherit; font-size: .6875rem; white-space: nowrap;
    color: var(--text); border: 0; background: none; padding: 0; }
  .readout span { color: var(--muted); font-size: .625rem; }
  button.readout { cursor: pointer; }
  @media (hover: hover) { button.readout:hover { background: var(--hover-background); } }
  .readout.max.clip { color: var(--danger); font-weight: 600; }
  .readout.gain { background: var(--control-background); padding: 0 .375rem; margin-top: .125rem; }
  .output-enter { margin: 0 .375rem .5rem; font: inherit; font-size: .6875rem; padding: .125rem .25rem; border: 1px solid var(--line); border-radius: .25rem; background: var(--control-background); color: var(--text); cursor: pointer; }
  .readout.mode { height: 1.75rem; margin-top: .25rem; margin-bottom: .5rem; }
  .readout:last-child { margin-bottom: .5rem; }
  .readout.gain :global(.scrub) { flex: 1; min-width: 0; margin-left: .25rem; }
  .readout.gain :global(.frame) { height: 1.25rem; background: transparent; border: 0; }
  .readout.gain :global(input) { text-align: right; font-size: .6875rem; padding: 0 .1875rem 0 0; }
  .readout.gain :global(.unit) { padding-right: 0; font-size: .6875rem; color: var(--text); }
  .readout.now, .readout.now span { color: var(--signal-control); }
  /* The M and S buttons side by side (DESIGN §9's exception for the mixer, Tilman 2026-11-29) */
  .ms { display: flex; gap: .25rem; margin: .375rem .5rem 0; }
  .now-space { pointer-events: none; }
  /* gain (1.25rem + .125rem above) + now (1.25rem) + M/S (1.25rem + .375rem above) */
  .controls-space { height: 4.25rem; flex: none; }
  /* The scene's bus and Master have no balance: the space keeps its meter in line with the others */
  .balance-space { height: 1.875rem; margin-top: .25rem; flex: none; }
  .out { height: 1.75rem; margin: .25rem .5rem .5rem; display: flex; align-items: center; }
  .out select { width: 100%; min-width: 0; height: 1.75rem; font-size: .6875rem; }
  .out .fixed { color: var(--muted); font-size: .6875rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  /* M11: a strip the solo rule does not hear dims; its values stay as they are */
  .strip.dim .head b, .strip.dim .readout { color: var(--muted); }
  .strip.dim :global(.fill), .strip.dim :global(.peak) { opacity: .25; }
  @media (pointer: coarse) {
    .strip { width: 6.5rem; }
    .out, .out select { height: 2.75rem; }
    .balance-space { height: 4.75rem; }
    .controls-space { height: 7.25rem; }
    .readout.gain, .readout.gain :global(.frame) { height: 2.75rem; }
  }
</style>
