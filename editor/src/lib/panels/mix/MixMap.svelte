<script lang="ts">
  import { onDestroy } from "svelte";
  import type { SpatialSourcePose } from "@engine/scene/scene-sound";
  import { authoredPlacement, distanceLossDb, layoutLabels, lossText, mapGroups, mapPlacement, mapRings, type DistanceModel, type GroundPoint, type MapSource } from "#lib/logic/mix-map.js";
  import { MapReader } from "#lib/logic/mix-map-reader.svelte.js";

  /**
   * The Mix's spatial map (#474, design M15 – `agents/design/mix-face.html#map`): the open scene's spatial mix seen from
   * above, read-only. The listener (in the editor: the stage's orbit camera) in the middle facing up with its view
   * wedge; rings for the renderer's distance law with the level it leaves; each spatial source a numbered dot at its
   * bearing and ground distance, its Width as the line between its L and R emitters and the arc that takes up for the
   * listener, its bus named beside it. Below: *direct* (sources not placed in the room, with the bus they feed) and
   * *no place right now* (spatial, without a pose). Without any live pose it draws the draft's places around the target.
   * A dot click selects the Spatial insert's node (the stage and the Inspector edit it). Identity is the number, never a hue: the
   * colour is the source card's (`boxColour`, the node type's), only a ring.
   *
   * It owns its pose reader while mounted (`MapReader`): the Mix shows it only while the Map is on and in view, so hiding
   * it, closing the panel or another scene (the tray remounts it) stops every read.
   */
  let { read, model, describe, direct = [], outputMode, chosen = () => false, size = 224, wide = false, onselect }: {
    /** The stage's poses now (`stage.soundSpatialPoses`) */
    read: () => SpatialSourcePose[];
    /** The renderer's distance law, null while no scene runs */
    model: DistanceModel | null;
    /** A spatial source's name, route and card colour */
    describe: (address: string) => Omit<MapSource, "number" | "address" | "pose">;
    direct?: Omit<MapSource, "number">[];
    outputMode: "speakers" | "headphones";
    /** Whether a source is what is selected (its Spatial insert's node or its card): its dot is ringed */
    chosen?: (pose: SpatialSourcePose) => boolean;
    size?: number;
    /** The lists beside the map instead of under it (a wide tab) */
    wide?: boolean;
    onselect: (pose: SpatialSourcePose) => void;
  } = $props();

  const reader = new MapReader(() => read());
  let hidden = $state(typeof document !== "undefined" && document.visibilityState === "hidden");
  $effect(() => {
    if (hidden) return;
    reader.start();
    return () => reader.stop();
  });
  onDestroy(() => reader.stop());

  const groups = $derived(mapGroups(reader.poses, direct, describe));
  const law = $derived<DistanceModel>(model ?? { model: "inverse", refDistanceMetres: .25, rolloff: 1 });

  // ── Geometry: the listener's ground in metres, the edge the farthest source's ring ──
  const c = $derived(size / 2);
  const R = $derived(c - 24);
  const live = $derived(groups.live);
  const placements = $derived(groups.placed.map(source => ({ source, at: mapPlacement(source.pose!.relative!, source.pose!.widthMetres) })));
  const authored = $derived(live ? [] : groups.unplaced.flatMap(source => source.pose?.authored
    ? [{ source, at: authoredPlacement(source.pose.authored, source.pose.widthMetres) }] : []));
  const span = $derived(live ? mapRings(Math.max(0, ...placements.map(p => p.at.ground), ...placements.flatMap(p => p.at.emitters?.map(e => Math.hypot(...e)) ?? [])))
    : { rings: [], edge: Math.max(.75, ...authored.flatMap(p => [Math.abs(p.at.at[0]), Math.abs(p.at.at[1]), ...(p.at.emitters ?? []).flatMap(e => e.map(Math.abs))])) * 1.15 });
  const k = $derived(R / span.edge);
  const px = ([x, f]: GroundPoint): [number, number] => [c + x * k, c - f * k];
  const on = (angle: number, r: number): [number, number] => [c + Math.sin(angle) * r, c - Math.cos(angle) * r];
  const fixed = (n: number) => n.toFixed(1);
  const arcPath = (a1: number, a2: number, r: number) => {
    const [x1, y1] = on(a1, r), [x2, y2] = on(a2, r);
    return `M${fixed(x1)},${fixed(y1)} A${fixed(r)},${fixed(r)} 0 ${a2 - a1 > Math.PI ? 1 : 0} 1 ${fixed(x2)},${fixed(y2)}`;
  };
  const metres = (m: number) => m < 10 ? m.toFixed(2) + " m" : m.toFixed(1) + " m";
  const ringWord = (r: number) => `${r < 1 ? r.toString().replace(/^0/, "0") : r} m · ${lossText(distanceLossDb(law, r), r === law.refDistanceMetres)}`;
  const routeText = (source: MapSource) => source.route ? "→ " + source.route.join(", ") : "not wired";
  const label = (source: MapSource, placement?: { distance: number }) =>
    `${source.number} ${source.name}, ${placement ? `${metres(placement.distance)}, ${lossText(distanceLossDb(law, placement.distance), true)}` : "drawn where authored"}, ${routeText(source)}`;
  /** The words beside each dot, kept apart (`layoutLabels`) */
  const words = $derived(layoutLabels([...placements, ...authored].map(({ source, at }) => {
    const [x, y] = px(at.at);
    return { key: source.address, x, y };
  }), size));
  const keydown = (e: KeyboardEvent, pose: SpatialSourcePose) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    onselect(pose);
  };
</script>

<svelte:document onvisibilitychange={() => (hidden = document.visibilityState === "hidden")} />

<div class="map" class:wide>
  <div class="picture">
    <svg width={size} height={size} viewBox="0 0 {size} {size}" role="group" aria-label="Spatial map: the listener in the middle facing up">
      {#if live && outputMode === "speakers"}
        <path class="back" d="M{c - R},{c} A{R},{R} 0 0 0 {c + R},{c} Z" />
      {/if}
      <line class="axis" x1={c - R - 8} y1={c} x2={c + R + 8} y2={c} />
      <line class="axis" x1={c} y1={c - R - 8} x2={c} y2={c + R + 8} />
      {#if live}
        {#each span.rings as r (r)}
          <circle class="ring" cx={c} cy={c} r={r * k} />
          <text class="sub" x={fixed(c - r * k * .643 - 3)} y={fixed(c + r * k * .766 + (r < span.edge ? 9 : -4))} text-anchor={r < span.edge ? "end" : "start"}>{ringWord(r)}</text>
        {/each}
        <text x={c} y="10" text-anchor="middle">front</text>
        <text x={c} y={size - 3} text-anchor="middle">{outputMode === "speakers" ? "behind · sounds as in front" : "behind"}</text>
        <text x="3" y={c - 4}>L</text><text x={size - 3} y={c - 4} text-anchor="end">R</text>
        <path class="fov" d="M{c},{c} L{fixed(c - .42 * R)},{fixed(c - .9 * R)} A{R},{R} 0 0 1 {fixed(c + .42 * R)},{fixed(c - .9 * R)} Z" />
        <path class="me" d="M{c},{c - 9} l6,13 h-12 z"><title>The listener: in the editor, the stage's orbit camera</title></path>
        {#each placements as { source, at } (source.address)}
          {@const [x, y] = px(at.at)}
          {@const r = at.ground * k}
          <line class="bearing" x1={c} y1={c} x2={fixed(x)} y2={fixed(y)} />
          {#if at.arc}
            <path class="arc" style:--kind={source.colour} d={arcPath(at.arc[0], at.arc[1], Math.max(r, 2))} />
          {/if}
          {#if at.emitters}
            {@const [l, rr] = at.emitters.map(px)}
            <line class="width" style:--kind={source.colour} x1={fixed(l[0])} y1={fixed(l[1])} x2={fixed(rr[0])} y2={fixed(rr[1])} />
            <circle class="emitter" style:--kind={source.colour} cx={fixed(l[0])} cy={fixed(l[1])} r="2" />
            <circle class="emitter" style:--kind={source.colour} cx={fixed(rr[0])} cy={fixed(rr[1])} r="2" />
          {/if}
        {/each}
        {#each placements as { source, at } (source.address)}
          {@const [x, y] = px(at.at)}
          {@const w = words.get(source.address)!}
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <g class="dot" class:selected={chosen(source.pose!)} style:--kind={source.colour} role="button" tabindex="0"
            aria-label={label(source, at)} aria-pressed={chosen(source.pose!)} onclick={() => onselect(source.pose!)} onkeydown={e => keydown(e, source.pose!)}>
            <title>{label(source, at)}</title>
            <circle class="hit" cx={fixed(x)} cy={fixed(y)} r="11" />
            <circle class="disc" cx={fixed(x)} cy={fixed(y)} r="7" />
            <text class="num" x={fixed(x)} y={fixed(y + 3)}>{source.number}</text>
            {#if Math.abs(w.y - y + 1) > 4}<line class="leader" x1={fixed(x)} y1={fixed(y)} x2={fixed(w.x)} y2={fixed(w.y - 3)} />{/if}
            <text class="nm" x={fixed(w.x)} y={fixed(w.y)} text-anchor={w.anchor}>{source.name}</text>
            <text class="sub" x={fixed(w.x)} y={fixed(w.y + 10)} text-anchor={w.anchor}>{metres(at.distance)} · {lossText(distanceLossDb(law, at.distance), true)}</text>
            <text class="sub" x={fixed(w.x)} y={fixed(w.y + 20)} text-anchor={w.anchor}>{routeText(source)}</text>
          </g>
        {/each}
      {:else if authored.length}
        {@const tw = k}
        <rect class="page" x={c - tw / 2} y={c - tw * .35} width={tw} height={tw * .7} />
        <text class="sub" x={c} y={c + tw * .35 + 11} text-anchor="middle">target · authored places</text>
        {#each authored as { source, at } (source.address)}
          {@const [x, y] = px(at.at)}
          {@const w = words.get(source.address)!}
          {#if at.emitters}
            {@const [l, rr] = at.emitters.map(px)}
            <line class="width" style:--kind={source.colour} x1={fixed(l[0])} y1={fixed(l[1])} x2={fixed(rr[0])} y2={fixed(rr[1])} />
          {/if}
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <g class="dot authored" class:selected={chosen(source.pose!)} style:--kind={source.colour} role="button" tabindex="0"
            aria-label={label(source)} aria-pressed={chosen(source.pose!)} onclick={() => onselect(source.pose!)} onkeydown={e => keydown(e, source.pose!)}>
            <title>{label(source)}</title>
            <circle class="hit" cx={fixed(x)} cy={fixed(y)} r="11" />
            <circle class="disc" cx={fixed(x)} cy={fixed(y)} r="7" />
            <text class="num" x={fixed(x)} y={fixed(y + 3)}>{source.number}</text>
            {#if Math.abs(w.y - y + 1) > 4}<line class="leader" x1={fixed(x)} y1={fixed(y)} x2={fixed(w.x)} y2={fixed(w.y - 3)} />{/if}
            <text class="nm" x={fixed(w.x)} y={fixed(w.y)} text-anchor={w.anchor}>{source.name}</text>
            <text class="sub" x={fixed(w.x)} y={fixed(w.y + 10)} text-anchor={w.anchor}>{source.pose!.widthMetres > 0 ? `width ${source.pose!.widthMetres.toFixed(2)} m` : "no width"}</text>
            <text class="sub" x={fixed(w.x)} y={fixed(w.y + 20)} text-anchor={w.anchor}>{routeText(source)}</text>
          </g>
        {/each}
      {:else}
        <text class="sub" x={c} y={c} text-anchor="middle">No spatial source in this scene</text>
      {/if}
    </svg>
    <p class="note small muted">{live ? "Live · the listener is the stage's orbit camera" : authored.length ? "No live pose: the draft's places around the target" : "Place Spatial on a node (Library → Nodes) to see it here"}</p>
  </div>
  <div class="lists">
    <div class="cap">direct · not placed in the room</div>
    {#each groups.direct as source (source.address)}
      <div class="row" style:--kind={source.colour}><i class="sw">{source.number}</i><span class="nm">{source.name}</span><span class="v">{routeText(source)}</span></div>
    {:else}
      <div class="row muted">none</div>
    {/each}
    <div class="cap">spatial · no place right now</div>
    {#each groups.unplaced as source (source.address)}
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
      <div class="row pick" class:selected={chosen(source.pose!)} style:--kind={source.colour} onclick={() => onselect(source.pose!)}
        title="Its target is not found: no pose for the renderer{live ? '' : ' – drawn where the draft places it'}">
        <i class="sw">{source.number}</i><span class="nm">{source.name}</span><span class="v">target not found · {routeText(source)}</span></div>
    {:else}
      <div class="row muted">none</div>
    {/each}
  </div>
</div>

<style>
  .map { display: flex; flex-direction: column; min-width: 0; }
  .map.wide { flex-direction: row; align-items: flex-start; }
  .picture { display: flex; flex-direction: column; align-items: center; flex: none; }
  .note { margin: 0 .5rem .25rem; text-align: center; }
  svg { display: block; overflow: visible; }
  svg text { font: 9px var(--font); fill: var(--muted); }
  svg text.sub, svg text.nm { paint-order: stroke; stroke: var(--surface); stroke-width: 3px; stroke-linejoin: round; }
  svg text.nm { font-size: 10px; fill: var(--text); font-weight: 600; }
  .ring { fill: none; stroke: var(--line); }
  .axis { stroke: var(--line); stroke-dasharray: 2 3; }
  .fov { fill: color-mix(in srgb, var(--text) 6%, transparent); }
  .me { fill: var(--text); }
  .back { fill: color-mix(in srgb, var(--muted) 14%, transparent); }
  .page { fill: none; stroke: var(--muted); stroke-dasharray: 3 2; }
  /* the reference-line style (design review of #435): a bearing is a reading aid, not a wire */
  .bearing { stroke: var(--muted); stroke-width: 1; stroke-dasharray: 2 4; }
  .leader { stroke: var(--line); stroke-width: 1; }
  .arc { fill: none; stroke: var(--kind, var(--text)); stroke-width: 4; stroke-opacity: .45; stroke-linecap: round; }
  .width { stroke: var(--kind, var(--text)); stroke-width: 1.5; }
  .emitter { fill: var(--kind, var(--text)); }
  .dot { cursor: pointer; outline: none; }
  .dot .hit { fill: transparent; }
  /* the number is the identity: on the surface, in text colour; the card's colour is the ring (legible without it) */
  .dot .disc { fill: var(--surface); stroke: var(--kind, var(--text)); stroke-width: 2.5; }
  .dot.authored .disc { stroke-dasharray: 2 2; }
  .dot .num { font: 600 8px var(--font); fill: var(--text); text-anchor: middle; }
  .dot.selected .disc { stroke: var(--signal-accent); stroke-width: 3; }
  .dot.selected .hit, .dot:focus-visible .hit { fill: none; stroke: var(--signal-accent); stroke-width: 1.5; }
  @media (hover: hover) { .dot:hover .hit { fill: var(--hover-background); } }
  .lists { min-width: 0; padding: 0 .5rem .5rem; border-top: 1px solid var(--line); flex: 1; }
  .wide .lists { border-top: 0; border-left: 1px solid var(--line); align-self: stretch; }
  .cap { color: var(--muted); font-size: .6875rem; height: 1.25rem; display: flex; align-items: flex-end; }
  .row { display: flex; align-items: center; gap: .375rem; min-height: 1.25rem; font-size: .75rem; min-width: 0; }
  .row.pick { cursor: pointer; }
  .row.selected { outline: 2px solid var(--signal-accent); outline-offset: -2px; }
  .row .nm { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .row .v { color: var(--muted); margin-left: auto; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .sw { flex: none; width: .875rem; height: .875rem; border-radius: 50%; box-sizing: border-box; border: 2px solid var(--kind, var(--text));
    font: 600 .5rem/1 var(--font); font-style: normal; display: inline-flex; align-items: center; justify-content: center; }
  @media (pointer: coarse) { .row { min-height: 2.75rem; } }
</style>
