<script lang="ts" module>
  /** A tab of the Mix's head: a level above, the open one, a group entered – a click opens it in the Mix (and in Logic, while it is open) */
  export interface MixLevel { key: string; label: string; go?: () => void }
</script>

<script lang="ts">
  import { onDestroy, untrack, type Snippet } from "svelte";
  import Toggle from "#lib/components/Toggle.svelte";
  import Segmented from "#lib/components/Segmented.svelte";
  import type { MixOut, MixStrip as StripModel, MixStripValues } from "#lib/logic/mix.js";
  import { MixMeters, type MeterTarget, type OpenMeter } from "#lib/logic/mix-meters.svelte.js";
  import MixStrip from "./MixStrip.svelte";

  /**
   * The Mix's body (#435, option A – `agents/design/mix.html#a`; its own panel since slice 4, `MixPanel.svelte`): a bar
   * with the levels as tabs and *+ Bus*, one strip per bus of the open level in canvas order (the level's own bus last)
   * and Master pinned at the right. The strips scroll sideways with an edge fade – in a narrow panel (or with a finger)
   * that is simply the panel being narrow. It owns the one meter reader while it is mounted – the panel closed, folded,
   * behind another tab, or a hidden page stops it. It keeps no state of its own: every control writes the graph through
   * `onvalue`, `onout`, `onadd`. While shown it also reads, ten times a second, what the engine has now: whether each bus
   * is heard (the solo rule – a strip not heard dims) and where a wire has a driven gain (M12).
   */
  let { strips, colours = {}, masterColour, levels, scope, experience, selected, values, editable, notice, ceiling, outputMode, open, probe, range, map, onselect, onenter, onvalue, onout, onadd, onoutput }: {
    strips: StripModel[];
    /** Each strip's colour by bus key – its card's on the Logic canvas (`stripColour`) */
    colours?: Record<string, string | undefined>;
    masterColour?: string;
    levels: MixLevel[];
    /** The open graph: the scene's id, or the experience – a scene switched closes its meters */
    scope: string;
    experience: boolean;
    selected?: string | null;
    /** Each strip's controls, read from the graph, by bus key */
    values: Record<string, MixStripValues | undefined>;
    editable: boolean;
    /** Why nothing here can be changed, or why the last change was refused */
    notice?: string | null;
    ceiling: number;
    outputMode: "speakers" | "headphones";
    open: OpenMeter;
    /** What the engine has now for a bus: heard (solo and mute), and its gain where a wire drives it */
    probe: (bus: string, experience: boolean, driven: boolean) => { heard?: boolean; live?: number };
    /** The gains a wire can reach on a driven bus (linear, low and high) – the knob's `soundRanges` */
    range?: (bus: string, gain: number) => readonly [number, number] | undefined;
    onselect: (strip: StripModel) => void;
    onenter: (group: string) => void;
    /** Master's *Output ›*: enter the Output face (#446) */
    onoutput?: () => void;
    onvalue: (strip: StripModel, key: "gain" | "mute" | "solo" | "pan", value: number | boolean | null) => void;
    onout: (strip: StripModel, choice: MixOut) => void;
    onadd: () => void;
    /**
     * The spatial map (#474), drawn by the panel (`MixMap`): a pane between the strips and Master behind the *Map* switch,
     * the second tab in a narrow panel. Mounted only while it is in view – its pose reader lives and dies with it
     */
    map?: Snippet<[{ size: number; wide: boolean }]>;
  } = $props();

  // ── The Map (#474): one setting per person, like the panel itself; a narrow panel (32rem or less) makes it a tab ──
  const MAP_KEY = "osct-editor-mix-map";
  let mapOn = $state(untrack(() => { try { return localStorage.getItem(MAP_KEY) === "1"; } catch { return false; } }));
  const setMap = (next: boolean) => {
    mapOn = next;
    try { localStorage.setItem(MAP_KEY, next ? "1" : "0"); } catch { /* a private window: kept for this page only */ }
  };
  let section = $state<HTMLElement>();
  let width = $state(0);
  $effect(() => {
    if (!section || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => (width = entry.contentRect.width));
    observer.observe(section);
    return () => observer.disconnect();
  });
  const rem = () => typeof document === "undefined" ? 16 : parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const narrow = $derived(width > 0 && width <= 32 * rem());
  const showMap = $derived(!!map && mapOn);
  /** The strips (and their meters) are off screen while a narrow panel shows its Map tab */
  const stripsShown = $derived(!(narrow && showMap));

  const meters = new MixMeters((at, exp, frames) => open(at, exp, frames));
  const keyOf = (bus: string) => `${scope}|${bus}`;
  /** Master's meter is the scope's too: another scene closes it with the others and opens it again */
  const MASTER = $derived(`${scope}|master`);
  let hidden = $state(typeof document !== "undefined" && document.visibilityState === "hidden");
  const targets = $derived<MeterTarget[]>(hidden || !stripsShown ? [] : [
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
    if (hidden || !stripsShown) return;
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

<section class="mix" aria-label="Mix" bind:this={section}>
  <div class="head">
    <nav class="levels" aria-label="Mix levels" data-help-name="Mix levels"
      data-help="The Mix's open level and the ones above it: the experience, a group of scenes, a scene, and the sound groups entered. A tab opens its level in the Mix – and in Logic while the Logic panel is open (the two follow each other). A group strip's › enters the group.">
      {#each levels as level, i (level.key)}
        {#if i < levels.length - 1}
          <button type="button" class="level" onclick={level.go} title="Open this level">{level.label}</button>
        {:else}
          <span class="level on" aria-current="location">{level.label}</span>
        {/if}
      {/each}
    </nav>
    <span class="space"></span>
    {#if map}
      {#if narrow}
        <span class="view"><Segmented options={["strips", "map"] as const} value={showMap ? "map" : "strips"} labels={{ strips: "Strips", map: "Map" }} label="Mix view"
          onchange={view => setMap(view === "map")} /></span>
      {:else}
        <span class="switch-row" data-help-name="Map"
          data-help="Shows the spatial map beside the strips: the open scene's spatial sources seen from above, the listener (the stage's camera) in the middle. Read-only – a dot selects its Spatial Source."><span class="small muted">Map</span><Toggle
          on={showMap} label="Map" onchange={setMap} /></span>
      {/if}
    {/if}
    {#if !empty && stripsShown}
      <button type="button" class="add" disabled={!editable} onclick={onadd} data-help-name="+ Bus"
        data-help="Adds a bus to this level, wired to the level's end (the group's own bus, the scene's bus, or Master on the experience), and selects it. Wire sounds into it on the canvas.">+ Bus</button>
    {/if}
  </div>
  {#if notice}<p class="notice small muted" role="status">{notice}</p>{/if}
  {#if stripsShown}
  <div class="strips" bind:this={scroller} onscroll={edges} style:--pinned={showMap ? "calc(6.5rem + 224px)" : undefined}>
    <i class="fade left" class:on={fade.left} aria-hidden="true"></i>
    {#each strips as strip (strip.bus)}
      {@const v = values[strip.bus]}
      <MixStrip label={strip.label} word={strip.word} colour={colours[strip.bus]} spatial={strip.spatial} enter={strip.enter} selectable={!!strip.select}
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
    {#if showMap && map}
      <aside class="mappane" aria-label="Spatial map">
        <div class="mh"><b>Map</b><span class="small muted">{outputMode === "headphones" ? "Headphones" : "Speakers"}</span></div>
        {@render map({ size: 224, wide: false })}
      </aside>
    {/if}
    <MixStrip label="Master" master colour={masterColour} selectable={false} reading={meters.readings[MASTER]} {ceiling} {outputMode} {onoutput} onclear={() => meters.clear(MASTER)} />
  </div>
  {:else if map}
    <div class="maptab" aria-label="Spatial map" role="region">
      <div class="mh"><b>Map</b><span class="small muted">{outputMode === "headphones" ? "Headphones" : "Speakers"} · from the stage's camera</span></div>
      {@render map({ size: Math.max(200, Math.min(320, Math.floor(width) - 16)), wide: false })}
    </div>
  {/if}
</section>

<style>
  .mix { display: flex; flex-direction: column; flex: 1; min-height: 0; background: var(--surface); min-width: 0; }
  .head { height: 1.75rem; display: flex; align-items: center; gap: .5rem; padding: 0 .5rem; background: var(--surface-head); border-bottom: 1px solid var(--line); white-space: nowrap; min-width: 0; }
    .notice { margin: 0; padding: .125rem .5rem; border-bottom: 1px solid var(--line); overflow-wrap: anywhere; }
  .levels { display: flex; gap: .125rem; min-width: 0; overflow: hidden; }
  .level { height: 1.25rem; padding: 0 .375rem; display: inline-flex; align-items: center; color: var(--muted); border: 0; background: none; font: inherit; cursor: pointer;
    overflow: hidden; text-overflow: ellipsis; max-width: 10rem; }
  @media (hover: hover) { button.level:hover { color: var(--text); background: var(--hover-background); } }
  .level.on { color: var(--text); background: var(--pressed-background); cursor: default; }
  .strips { flex: 1; min-height: 0; display: flex; align-items: flex-start; overflow: auto; min-width: 0; }
  /* every strip as tall as the panel's room (their rows align from the top, DESIGN §9) */
  .strips > :global(.strip) { align-self: stretch; }
  .fade { position: sticky; flex: none; width: 1rem; z-index: 6; pointer-events: none; opacity: 0; transition: opacity .15s; }
  .fade.on { opacity: 1; }
  .fade.left { left: 0; margin-right: -1rem; background: linear-gradient(90deg, var(--surface), transparent); }
  /* just left of the pinned Master (6.5rem) */
  .fade.right { right: var(--pinned, 6.5rem); margin-left: -1rem; background: linear-gradient(270deg, var(--surface), transparent); }
  @media (prefers-reduced-motion: reduce) { .fade { transition: none; } }
  .gap { flex: 1; min-width: .75rem; display: flex; align-items: center; justify-content: center; padding: .5rem; }
  .empty { display: flex; flex-direction: column; align-items: center; gap: .625rem; text-align: center; }
  .empty p { margin: 0; }
  .space { flex: 1; }
  .switch-row { display: inline-flex; align-items: center; gap: .25rem; }
  /* The view's tabs and + Bus keep their size on one line; the level tabs give way (they are cut with an ellipsis, the open
     one last) – nothing in the head wraps or overlaps, however narrow the panel (#477) */
  .view, .switch-row, .add { flex: none; }
  .view :global(.seg) { flex-wrap: nowrap; }
  .view :global(.pill) { white-space: nowrap; }
  .levels > .level { flex: 0 1 auto; min-width: 1.5rem; }
  .levels > .level.on { flex-shrink: 0; max-width: 8rem; }
  /* the Map pane: pinned left of Master like it, the strips scroll under it (design M15) */
  .mappane { flex: none; width: 224px; position: sticky; right: 6.5rem; z-index: 5; align-self: stretch; display: flex; flex-direction: column;
    background: var(--surface); border-left: 1px solid var(--line); overflow-y: auto; }
  .mh { height: 1.5rem; flex: none; display: flex; align-items: center; gap: .375rem; padding: 0 .5rem; background: var(--surface-head); border-bottom: 1px solid var(--line); white-space: nowrap; }
  .mh b { font-weight: 600; }
  .maptab { flex: 1; min-height: 0; overflow: auto; display: flex; flex-direction: column; }
  .maptab :global(.map) { align-items: stretch; }
  .add { height: 1.25rem; padding: 0 .5rem; border: 0; background: none; color: var(--muted); font: inherit; cursor: pointer; white-space: nowrap; }
  .empty .add { height: 1.75rem; padding: 0 .625rem; background: var(--control-background); color: var(--text); }
  @media (hover: hover) { .add:not(:disabled):hover { color: var(--text); background: var(--hover-background); } }
  .add:disabled { opacity: .5; cursor: default; }
  @media (pointer: coarse) {
    .head { height: 2.75rem; }
    .level, .add { height: 2.75rem; }
  }
</style>
