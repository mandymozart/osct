<script lang="ts">
  import { flushSync, onMount, untrack } from "svelte";
  import type { AssignMember } from "#lib/logic/assign-threads.js";
  import { isAssignRoute, type AssignPatch, type RouteSelection } from "#lib/logic/assign-route.js";

  /** One bundle's routes (#445): a focusable row per route names both ends and its number; the selected route shows its
   * signed depth (slider and number, through zero), phase, offset and Remove. Escape or a cancelled drag discards. */
  let {owner, label, members, initiallyOpen=false, phaseReason, onedit, onselect}: {
    initiallyOpen?:boolean; owner:string; label:string; members: readonly AssignMember[];
    /** Why this route's source has no phase to shift; undefined: it has one */
    phaseReason?:(member:AssignMember)=>string|undefined;
    onedit:(route:RouteSelection, patch:AssignPatch|null)=>void;
    onselect?:(route:RouteSelection|null)=>void;
  } = $props();
  let open = $state(untrack(()=>initiallyOpen));
  let selected = $state<RouteSelection|null>(null);
  let draft = $state<number|null>(null);
  let dragging = $state(false);
  let trigger: HTMLButtonElement;
  let list = $state<HTMLDivElement>();
  const rows = $derived(members.flatMap(m => isAssignRoute(m.link) ? [{id:m.link.assign, member:m}] : []));
  const active = $derived(selected?.owner === owner ? rows.find(r => r.id === selected?.routeId) : undefined);
  const depth = $derived(draft ?? active?.member.link.depth ?? 1);
  const noPhase = $derived(active && phaseReason?.(active.member));
  onMount(()=>{if(initiallyOpen){onselect?.(null);list?.querySelector("button")?.focus();}});
  function select(route:RouteSelection|null) {
    selected=route; draft=null; dragging=false; onselect?.(route);
  }
  $effect(() => { if (selected && !active) select(null); });
  function toggle() {
    open=!open;select(null);
    if (open) {flushSync();list?.querySelector("button")?.focus();}
  }
  function commit(patch:AssignPatch) {
    if (active && selected) onedit(selected,patch);
    draft=null;
  }
  const commitDepth = (value:number) => { if (Number.isFinite(value) && Math.abs(value)<=1) commit({depth:value}); else draft=null; };
  function cancel() { dragging=false; draft=null; }
  function escape(e:KeyboardEvent) {
    if(e.key!=="Escape")return;
    e.stopPropagation();
    if(dragging || draft!==null){cancel();return;}
    open=false;select(null);trigger.focus();
  }
  function remove() {
    if(!selected || !active)return;
    onedit(selected,null);select(null);flushSync();
    (list?.querySelector("button") ?? trigger)?.focus();
  }
</script>

<button type="button" bind:this={trigger} aria-expanded={open} onclick={toggle}>{label}</button>
{#if open}
  <div bind:this={list} class="routes" role="group" aria-label="Assign routes">
    {#each rows as row, index (row.id)}
      <button type="button" class="route" onkeydown={escape} aria-pressed={active?.id===row.id} onclick={()=>select({owner,routeId:row.id})}>
        <b>{index+1}</b> {row.member.source.at} · {row.member.source.item} → {row.member.link.to.at} · {row.member.link.to.item}
      </button>
    {/each}
    {#if active}
      <label>Depth
        <input type="range" min="-1" max="1" step="0.01" value={depth}
          onpointerdown={e=>{dragging=true;draft=depth;e.currentTarget.setPointerCapture(e.pointerId);}}
          oninput={e=>{if(dragging)draft=e.currentTarget.valueAsNumber;}}
          onpointerup={()=>{if(dragging && draft!==null){dragging=false;commitDepth(draft);}}}
          onpointercancel={cancel} onlostpointercapture={cancel}
          onkeydown={e=>{
            if(e.key==="Escape"){escape(e);return;}
            if(e.key==="Home" || e.key==="End"){e.preventDefault();commitDepth(e.key==="Home"?-1:1);return;}
            const step=e.key==="ArrowRight" || e.key==="ArrowUp" ? .01 : e.key==="ArrowLeft" || e.key==="ArrowDown" ? -.01 : 0;
            if(step){e.preventDefault();commitDepth(Math.max(-1,Math.min(1,Math.round((depth+step)*100)/100)));}
          }} />
      </label>
      <label>Signed depth
        <input type="number" onkeydown={escape} min="-1" max="1" step="0.01" value={depth} onchange={e=>commitDepth(e.currentTarget.valueAsNumber)} />
      </label>
      <label title={noPhase}>Phase (turns)
        <input type="number" onkeydown={escape} min="0" max="1" step="0.01" disabled={!!noPhase} value={active.member.link.phase ?? 0}
          onchange={e=>{const v=e.currentTarget.valueAsNumber;if(Number.isFinite(v)&&v>=0&&v<=1)commit({phase:v});}} />
      </label>
      {#if noPhase}<small class="reason">{noPhase}</small>{/if}
      <label>Offset
        <input type="number" onkeydown={escape} min="-1" max="1" step="0.01" value={active.member.link.offset ?? 0}
          onchange={e=>{const v=e.currentTarget.valueAsNumber;if(Number.isFinite(v)&&Math.abs(v)<=1)commit({offset:v});}} />
      </label>
      <button type="button" onkeydown={escape} onclick={remove}>Remove</button>
    {/if}
  </div>
{/if}

<style>
  .routes { display: flex; flex-wrap: wrap; gap: .25rem .5rem; align-items: center; }
  .route b { color: var(--signal-control); font-variant-numeric: tabular-nums; }
  .route[aria-pressed="true"] { outline: 2px solid var(--signal-control); }
  label { display: inline-flex; gap: .25rem; align-items: center; font-size: .6875rem; }
  input[type="number"] { width: 4rem; }
  .reason { color: var(--muted); font-size: .6875rem; }
</style>
