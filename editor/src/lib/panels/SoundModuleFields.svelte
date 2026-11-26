<script lang="ts">
  import { defaultFace, type FacePatch, type InterfaceItem, soundModuleSpec, type SoundData, type SoundLink, type SoundModuleData, type SoundSignal } from "@shared/types/sound";
  import { library } from "#lib/library.svelte.js";
  import { fileNameOf } from "#lib/library-place.js";
  import FaceControl from "#lib/components/FaceControl.svelte";
  import ScrubNumber from "#lib/components/ScrubNumber.svelte";
  import Segmented from "#lib/components/Segmented.svelte";
  import Toggle from "#lib/components/Toggle.svelte";

  let { module, exposed, face, read, at, sound, nodeSources = {}, onchange, ontrigger, onlinks }: {
    module: SoundModuleData;
    exposed?: Record<string, InterfaceItem>;
    face?: FacePatch;
    read?: (item: string, samples?: Float32Array<ArrayBuffer>) => number | undefined;
    at?: string;
    sound?: SoundData;
    nodeSources?: Record<string, SoundModuleData>;
    onlinks?: (links: SoundLink[]) => void;
    ontrigger?: (item: string) => void;
    onchange: (values: NonNullable<SoundModuleData["values"]>) => void;
  } = $props();
  const items = $derived(Object.entries(exposed ?? soundModuleSpec(module.module)?.interface ?? {}).map(([name,spec],i) => ({
    name,spec,face:{...defaultFace(spec,i,"inspector"),...face?.[name]}
  })).sort((a,b)=>a.face.order-b.face.order));
  const set = (key: string, value: string | number | boolean) => onchange({ ...module.values, [key]: value });
  const feeds = (item: string) => sound?.links.filter(link => link.to.at === at && link.to.item === item) ?? [];
  const wireLabel = (link: SoundLink) => "event" in link.from ? link.from.event : `${link.from.at} · ${link.from.item}`;
  const outletChoices = (signal: SoundSignal) => Object.entries({ ...sound?.modules, ...nodeSources }).flatMap(([address, module]) =>
    Object.entries(soundModuleSpec(module.module)?.interface ?? {})
      .filter(([, item]) => item.direction === "out" && item.signal === signal)
      .map(([item]) => ({ at: address, item })));
  const updateFeed = (link: SoundLink, depth?: number) => {
    if (!sound) return;
    onlinks?.(depth === undefined ? sound.links.filter(item => item !== link)
      : sound.links.map(item => item === link ? { ...item, depth } : item));
  };
  const mapFeed = (wire: SoundLink, patch: Partial<SoundLink>) => {
    if (sound) onlinks?.(sound.links.map(link => link === wire ? { ...link, ...patch } : link));
  };
  const waveforms = ["sine", "square", "saw", "random"];
</script>

{#if module.module === "sampler"}
  {@const current = typeof module.values?.sample === "string" ? module.values.sample : ""}
  <div class="sound-row">
    <span>Sample</span>
    <select aria-label="Sample" value={current} onchange={event => set("sample", event.currentTarget.value)}>
      {#if current}<option value={current}>{fileNameOf(current)}</option>{:else}<option value="" disabled>Choose an audio asset</option>{/if}
      {#each library.assets.filter(asset => asset.kind === "audio" && asset.url !== current) as asset (asset.url)}
        <option value={asset.url}>{fileNameOf(asset.url)}</option>
      {/each}
    </select>
  </div>
{/if}
{#if module.module === "lfo"}
  <div class="sound-row"><span>Wave</span><Segmented options={waveforms} value={String(module.values?.wave ?? "sine")} onchange={value => set("wave", value)} /></div>
  <div class="sound-row"><span>Invert</span><Toggle label="Invert" on={module.values?.invert === true} onchange={value => set("invert", value)} /></div>
{/if}
{#each items as {name,spec:item,face:entry}, i (name)}
  {#if entry.section && entry.section !== items[i-1]?.face.section}<h4>{entry.section}</h4>{/if}
  {#if face?.[name]?.control || item.direction === "out"}
    {#if entry.control !== "none"}<div class="sound-row"><span>{name}</span>
      <FaceControl kind={entry.control} label={name} spec={item} value={Number(module.values?.[name] ?? item.default ?? 0)}
        read={samples => read?.(name, samples)} change={v => set(name,v)} fire={() => ontrigger?.(name)} />
    </div>{/if}
  {:else if item.signal === "event" && ontrigger}
    <div class="sound-row"><span>{name}</span><button type="button" class="pill framed" onclick={() => ontrigger?.(name)}>Fire</button></div>
  {:else if item.signal === "control"}
    <div class="sound-row">
      <span>{name}</span>
      <ScrubNumber value={Number(module.values?.[name] ?? item.default ?? 0)}
        min={item.min} max={item.max} fallback={item.default ?? 0} unit={item.unit}
        step={.01} label={name} oninput={value => set(name, value)} />
    </div>
  {/if}
  {#if entry.port && at && sound && onlinks && item.direction !== "out"}
    {@const sources = outletChoices(item.signal).filter(source => !feeds(name).some(link =>
      "item" in link.from && source.at === link.from.at && source.item === link.from.item))}
    {#each feeds(name) as link (link)}
      <div class="sound-row feed">
        <span>{name}</span>
        <div>
          <span>{wireLabel(link)}</span>
          {#if item.signal === "control"}
            <ScrubNumber value={link.depth ?? 1} min={-1} max={1} step={.01} fallback={1} label={`${name} depth`}
              oninput={depth => updateFeed(link, depth)} />
          {/if}
          {#if item.signal === "control"}
            <details><summary>Map</summary>
              <label>Range <input type="checkbox" checked={!!link.range} onchange={e => mapFeed(link, { range: e.currentTarget.checked ? [0, item.max ?? 1] : undefined })} /></label>
              {#if link.range}
                <label>From <input type="number" step="any" value={link.range[0]} onchange={e => Number.isFinite(e.currentTarget.valueAsNumber) && mapFeed(link, { range: [e.currentTarget.valueAsNumber, link.range![1]] })} /></label>
                <label>To <input type="number" step="any" value={link.range[1]} onchange={e => Number.isFinite(e.currentTarget.valueAsNumber) && mapFeed(link, { range: [link.range![0], e.currentTarget.valueAsNumber] })} /></label>
              {/if}
              <label>Curve <select value={link.curve ?? "linear"} onchange={e => mapFeed(link, { curve: e.currentTarget.value as SoundLink["curve"] })}>
                {#each ["linear", "ease-in", "ease-out"] as curve}<option value={curve}>{curve}</option>{/each}
              </select></label>
            </details>
          {/if}
          <button type="button" class="pill" aria-label={`Disconnect ${wireLabel(link)}`} onclick={() => updateFeed(link)}>×</button>
        </div>
      </div>
    {/each}
    {#if sources.length}
      <div class="sound-row feed">
        <span>{name}</span>
        <select aria-label={`Feed ${name}`} value="" onchange={event => {
          const source = sources[Number(event.currentTarget.value)];
          if (!source) return;
          const links = item.accepts === "one" ? sound!.links.filter(link => link.to.at !== at || link.to.item !== name) : sound!.links;
          onlinks?.([...links, { from: source, to: { at: at!, item: name }, ...(item.signal === "control" ? { depth: 1 } : {}) }]);
        }}>
          <option value="" disabled>＋ feed</option>
          {#each sources as source, index (JSON.stringify(source))}
            <option value={index}>{source.at} · {source.item}</option>
          {/each}
        </select>
      </div>
    {/if}
  {/if}
{/each}

<style>
  .sound-row { display: grid; grid-template-columns: 5rem minmax(0, 1fr); align-items: center; gap: .5rem; min-height: 1.75rem; }
  .feed { color: var(--muted); }
  .feed > div { display: flex; align-items: center; gap: .25rem; }
  select { width: 100%; }
</style>
