<script lang="ts">
  import type { SoundLink } from "@shared/types/sound";
  import ScrubNumber from "#lib/components/ScrubNumber.svelte";
  import Segmented from "#lib/components/Segmented.svelte";
  import Toggle from "#lib/components/Toggle.svelte";

  let { wire, max = 1, onchange }: {
    wire: SoundLink; max?: number; onchange: (patch: Partial<Pick<SoundLink, "depth" | "range" | "curve">>) => void;
  } = $props();
</script>

<div class="mapping">
  <span>Depth</span><ScrubNumber label="Wire depth" strict min={-1} max={1} fallback={1} step={.01}
    value={wire.depth ?? 1} oninput={depth => onchange({depth})}/>
  <Toggle label="Range" on={!!wire.range} onchange={on => onchange({range: on ? [0,max] : undefined})}/>
  {#if wire.range}
    <span>From</span><ScrubNumber label="Range from" value={wire.range[0]} step={.01} fallback={0}
      oninput={from => onchange({range:[from,wire.range![1]]})}/>
    <span>To</span><ScrubNumber label="Range to" value={wire.range[1]} step={.01} fallback={max}
      oninput={to => onchange({range:[wire.range![0],to]})}/>
  {/if}
  <Segmented label="Curve" options={["linear","ease-in","ease-out"] as const} value={wire.curve ?? "linear"}
    onchange={curve => onchange({curve})}/>
</div>

<style>
  .mapping { display: flex; flex-wrap: wrap; align-items: center; gap: .3rem; }
</style>
