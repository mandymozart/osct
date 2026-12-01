<script lang="ts">
  import { resolveSoundPort, type SampleWaveformDisplay, type FacePatch, type InterfaceItem, soundModuleSpec, type SoundData, type SoundLink, type SoundModuleData, type SoundModuleSpec, type SoundSignal } from "@shared/types/sound";
  import type { LibraryPick } from "#lib/library-pick.js";
  import { library } from "#lib/library.svelte.js";
  import { fileNameOf } from "#lib/library-place.js";
  import { plugins } from "#lib/plugins.svelte.js";
  import { soundSourceLabels, type InspectorSoundNode } from "#lib/logic/sound-source-labels.js";
  import type { DeckSignal } from "#lib/logic/signals.js";
  import FaceCableDrawer from "#lib/components/faces/FaceCableDrawer.svelte";
  import SampleWaveform from "#lib/components/faces/SampleWaveform.svelte";
  import FaceControl from "#lib/components/faces/FaceControl.svelte";
  import StickPad from "#lib/components/faces/StickPad.svelte";
  import { soundKnobSetting, withSoundSetting, soundFaceItems, displayBase, waveformSource, type SoundFaceEntry } from "#lib/logic/sound-face.js";
  import { soundRanges } from "#lib/logic/sound-ranges.js";
  import { videoKey, type VideoChoice } from "#lib/logic/video-placements.js";
  import Segmented from "#lib/components/Segmented.svelte";
  import Knob from "#lib/components/faces/Knob.svelte";
  import Toggle from "#lib/components/Toggle.svelte";
  import { vibrationPattern } from "@shared/types/vibration-pattern";

  let { module, exposed, controls, face, read, at, sound, nodeSources = {}, cardColours = {}, stickDisabled = false, videos = [], onvideo, onchange, ontrigger, onlinks, onpickfile, onsrc }: {
    module: SoundModuleData;
    videos?: VideoChoice[];
    onvideo?: (placement: NonNullable<SoundModuleData["videoPlacement"]>) => void;
    onsrc?: (src: string) => void;
    onpickfile?: (pick: Omit<LibraryPick, "oncancel">) => void;
    exposed?: Record<string, InterfaceItem>;
    controls?: Record<string, { label: string; default: number }>;
    face?: FacePatch;
    read?: (item: string, samples?: Float32Array<ArrayBuffer>) => number | undefined;
    at?: string;
    sound?: SoundData;
    cardColours?: Record<string, DeckSignal | null>;
    nodeSources?: Record<string, InspectorSoundNode>;
    stickDisabled?: boolean;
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
  const stickGroup = $derived.by(() => {
    if (module.module !== "stick") return;
    const axisGroup = (name: string) => groups.findIndex(group => group.ports.some(port =>
      port.name === name && port.face.control === "knob"));
    const x = axisGroup("x"), y = axisGroup("y");
    if (x >= 0 && y >= 0) return groups[Math.min(x, y)];
  });
  const setting = (name: string, spec: InterfaceItem) => {
    const end = at && resolveSoundPort({ at, item: name }, sound?.compounds);
    const member = end && (sound?.modules[end.at] ?? nodeSources[end.at]);
    const base = end && member && exposed ? soundKnobSetting(member, end.item, spec) : soundKnobSetting(module, name, spec);
    return { ...base, reset: controls?.[name]?.default ?? base.reset };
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
  const sourceLabel = $derived.by(() => { void plugins.version; return soundSourceLabels(sound, nodeSources, cardColours); });
  const outletChoices = (signal: SoundSignal) => Object.entries({ ...sound?.modules, ...nodeSources }).flatMap(([address, module]) =>
    Object.entries(soundModuleSpec(module.module)?.interface ?? {})
      .filter(([, item]) => item.direction === "out" && item.signal === signal)
      .map(([item]) => ({ at: address, item })));
  const owner = $props.id();
  let selection = $state<{ at: string; type: string; name: string; from?: SoundLink["from"] }>();
  const selected = $derived(selection?.at === at && selection?.type === module.module ? selection?.name : undefined);
  const select = (name: string, from?: SoundLink["from"]) => { selection = at ? { at, type: module.module, name, from } : undefined; };
  const inlets = $derived(items.filter((item): item is Extract<SoundFaceEntry, {type:"port"}> =>
    item.type === "port" && item.face.port && item.spec.direction !== "out"));
  function destinations(name: string, signal: SoundSignal, wire: SoundLink) {
    return inlets.filter(inlet => {
      if (inlet.name === name || inlet.spec.signal !== signal) return false;
      const incoming = feeds(inlet.name);
      if (incoming.includes(wire) || (inlet.spec.accepts === "one" && incoming.length)) return false;
      const source = "item" in wire.from && resolveSoundPort(wire.from, sound?.compounds);
      return source ? !fedBy(incoming, source) : !incoming.some(other =>
        "event" in other.from && "event" in wire.from && other.from.at === wire.from.at && other.from.event === wire.from.event);
    }).map(inlet => inlet.name);
  }
  const detach = (wire: SoundLink) => { if (sound) onlinks?.(sound.links.filter(link => link !== wire)); };
  const mapFeed = (wire: SoundLink, patch: Partial<SoundLink>) => {
    if (sound) onlinks?.(sound.links.map(link => link === wire ? { ...link, ...patch } : link));
  };

  const fields = $derived(Object.entries<NonNullable<SoundModuleSpec["fields"]>[string]>({
    ...(registered?.src === "audio" && { src: { kind: "audio" as const, label: "Sample" } }),
    ...registered?.fields,
  }));
  // A haptic's pattern (#443): saved only when the whole text is valid; empty = omitted (10 ms). Editing never vibrates.
  let patternDraft = $state<{ key: string; text: string }>();
  const draftKey = (key: string) => `${at ?? ""}:${key}`;
  const patternInvalid = (key: string) => patternDraft?.key === draftKey(key) && !!patternDraft.text && !vibrationPattern({ pattern: patternDraft.text });
  const commitPattern = (key: string, text: string) => {
    patternDraft = { key: draftKey(key), text };
    if (!text) set(key, null);
    else if (vibrationPattern({ pattern: text })) set(key, text);
  };
  const chooseFile = (key: string, url: string) => key === "src" && registered?.src ? onsrc?.(url) : set(key, url);
</script>

{#snippet socket(port: Extract<SoundFaceEntry, {type:"port"}>)}
  {#if port.face.port && at && sound && onlinks && port.spec.direction !== "out"}
    {@const count = feeds(port.name).length}
    <button type="button" class="socket" style:--cable={'var(--signal-' + port.spec.signal + ')'}
      id={owner + "-socket-" + port.name} data-inlet={port.name} data-owner={owner} aria-label={'Cables for ' + port.name}
      title={port.name + ' · ' + count + ' connected'} aria-expanded={selected === port.name}
      aria-controls={selected === port.name ? owner + '-cables' : undefined}
      onclick={()=>{ if (selected === port.name) selection=undefined; else select(port.name); }}>
      <i class:filled={count>0}></i><span>{count || '+'}</span>
    </button>
  {/if}
{/snippet}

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
    {:else if field.kind === "number"}
      <Knob label={field.label} showLabel={false} value={typeof value === "number" ? value : field.default} min={field.min} max={field.max} reset={field.default} onchange={v => set(key, v)} />
    {:else if field.kind === "vibrationPattern"}
      {@const current = patternDraft?.key === draftKey(key) ? patternDraft.text : typeof value === "string" ? value : ""}
      <div class="pattern">
        <input class="field" aria-label={field.label} placeholder="10" inputmode="numeric" spellcheck="false" value={current}
          aria-invalid={patternInvalid(key)} title="Milliseconds on, off, on … – up to 15, an odd count, each 1–500, together at most 2000"
          oninput={event => commitPattern(key, event.currentTarget.value)} />
        {#if patternInvalid(key)}<small role="status">Not saved: 1–15 numbers (odd count), each 1–500 ms, together ≤ 2000 ms, separated by commas</small>{/if}
      </div>
    {:else if field.kind === "toggle"}
      <Toggle label={field.label} on={value === true} onchange={v => set(key, v)} />
    {/if}
  </div>
{/each}
{#if module.module === "follower" && module.values?.mode === "play-state" && onvideo}
  {@const current = videoKey(module.videoPlacement)}
  {@const stale = current && !videos.some(v => videoKey(v.placement) === current)}
  <label class="sound-row"><span>Video placement</span>
    <select class="field" aria-label="Video placement" value={current} onchange={e => {
      const choice = videos.find(v => videoKey(v.placement) === e.currentTarget.value);
      if (choice) onvideo?.(choice.placement);
    }}>
      <option value="" disabled>Choose a video placement</option>
      {#if stale}<option value={current} disabled>Unavailable · {module.videoPlacement?.nodeId}</option>{/if}
      {#each videos as v (videoKey(v.placement))}<option value={videoKey(v.placement)}>{v.label}</option>{/each}
    </select>
  </label>
  {#if !current || stale}<p role="status">Choose an available video placement before publishing.</p>{/if}
{/if}
{#each groups as group, index (group.name)}
  {@const first = group.ports[0]}
  {#if group.section && group.section !== groups[index-1]?.section}<h4>{group.section}</h4>{/if}
  {#if group.display}
    <SampleWaveform src={waveformSource(module)} display={group.display} base={key => displayBase(module,key)} read={key => read?.(key)} />
  {:else if first.face.control === "knob"}
    <div class="knobs">
      {#each group.ports as port (port.name)}
        {@const {name,spec} = port}
        {@const {value, reset, asset} = setting(name, spec)}
        <div class="dial" class:stick-axis={module.module === "stick" && (name === "x" || name === "y")}><FaceControl kind="knob" label={controls?.[name]?.label ?? name} {spec} {value} {reset} {asset} db={(module.module === "bus" || module.module === "vca") && name === "gain"} range={at ? rangeFor(at, name, value) : undefined}
          read={() => read?.(name)} inherit={() => set(name, null)} change={v => set(name, v)} fire={() => ontrigger?.(name)} />
          {@render socket(port)}
        </div>
      {/each}
      {#if group === stickGroup}
        <StickPad x={displayBase(module, "x") ?? 0} y={displayBase(module, "y") ?? 0}
          {read} disabled={stickDisabled} change={point => onchange({ ...module.values, ...point })} />
      {/if}
    </div>
  {:else if first.face.control !== "none"}
    {@const name = first.name}
    <div class="sound-row"><span>{controls?.[name]?.label ?? name}</span>
      {#if first.spec.signal === "event" && first.spec.direction !== "out" && !face?.[name]?.control}
        {#if ontrigger}<button type="button" class="pill framed" onclick={() => ontrigger?.(name)}>Fire</button>{/if}
      {:else}
        <FaceControl kind={first.face.control} label={controls?.[name]?.label ?? name} spec={first.spec} value={setting(name, first.spec).value}
          read={samples => read?.(name, samples)} change={v => set(name,v)} fire={() => ontrigger?.(name)} />
      {/if}
      {@render socket(first)}
    </div>
  {:else if first.face.port && first.spec.direction !== "out" && at && sound && onlinks}
    <div class="sound-row"><span>{first.name}</span>{@render socket(first)}</div>
  {/if}
  {@const inlet = group.ports.find(port => port.name === selected && port.face.port && port.spec.direction !== "out")}
  {#if inlet && at && sound && onlinks}
    {@const name = inlet.name}
    {@const item = inlet.spec}
    {@const incoming = feeds(name)}
    {#key at + ':' + name}
      <FaceCableDrawer id={owner + '-cables'} {owner} {name} {sourceLabel} links={incoming} initialSource={selection?.from} signal={item.signal} max={item.max}
        sources={outletChoices(item.signal).filter(source => !fedBy(incoming,source))}
        destinations={wire => destinations(name,item.signal,wire)}
        attach={source => {
          const links = item.accepts === "one" ? sound!.links.filter(link=>!incoming.includes(link)) : sound!.links;
          onlinks?.([...links,{from:source,to:{at:at!,item:name},...(item.signal === "control" ? {depth:1} : {})}]);
        }} {detach} change={mapFeed} move={(wire,dest) => {
          if (!destinations(name,item.signal,wire).includes(dest)) return;
          mapFeed(wire,{to:{at:at!,item:dest}});
          select(dest,wire.from);
          document.getElementById(owner + "-socket-" + dest)?.focus();
        }}/>
    {/key}
  {/if}
{/each}

<style>
  .sound-row { display: grid; grid-template-columns: 5rem minmax(0, 1fr); align-items: center; gap: .5rem; min-height: 1.75rem; }
  .knobs { display: flex; flex-wrap: wrap; align-items: flex-start; gap: .5rem; padding: .25rem 0; }
  .knobs :global(.knob) { min-width: 3.25rem; }
  .sample-file { display: flex; align-items: center; gap: .25rem; }
  .sample-file select { min-width: 0; }
  .dial { display:flex; flex-direction:column; align-items:center; }
  /* Reserve room for signed six-significant-digit captions so a pad drag keeps the same bounds. */
  .stick-axis { inline-size: 5.25rem; }
  .socket { display:inline-flex; align-items:center; justify-content:center; gap:.18rem; min-height:1.35rem; width:fit-content;
    background:transparent; color:var(--muted); border:1px solid transparent; font-size:.7rem; padding:0 .2rem; }
  .socket[aria-expanded=true] { border-color:var(--line); }
  .socket:global(.can-drop) { outline:1px solid var(--cable); }
  .socket i { box-sizing:border-box; width:.65rem; height:.65rem; border:1.5px solid var(--cable); border-radius:50%; }
  .socket i.filled { background:var(--cable); box-shadow:inset 0 0 0 1.5px var(--surface); }
  .sound-row:has(.socket) { grid-template-columns:5rem minmax(0,1fr) auto; }
  select { width: 100%; }
  .pattern { display: flex; flex-direction: column; gap: .15rem; min-width: 0; }
  .pattern small { color: var(--danger, var(--muted)); font-size: .7rem; }
</style>
