<script lang="ts">
  import { soundModuleSpec, type SoundComponentData, type SoundPore } from "@shared/types/sound";
  import ScrubNumber from "#lib/components/ScrubNumber.svelte";
  import Toggle from "#lib/components/Toggle.svelte";
  import type { Stage } from "#lib/stage/stage.svelte.js";

  let { stage, target, path, module, onchange }: {
    stage: Stage; target: string; path: number[]; module: SoundComponentData; onchange: (pores: SoundPore[]) => void;
  } = $props();
  const items = $derived(soundModuleSpec(module.module)?.interface ?? {});
  const pores = $derived(module.body?.pores ?? []);
  let item = $state("");
  let picking = $state(false);
  let zone = $state<"mesh" | "point">("mesh");
  let suggestions = $state<SoundPore[]>([]);
  const replace = (index: number, patch: Partial<SoundPore>) => onchange(pores.map((p, i) => i === index ? { ...p, ...patch } : p));
  const defaultGesture = (name: string): SoundPore["gesture"] =>
    items[name]?.signal === "event" ? "press" : items[name]?.signal === "control" && items[name]?.direction !== "out" ? "slide" : undefined;
  function suggest() {
    const clips = stage.timeline(target, path)?.clips.map(c => c.name) ?? [];
    const proposed: SoundPore[] = [];
    for (const mesh of stage.soundMeshes(target, path)) {
      const match = /^pore\.(control|audio|event)\.(.+)$/.exec(mesh.name);
      if (!match || items[match[2]]?.signal !== match[1]) continue;
      const name = match[2];
      const gesture = mesh.gesture && ["slide","pull","turn","tilt"].includes(mesh.gesture) && defaultGesture(name) === "slide"
        ? mesh.gesture as SoundPore["gesture"] : defaultGesture(name);
      const pore: SoundPore = { item: name, meshes: [mesh.mesh], gesture };
      if (gesture === "tilt") {
        if (!mesh.yItem || !items[mesh.yItem]) continue;
        pore.yItem = mesh.yItem;
      }
      if (Array.isArray(mesh.range) && mesh.range.length === 2 && mesh.range.every(Number.isFinite) && mesh.range[0] < mesh.range[1]) pore.range = mesh.range;
      if (mesh.spring === true) pore.spring = true;
      if (clips.includes("drive." + name)) pore.clip = "drive." + name;
      if (!pores.some(p => p.item === name && p.meshes?.includes(mesh.mesh))) proposed.push(pore);
    }
    suggestions = proposed;
  }
  $effect(() => {
    if (!picking || !item) return;
    return stage.pickSoundMesh(target, path, (mesh, point) => {
      picking = false;
      const prior = pores.findIndex(p => p.item === item);
      if (zone === "mesh" && prior >= 0) replace(prior, { meshes: [...new Set([...(pores[prior].meshes ?? []), mesh])] });
      else onchange([...pores, { item, ...(zone === "mesh" ? { meshes: [mesh] } : { point, radius: .08 }), gesture: defaultGesture(item) }]);
    });
  });
</script>
<details data-body-face>
  <summary>Body face · {pores.length} pores</summary>
  {#each pores as pore, i}
    {@const min = pore.range?.[0] ?? items[pore.item]?.min ?? 0}
    {@const max = pore.range?.[1] ?? items[pore.item]?.max ?? 1}
    <fieldset><legend>{pore.item}</legend>
      <span>{pore.meshes?.join(", ") || pore.point?.map(x => x.toFixed(2)).join(", ")}</span>
      {#if defaultGesture(pore.item) === "slide"}
        <select aria-label="Gesture" value={pore.gesture ?? ""} onchange={e => {
          const gesture = e.currentTarget.value as SoundPore["gesture"];
          const yItem = Object.keys(items).find(name => name !== pore.item && defaultGesture(name) === "slide");
          replace(i, { gesture: gesture || undefined, yItem: gesture === "tilt" ? yItem : undefined });
        }}>
          <option value="">Socket</option>
          {#each ["turn","slide","pull","tilt"] as gesture}<option value={gesture} disabled={gesture === "tilt" && !Object.keys(items).some(name => name !== pore.item && defaultGesture(name) === "slide")}>{gesture}</option>{/each}
        </select>
        {#if pore.gesture === "tilt"}
          <label>Y <select value={pore.yItem} onchange={e => replace(i,{ yItem:e.currentTarget.value })}>
            {#each Object.keys(items).filter(name => name !== pore.item && defaultGesture(name) === "slide") as name}<option>{name}</option>{/each}
          </select></label>
        {/if}
        <div class="range">
          <span>Min</span><ScrubNumber precise label={pore.item + " range minimum"} value={min}
            step={.01} validate={v => v < max ? null : "must be below Max"}
            onchange={value => { if (value !== min) replace(i, { range: [value, max] }); }}/>
          <span>Max</span><ScrubNumber precise label={pore.item + " range maximum"} value={max}
            step={.01} validate={v => v > min ? null : "must be above Min"}
            onchange={value => { if (value !== max) replace(i, { range: [min, value] }); }}/>
        </div>
        <span>Spring</span><Toggle label={pore.item + " spring"} on={pore.spring ?? false} onchange={spring => replace(i, { spring })}/>
      {/if}
      <label>Clip <select value={pore.clip ?? ""} onchange={e => replace(i, { clip:e.currentTarget.value || undefined })}>
        <option value="">None</option>
        {#each stage.timeline(target, path)?.clips ?? [] as clip}<option>{clip.name}</option>{/each}
      </select></label>
      <button type="button" onclick={() => onchange(pores.filter((_, j) => j !== i))}>Remove pore</button>
    </fieldset>
  {/each}
  <select aria-label="Interface item" bind:value={item}><option value="">Select item</option>{#each Object.keys(items) as name}<option>{name}</option>{/each}</select>
  <select aria-label="Zone" bind:value={zone}><option value="mesh">Whole mesh</option><option value="point">Point on mesh</option></select>
  <button type="button" disabled={!item} onclick={() => picking = !picking}>{picking ? "Cancel placement" : "Place on model"}</button>
  <button type="button" onclick={suggest}>Find named pores</button>
  {#each suggestions as p}<button type="button" onclick={() => { onchange([...pores,p]); suggestions = suggestions.filter(entry => entry !== p); }}>Map {p.meshes?.join(", ")} to {p.item}</button>{/each}
</details>

<style>
  .range { display: grid; grid-template-columns: auto minmax(0, 1fr) auto minmax(0, 1fr); align-items: center; gap: .3rem; }
</style>
