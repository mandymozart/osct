<script lang="ts">
  import { onDestroy } from "svelte";
  import type { SoundLink, SoundPort } from "@shared/types/sound";
  import WireMapping from "#lib/panels/WireMapping.svelte";

  let { id, owner, name, links, initialSource, sources, destinations, signal, max, attach, detach, move, change }: {
    id: string; owner: string; name: string; links: SoundLink[]; initialSource?: SoundLink["from"]; sources: SoundPort[];
    destinations: (wire: SoundLink) => string[]; signal: "audio" | "control" | "event"; max?: number;
    attach: (source: SoundPort) => void; detach: (wire: SoundLink) => void;
    move: (wire: SoundLink, inlet: string) => void; change: (wire: SoundLink, patch: Partial<SoundLink>) => void;
  } = $props();
  const label = (wire: SoundLink) => "event" in wire.from
    ? [wire.from.at, wire.from.event].filter(Boolean).join(" · ") : wire.from.at + " · " + wire.from.item;
  let selectedIndex = $state<number>();
  let source = $state("");
  let destination = $state("");
  const initialIndex = $derived(initialSource ? links.findIndex(wire =>
    JSON.stringify(wire.from) === JSON.stringify(initialSource)) : 0);
  const activeIndex = $derived(selectedIndex ?? Math.max(0, initialIndex));
  const active = $derived(links[activeIndex] ?? links[0]);
  const moves = $derived(active ? destinations(active) : []);
  type Drag = { id: number; wire: SoundLink; x: number; y: number; plug: HTMLButtonElement; moved: boolean };
  let drag: Drag | undefined;
  let guide = $state("");
  let candidates: HTMLElement[] = [];
  function overlay(svg: SVGSVGElement) {
    document.body.appendChild(svg);
    return { destroy() { svg.remove(); } };
  }
  function select(wire: SoundLink) {
    selectedIndex = links.indexOf(wire);
    destination = "";
  }
  function disconnect(wire: SoundLink) {
    if (links.indexOf(wire) <= activeIndex) selectedIndex = Math.max(0, activeIndex - 1);
    detach(wire);
  }
  const selectedSource = $derived(sources.find(outlet => JSON.stringify(outlet) === source));
  function connect() {
    if (!selectedSource) return;
    // A one-source inlet replaces its old cable; otherwise the new cable is last.
    selectedIndex = links.length;
    attach(selectedSource);
    source = "";
  }
  function down(event: PointerEvent, wire: SoundLink) {
    if (event.button !== 0 || drag) return;
    const plug = event.currentTarget as HTMLButtonElement;
    drag = { id:event.pointerId, wire, x:event.clientX, y:event.clientY, plug, moved:false };
    plug.setPointerCapture?.(event.pointerId);
  }
  function position(event: PointerEvent) {
    if (!drag || drag.id !== event.pointerId) return;
    const { x, y } = drag;
    if (!drag.moved && Math.hypot(event.clientX-x,event.clientY-y)<5) return;
    if (!drag.moved) {
      const allowed = destinations(drag.wire);
      candidates = Array.from(document.querySelectorAll<HTMLElement>("[data-inlet]")).filter(socket =>
        socket.dataset.owner === owner && allowed.includes(socket.dataset.inlet!));
      candidates.forEach(socket => socket.classList.add("can-drop"));
    }
    drag.moved = true;
    guide = `M ${x} ${y} C ${x} ${y+24}, ${event.clientX} ${event.clientY+24}, ${event.clientX} ${event.clientY}`;
  }
  function cancel(event: PointerEvent) {
    if (drag?.id === event.pointerId) clear();
  }
  function clear() {
    const old = drag;
    drag = undefined;
    guide = "";
    candidates.forEach(socket => socket.classList.remove("can-drop"));
    candidates = [];
    if (old?.plug.hasPointerCapture?.(old.id)) old.plug.releasePointerCapture(old.id);
  }
  function up(event: PointerEvent) {
    if (!drag || drag.id !== event.pointerId) return;
    const { wire, moved } = drag;
    clear();
    if (!moved) { select(wire); return; }
    const hit = document.elementFromPoint(event.clientX,event.clientY);
    const socket = hit?.closest<HTMLElement>("[data-inlet]");
    if (socket) {
      if (socket.dataset.owner === owner && destinations(wire).includes(socket.dataset.inlet!)) move(wire,socket.dataset.inlet!);
    } else if (hit && !hit.closest("button,select,input,textarea,a,label,[role=slider],[role=button],.mapping,canvas,svg")) disconnect(wire);
  }
  onDestroy(clear);
</script>

<svelte:window onpointermove={position} onpointerup={up} onpointercancel={cancel} onkeydown={event => { if (event.key === "Escape") clear(); }} onblur={clear}/>
<section style:--cable={'var(--signal-' + signal + ')'} {id} class="drawer" aria-label={name + ' cables'}>
  <header><strong>{name} cables</strong><span>{links.length} connected</span></header>
  <div class="body">
    {#each links as wire}
      <div class="row">
        <button class="plug" type="button" aria-pressed={wire === active} aria-label={'Edit ' + label(wire) + ' cable'}
          title="Drag to another socket or drop in empty space to disconnect"
          onpointerdown={e=>down(e,wire)} onlostpointercapture={cancel}
          onclick={e=>{ if (e.detail === 0) select(wire); }}>
          <svg aria-hidden="true" width="30" height="12" viewBox="0 0 30 12"><circle cx="5" cy="6" r="4"/><path d="M9 6 C14 0 18 1 23 5 Q26 8 30 6"/></svg>{label(wire)}
        </button>
        <button type="button" class="pill" aria-label={'Disconnect ' + label(wire)} onclick={()=>disconnect(wire)}>Disconnect</button>
      </div>
    {:else}<span class="empty">No cable connected</span>{/each}
    {#if active && signal === "control"}
      <WireMapping wire={active} {max} onchange={patch=>change(active,patch)}/>
    {/if}
    {#if active && moves.length}
      <div class="row">
        <select class="field" aria-label="Move cable to" value={destination} onchange={e=>destination=e.currentTarget.value}>
          <option value="">Move cable to…</option>
          {#each moves as inlet}<option value={inlet}>{inlet}</option>{/each}
        </select>
        <button class="pill" type="button" disabled={!moves.includes(destination)} onclick={()=>move(active,destination)}>Move</button>
      </div>
    {/if}
    {#if sources.length}
      <div class="row"><select class="field" aria-label={'Feed ' + name} value={source} onchange={e=>source=e.currentTarget.value}>
        <option value="">Choose source…</option>
        {#each sources as outlet}<option value={JSON.stringify(outlet)}>{outlet.at} · {outlet.item}</option>{/each}
      </select><button type="button" class="pill" disabled={!selectedSource} onclick={connect}>Connect</button></div>
    {/if}
  </div>
</section>
{#if guide}<svg use:overlay style:--cable={'var(--signal-' + signal + ')'} class="guide" aria-hidden="true"><path d={guide}/></svg>{/if}

<style>
  .drawer { border:1px solid var(--line); margin:.35rem 0 .5rem; min-width:0; }
  header,.row { display:flex; align-items:center; gap:.35rem; }
  header,.body { padding:.35rem .45rem; }
  header { background:var(--surface-head); border-bottom:1px solid var(--line); }
  header span,.empty { color:var(--muted); }
  header span,.plug + button { margin-left:auto; }
  .body { display:grid; gap:.3rem; }
  .plug { display:inline-flex; align-items:center; gap:.25rem; cursor:grab; touch-action:none; border:1px solid transparent; color:inherit; background:transparent; text-align:left; }
  .plug[aria-pressed=true] { border-color:var(--line); }
  .plug svg { flex:none; fill:var(--cable,var(--signal-control)); }
  path { stroke:var(--cable,var(--signal-control)); fill:none; stroke-width:1.5; }
  .row select { min-width:0; flex:1; }
  .guide { position:fixed; inset:0; width:100vw; height:100vh; pointer-events:none; z-index:9999; }
</style>
