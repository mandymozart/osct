<script lang="ts">
  import { FLOOR_DB, HOT_DB, OK_DB, TOP_DB, clipped, levelDb, meterPosition, meterZone } from "@engine/audio/meters";
  import type { Snippet } from "svelte";
  import type { MeterReading } from "#lib/logic/mix-meters.svelte.js";

  /**
   * A strip's meter section (#435, the deck's model – `@engine/audio/meters`): the dB scale, one bar per channel (L, R)
   * after the fader (5px; Master 7px), linear in dB from −48 to +3 with silence at the floor, a peak line that falls back in 0.25 s, the
   * clip lamp above (lit once *max* went above 0 dBFS), the 0 dB line across, and on Master the limiter's ceiling.
   */
  let { reading, ceiling, labels = false, children }: {
    reading?: MeterReading;
    /** Master: the limiter's ceiling (dB), drawn as a dashed line */
    ceiling?: number;
    /** Master: L and R under the bars */
    labels?: boolean;
    /** The fader on the bars (M13 b), on the same scale – the 0 dB line runs across both */
    children?: Snippet;
  } = $props();

  const MARKS = [0, -6, -12, -24, -36, -48];
  /** % from the top of the bar */
  const top = (db: number) => (1 - meterPosition(db)) * 100;
  const lit = $derived(!!reading && (clipped(reading.max[0]) || clipped(reading.max[1])));
  const channels = $derived([0, 1].map(i => {
    const level = levelDb(reading?.current[i] ?? 0), peak = levelDb(reading?.peak[i] ?? 0);
    return { fill: top(level), peak: top(peak), zone: meterZone(peak), silent: peak <= FLOOR_DB };
  }));
  const okEdge = (1 - meterPosition(OK_DB)) * 100, hotEdge = (1 - meterPosition(HOT_DB)) * 100;
</script>

<div class="meter" style:--unity={top(0) / 100} style:--ok-edge="{okEdge}%" style:--hot-edge="{hotEdge}%" aria-hidden="true">
  <div class="scale">
    {#each MARKS as mark (mark)}
      <span class:unity={mark === 0} style:top="{top(mark)}%">{mark === 0 ? "0" : `−${-mark}`}</span>
    {/each}
  </div>
  <div class="bars">
  {#each channels as channel, i (i)}
    <div class="channel" class:wide={labels}>
      <i class="lamp" class:on={lit}></i>
      <div class="bar">
        <i class="fill" style:clip-path="inset({channel.fill}% 0 0 0)"></i>
        {#if !channel.silent}<i class="peak {channel.zone}" style:top="{channel.peak}%"></i>{/if}
        {#if ceiling !== undefined}<i class="ceiling" style:top="{top(ceiling)}%"></i>{/if}
      </div>
      {#if labels}<span class="lr">{i ? "R" : "L"}</span>{/if}
    </div>
  {/each}
  </div>
  {@render children?.()}
</div>

<style>
  /* D4 (M3): the deck's three zones; the editor's signal colours stand in for the deck's (theme-aware) */
  .meter { --ok: var(--signal-control); --hot: var(--signal-vote); --clip: var(--danger);
    --bars: calc(.625rem + 1px); /* two 5px bars and the 1px between – the fader (M13 b) sits on them */
    position: relative; height: 10rem; margin: .375rem .5rem .125rem; display: flex; gap: .25rem; justify-content: center; }
  .bars { display: flex; gap: 1px; }
  .meter::before { content: ""; position: absolute; left: -.25rem; right: -.25rem; z-index: 2; pointer-events: none;
    top: calc(.375rem + (100% - 1.375rem) * var(--unity)); border-top: 1px solid color-mix(in srgb, var(--text) 70%, transparent); }
  .scale { position: relative; width: 1.375rem; margin: .375rem 0 1rem; font-size: .625rem; color: var(--muted); }
  .scale span { position: absolute; right: .125rem; line-height: .625rem; transform: translateY(-50%); }
  .scale span.unity { color: var(--text); font-weight: 600; }
  .channel { position: relative; width: .3125rem; display: flex; flex-direction: column; }
  /* Master: 7px bars with L and R under them */
  .channel.wide { width: .4375rem; }
  .lamp { height: .25rem; flex: none; margin-bottom: .125rem; background: var(--within-background); }
  .lamp.on { background: var(--clip); }
  .bar { position: relative; flex: 1; margin-bottom: 1rem; background: var(--within-background); }
  .fill { position: absolute; inset: 0;
    background: linear-gradient(0deg, var(--ok) 0 calc(100% - var(--ok-edge)), var(--hot) calc(100% - var(--ok-edge)) calc(100% - var(--hot-edge)), var(--clip) calc(100% - var(--hot-edge)) 100%); }
  .peak { position: absolute; left: 0; right: 0; height: 2px; margin-top: -1px; background: var(--ok); }
  .peak.hot { background: var(--hot); }
  .peak.clip { background: var(--clip); }
  .ceiling { position: absolute; left: -3px; right: -3px; border-top: 1px dashed var(--text); z-index: 2; }
  .lr { position: absolute; bottom: 0; left: -.25rem; right: -.25rem; text-align: center; font-size: .625rem; line-height: .625rem; color: var(--muted); }
</style>
