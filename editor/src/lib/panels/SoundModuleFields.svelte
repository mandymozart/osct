<script lang="ts">
  import { resolveSoundPort, type SampleWaveformDisplay, type FacePatch, type InterfaceItem, soundModuleSpec, type SoundData, type SoundLink, type SoundModuleData, type SoundModuleSpec, type SoundSignal } from "@shared/types/sound";
  import type { LibraryPick } from "#lib/library-pick.js";
  import { library } from "#lib/library.svelte.js";
  import { fileNameOf } from "#lib/library-place.js";
  import { plugins } from "#lib/plugins.svelte.js";
  import WireMapping from "./WireMapping.svelte";
  import SampleWaveform from "#lib/components/faces/SampleWaveform.svelte";
  import FaceControl from "#lib/components/faces/FaceControl.svelte";
  import { soundSetting, withSoundSetting, soundFaceItems, displayBase, waveformSource, type SoundFaceEntry } from "#lib/logic/sound-face.js";
  import { soundRanges } from "#lib/logic/sound-ranges.js";
  import Segmented from "#lib/components/Segmented.svelte";
  import Toggle from "#lib/components/Toggle.svelte";

  let { module, exposed, face, read, at, sound, nodeSources = {}, onchange, ontrigger, onlinks, onpickfile, onsrc }: {
    module: SoundModuleData;
    onsrc?: (src: string) => void;
    onpickfile?: (pick: Omit<LibraryPick, "oncancel">) => void;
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
  const registered = $derived.by(() => { void plugins.version; return soundModuleSpec(module.module); });
  const items = $derived(soundFaceItems(exposed ? { interface: exposed } : registered ?? { interface: {} }, "inspector", face));
  const groups = $derived.by(() => {
    type Group = { name: string; section?: string; ports: Extract<SoundFaceEntry, { type: "port" }>[]; display?: SampleWaveformDisplay };
    const groups: Group[] = [];
    for (const item of items) {
      const section = item.face.section;
      if (item.type === "display") {
        if (item.face.control === "wave") groups.push({ name: item.name, section, ports: [], display: item.display });
        continue;
      }
      const last = groups.at(-1);
      if (item.face.control === "knob" && last?.ports[0]?.face.control === "knob" && last.section === section) last.ports.push(item);
      else groups.push({ name: item.name, section, ports: [item] });
    }
    return groups;
  });
  const setting = (name: string, spec: InterfaceItem) => {
    const end = at && resolveSoundPort({ at, item: name }, sound?.compounds);
    const member = end && (sound?.modules[end.at] ?? nodeSources[end.at]);
    return end && member && exposed ? soundSetting(member, end.item, spec) : soundSetting(module, name, spec);
  };
  const rangeFor = $derived.by(() => { void plugins.version; return soundRanges(sound, nodeSources); });
  const set = (key: string, value: string | number | boolean | null) => onchange(withSoundSetting(module.values, key, value));
  const feeds = (item: string) => {
    const target = at && resolveSoundPort({ at, item }, sound?.compounds);
    if (!target) return [];
    return sound?.links.filter(link => {
      const to = resolveSoundPort(link.to, sound.compounds);
      return to?.at === target.at && to.item === target.item;
    }) ?? [];
  };
  const fedBy = (links: SoundLink[], source: { at: string; item: string }) => links.some(link => {
    const end = "item" in link.from && resolveSoundPort(link.from, sound?.compounds);
    return end && end.at === source.at && end.item === source.item;
  });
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

  const fields = $derived(Object.entries<NonNullable<SoundModuleSpec["fields"]>[string]>({
    ...(registered?.src === "audio" && { src: { kind: "audio" as const, label: "Sample" } }),
    ...registered?.fields,
  }));
  const chooseFile = (key: string, url: string) => key === "src" && registered?.src ? onsrc?.(url) : set(key, url);
</script>

{#each fields as [key, field] (key)}
  {@const value = key === "src" && registered?.src ? module.src ?? module.values?.sample : module.values?.[key]}
  <div class="sound-row">
    <span>{field.label}</span>
    {#if field.kind === "audio"}
      {@const current = typeof value === "string" ? value : ""}
      <div class="sample-file"><select class="field" aria-label={field.label} value={current} onchange={event => chooseFile(key, event.currentTarget.value)}>
        {#if current}<option value={current}>{library.bySrc(current)?.name ?? fileNameOf(current)}</option>{:else}<option value="" disabled>Choose an audio asset</option>{/if}
        {#each library.assets.filter(asset => asset.kind === "audio" && asset.url !== current) as asset (asset.url)}
          <option value={asset.url}>{asset.name}</option>
        {/each}
      </select>
        {#if onpickfile}
          <button type="button" class="pill framed" aria-label={`Choose ${field.label} from Library`}
            onclick={() => onpickfile?.({ subject: { for: "src", kind: "audio" }, label: field.label, current,
              onpick: asset => chooseFile(key, asset.url) })}>Library…</button>
        {/if}
      </div>
    {:else if field.kind === "choice" && field.options}
      <Segmented options={field.options} value={String(value ?? field.options[0])} onchange={v => set(key, v)} />
    {:else if field.kind === "toggle"}
      <Toggle label={field.label} on={value === true} onchange={v => set(key, v)} />
    {/if}
  </div>
{/each}
{#each groups as group, index (group.name)}
  {@const first = group.ports[0]}
  {#if group.section && group.section !== groups[index-1]?.section}<h4>{group.section}</h4>{/if}
  {#if group.display}
    <SampleWaveform src={waveformSource(module)} display={group.display} base={key => displayBase(module,key)} read={key => read?.(key)} />
  {:else if first.face.control === "knob"}
    <div class="knobs">
      {#each group.ports as {name, spec} (name)}
        {@const {value, reset} = setting(name, spec)}
        <FaceControl kind="knob" label={name} {spec} {value} {reset} range={at ? rangeFor(at, name, value) : undefined}
          read={() => read?.(name)} inherit={() => set(name, null)} change={v => set(name, v)} fire={() => ontrigger?.(name)} />
      {/each}
    </div>
  {:else if first.face.control !== "none"}
    {@const name = first.name}
    <div class="sound-row"><span>{name}</span>
      {#if first.spec.signal === "event" && first.spec.direction !== "out" && !face?.[name]?.control}
        {#if ontrigger}<button type="button" class="pill framed" onclick={() => ontrigger?.(name)}>Fire</button>{/if}
      {:else}
        <FaceControl kind={first.face.control} label={name} spec={first.spec} value={setting(name, first.spec).value}
          read={samples => read?.(name, samples)} change={v => set(name,v)} fire={() => ontrigger?.(name)} />
      {/if}
    </div>
  {/if}
  {#each group.ports as {name, spec:item, face:entry} (name)}
    {#if entry.port && at && sound && onlinks && item.direction !== "out"}
      {@const sources = outletChoices(item.signal).filter(source => !fedBy(feeds(name), source))}
      {#each feeds(name) as link (link)}
        <div class="sound-row feed">
          <span>{name}</span>
          <div>
            <span>{wireLabel(link)}</span>
            {#if item.signal === "control"}
              <WireMapping wire={link} max={item.max} onchange={patch => mapFeed(link, patch)}/>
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
            const links = item.accepts === "one" ? sound!.links.filter(link => !feeds(name).includes(link)) : sound!.links;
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
{/each}

<style>
  .sound-row { display: grid; grid-template-columns: 5rem minmax(0, 1fr); align-items: center; gap: .5rem; min-height: 1.75rem; }
  .knobs { display: flex; flex-wrap: wrap; align-items: flex-start; gap: .5rem; padding: .25rem 0; }
  .knobs :global(.knob) { min-width: 3.25rem; }
  .sample-file { display: flex; align-items: center; gap: .25rem; }
  .sample-file select { min-width: 0; }
  .feed { color: var(--muted); }
  .feed > div { display: flex; align-items: center; gap: .25rem; }
  select { width: 100%; }
</style>
