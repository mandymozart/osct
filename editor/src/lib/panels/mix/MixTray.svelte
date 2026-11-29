<script lang="ts" module>
  /** A tab of the Mix's head: a level above (or the open one) that moves Logic there */
  export interface MixLevel { key: string; label: string; go?: () => void }
</script>

<script lang="ts">
  import { onDestroy } from "svelte";
  import type { MixStrip as StripModel } from "#lib/logic/mix.js";
  import { MixMeters, type MeterTarget, type OpenMeter } from "#lib/logic/mix-meters.svelte.js";
  import MixStrip from "./MixStrip.svelte";

  /**
   * The Mix tray under the Logic canvas (#435, option A – `agents/design/mix.html#a`): the head with the levels as tabs,
   * one strip per bus of the open Logic level in canvas order (the level's own bus last) and Master pinned at the right;
   * the strips scroll sideways. It owns the one meter reader while it is shown – closing the tray, hiding Logic or a
   * hidden page stops it. It keeps no state of its own: strips, selection and values are Logic's.
   */
  let { strips, levels, scope, experience, selected, gains, ceiling, outputMode, open, onselect, onenter }: {
    strips: StripModel[];
    levels: MixLevel[];
    /** The open graph: the scene's id, or the experience – a scene switched closes its meters */
    scope: string;
    experience: boolean;
    selected?: string | null;
    /** Each strip's bus gain (linear), by bus key */
    gains: Record<string, number | undefined>;
    ceiling: number;
    outputMode: "speakers" | "headphones";
    open: OpenMeter;
    onselect: (strip: StripModel) => void;
    onenter: (group: string) => void;
  } = $props();

  const meters = new MixMeters((at, exp, frames) => open(at, exp, frames));
  const keyOf = (bus: string) => `${scope}|${bus}`;
  const MASTER = "master|out";
  let hidden = $state(typeof document !== "undefined" && document.visibilityState === "hidden");
  const targets = $derived<MeterTarget[]>(hidden ? [] : [
    ...strips.map(strip => ({ key: keyOf(strip.bus), at: strip.bus, experience })),
    { key: MASTER, at: null, experience },
  ]);
  $effect(() => meters.set(targets));
  onDestroy(() => meters.stop());
</script>

<svelte:document onvisibilitychange={() => (hidden = document.visibilityState === "hidden")} />

<section class="mix" aria-label="Mix">
  <div class="head">
    <span class="title" data-help-name="Mix" data-help="The buses of the open Logic level, one strip each in the canvas's order (the level's own bus last), and Master at the right. Each strip's meter reads after its fader. A strip is its bus's card: selecting one selects the other, and the Inspector shows it.">Mix</span>
    <nav class="levels" aria-label="Mix levels">
      {#each levels as level, i (level.key)}
        {#if i < levels.length - 1}
          <button type="button" class="level" onclick={level.go} title="Open this level in Logic">{level.label}</button>
        {:else}
          <span class="level on" aria-current="location">{level.label}</span>
        {/if}
      {/each}
    </nav>
  </div>
  <div class="strips">
    {#each strips as strip (strip.bus)}
      <MixStrip label={strip.label} word={strip.word} spatial={strip.spatial} enter={strip.enter} selectable={!!strip.select}
        selected={!!strip.select && selected === strip.select} reading={meters.readings[keyOf(strip.bus)]} gain={gains[strip.bus]}
        onselect={() => onselect(strip)} onclear={() => meters.clear(keyOf(strip.bus))} onenter={() => strip.enter && onenter(strip.enter)} />
    {/each}
    <div class="gap">
      {#if !strips.length}<p class="empty">No buses. All sound goes direct to Master.</p>{/if}
    </div>
    <MixStrip label="Master" master selectable={false} reading={meters.readings[MASTER]} {ceiling} {outputMode} onclear={() => meters.clear(MASTER)} />
  </div>
</section>

<style>
  .mix { display: flex; flex-direction: column; flex: none; border-top: 1px solid var(--line); margin: 0 -.5rem; background: var(--surface); min-width: 0; }
  .head { height: 1.75rem; display: flex; align-items: center; gap: .5rem; padding: 0 .5rem; background: var(--surface-head); border-bottom: 1px solid var(--line); white-space: nowrap; min-width: 0; }
  .title { font-weight: 600; }
  .levels { display: flex; gap: .125rem; min-width: 0; overflow: hidden; }
  .level { height: 1.25rem; padding: 0 .375rem; display: inline-flex; align-items: center; color: var(--muted); border: 0; background: none; font: inherit; cursor: pointer;
    overflow: hidden; text-overflow: ellipsis; max-width: 10rem; }
  @media (hover: hover) { button.level:hover { color: var(--text); background: var(--hover-background); } }
  .level.on { color: var(--text); background: var(--pressed-background); cursor: default; }
  .strips { display: flex; align-items: stretch; overflow-x: auto; overflow-y: hidden; min-width: 0; }
  .gap { flex: 1; min-width: .75rem; display: flex; align-items: center; justify-content: center; padding: .5rem; }
  .empty { margin: 0; color: var(--muted); text-align: center; }
</style>
