<script lang="ts" module>
  /** A tab of the Mix's head: a level above (or the open one) that moves Logic there */
  export interface MixLevel { key: string; label: string; go?: () => void }
</script>

<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import type { MixOut, MixStrip as StripModel, MixStripValues } from "#lib/logic/mix.js";
  import { MixMeters, type MeterTarget, type OpenMeter } from "#lib/logic/mix-meters.svelte.js";
  import MixStrip from "./MixStrip.svelte";

  /**
   * The Mix tray under the Logic canvas (#435, option A – `agents/design/mix.html#a`): the head with the levels as tabs,
   * one strip per bus of the open Logic level in canvas order (the level's own bus last) and Master pinned at the right;
   * the strips scroll sideways. It owns the one meter reader while it is shown – closing the tray, hiding Logic or a
   * hidden page stops it. It keeps no state of its own: strips, selection and values are Logic's; every control writes the
   * graph through Logic (`onvalue`, `onout`, `onadd`). While shown it also reads, ten times a second, what the engine has
   * now: whether each bus is heard (the solo rule – a strip not heard dims) and where a wire has a driven gain (M12).
   */
  let { strips, levels, scope, experience, selected, values, editable, ceiling, outputMode, open, probe, range, onselect, onenter, onvalue, onout, onadd }: {
    strips: StripModel[];
    levels: MixLevel[];
    /** The open graph: the scene's id, or the experience – a scene switched closes its meters */
    scope: string;
    experience: boolean;
    selected?: string | null;
    /** Each strip's controls, read from the graph, by bus key */
    values: Record<string, MixStripValues | undefined>;
    editable: boolean;
    ceiling: number;
    outputMode: "speakers" | "headphones";
    open: OpenMeter;
    /** What the engine has now for a bus: heard (solo and mute), and its gain where a wire drives it */
    probe: (bus: string, experience: boolean, driven: boolean) => { heard?: boolean; live?: number };
    /** The gains a wire can reach on a driven bus (linear, low and high) – the knob's `soundRanges` */
    range?: (bus: string, gain: number) => readonly [number, number] | undefined;
    onselect: (strip: StripModel) => void;
    onenter: (group: string) => void;
    onvalue: (strip: StripModel, key: "gain" | "mute" | "solo" | "pan", value: number | boolean | null) => void;
    onout: (strip: StripModel, choice: MixOut) => void;
    onadd: () => void;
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
  /** No bus of the level's own: the line and + Bus (a scene keeps its *Scene* strip beside it) */
  const empty = $derived(strips.every(strip => strip.own));

  /** The engine's now: read while the tray is shown, stopped with it (the interval goes with the effect) */
  const PROBE_MS = 100;
  let now = $state.raw<Record<string, { heard?: boolean; live?: number }>>({});
  $effect(() => {
    if (hidden) return;
    const read = () => {
      const next: Record<string, { heard?: boolean; live?: number }> = {};
      for (const strip of strips) next[strip.bus] = probe(strip.bus, experience, !!values[strip.bus]?.driven);
      if (JSON.stringify(next) !== JSON.stringify(now)) now = next;
    };
    void strips; void values; void experience;
    untrack(read);
    const timer = setInterval(read, PROBE_MS);
    return () => clearInterval(timer);
  });

  /** A sideways edge fade where strips are scrolled out of view (design review, 2026-11-29) */
  let scroller = $state<HTMLElement>();
  let fade = $state({ left: false, right: false });
  const edges = () => {
    if (!scroller) return;
    const { scrollLeft, scrollWidth, clientWidth } = scroller;
    const next = { left: scrollLeft > 1, right: scrollLeft + clientWidth < scrollWidth - 1 };
    if (next.left !== fade.left || next.right !== fade.right) fade = next;
  };
  $effect(() => {
    if (!scroller || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(edges);
    observer.observe(scroller);
    void strips;
    edges();
    return () => observer.disconnect();
  });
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
    <span class="space"></span>
    {#if !empty}
      <button type="button" class="add" disabled={!editable} onclick={onadd} data-help-name="+ Bus"
        data-help="Adds a bus to this level, wired to the level's end (the group's own bus, the scene's bus, or Master on the experience), and selects it. Wire sounds into it on the canvas.">+ Bus</button>
    {/if}
  </div>
  <div class="strips" bind:this={scroller} onscroll={edges}>
    <i class="fade left" class:on={fade.left} aria-hidden="true"></i>
    {#each strips as strip (strip.bus)}
      {@const v = values[strip.bus]}
      <MixStrip label={strip.label} word={strip.word} stripe={strip.stripe} spatial={strip.spatial} enter={strip.enter} selectable={!!strip.select}
        selected={!!strip.select && selected === strip.select} reading={meters.readings[keyOf(strip.bus)]} gain={v?.gain}
        controls={v?.controls} {editable} mute={v?.mute} solo={v?.solo} pan={v?.pan} outs={v?.outs} route={v?.route} fixedOut={v?.fixedOut}
        heard={now[strip.bus]?.heard} live={v?.driven ? now[strip.bus]?.live : undefined} range={v?.driven ? range?.(strip.bus, v.gain) : undefined}
        onselect={() => onselect(strip)} onclear={() => meters.clear(keyOf(strip.bus))} onenter={() => strip.enter && onenter(strip.enter)}
        onvalue={(key, value) => onvalue(strip, key, value)} onout={choice => onout(strip, choice)} />
    {/each}
    <div class="gap">
      {#if empty}
        <div class="empty">
          <p>No buses. All sound goes direct to Master.</p>
          <button type="button" class="add" disabled={!editable} onclick={onadd} data-help-name="+ Bus"
            data-help="Adds a bus to this level, wired to the level's end (the scene's bus, or Master on the experience), and selects it. Wire sounds into it on the canvas.">+ Bus</button>
        </div>
      {/if}
    </div>
    <i class="fade right" class:on={fade.right} aria-hidden="true"></i>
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
  .fade { position: sticky; flex: none; width: 1rem; z-index: 6; pointer-events: none; opacity: 0; transition: opacity .15s; }
  .fade.on { opacity: 1; }
  .fade.left { left: 0; margin-right: -1rem; background: linear-gradient(90deg, var(--surface), transparent); }
  /* just left of the pinned Master (6.5rem) */
  .fade.right { right: 6.5rem; margin-left: -1rem; background: linear-gradient(270deg, var(--surface), transparent); }
  @media (prefers-reduced-motion: reduce) { .fade { transition: none; } }
  .gap { flex: 1; min-width: .75rem; display: flex; align-items: center; justify-content: center; padding: .5rem; }
  .empty { display: flex; flex-direction: column; align-items: center; gap: .625rem; text-align: center; }
  .empty p { margin: 0; }
  .space { flex: 1; }
  .add { height: 1.25rem; padding: 0 .5rem; border: 0; background: none; color: var(--muted); font: inherit; cursor: pointer; white-space: nowrap; }
  .empty .add { height: 1.75rem; padding: 0 .625rem; background: var(--control-background); color: var(--text); }
  @media (hover: hover) { .add:not(:disabled):hover { color: var(--text); background: var(--hover-background); } }
  .add:disabled { opacity: .5; cursor: default; }
  @media (pointer: coarse) {
    .head { height: 2.75rem; }
    .level, .add { height: 2.75rem; }
  }
</style>
