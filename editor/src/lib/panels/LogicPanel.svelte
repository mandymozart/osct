<script lang="ts">
  import { updateFace, withSoundSetting, soundFaceItems } from "#lib/logic/sound-face.js";
  import { compoundView, wrapSound } from "#lib/logic/sound-compound.js";
  import { instrumentPorts, placeInstrument, prepareInstrument, setInstrumentValue } from "#lib/logic/instruments.js";
  import { instrumentName, library, type LibraryInstrument } from "#lib/library.svelte.js";
  import { errorText } from "#lib/api.js";
  import InstrumentForm from "./InstrumentForm.svelte";
  import { connectSound, deleteSoundSelection, editSoundLink, graphSoundCard } from "#lib/logic/sound.js";
  import { plugins as soundPlugins } from "#lib/plugins.svelte.js";
  import { pluginSoundFactories } from "@engine/audio/sound";
  import { assignPhaseSupported, newBusId, SOUND_MODULES, pluginSoundSpecs, soundModuleSpec, FACE_CONTROLS, type FaceItem, type SoundLink, type SoundData, type SoundModuleData, type SoundProviderRef } from "@shared/types/sound";
  import { nodeAt, withNode } from "#lib/values.js";
  import { placeSpatial } from "#lib/logic/spatial-insert.js";
  import { onMount, tick, untrack, type Component } from "svelte";
  import { page } from "$app/state";
  import { replaceState } from "$app/navigation";
  import Icon from "#lib/components/Icon.svelte";
  import AssignRoutePicker from "#lib/components/faces/AssignRoutePicker.svelte";
  import { assignedLeaf, editAssignRoute, isAssignRoute, newRouteId, type AssignPatch, type RouteSelection } from "#lib/logic/assign-route.js";
  import { projectAssignThreads, type AssignMember } from "#lib/logic/assign-threads.js";
  import WireMapping from "./WireMapping.svelte";
  import Toggle from "#lib/components/Toggle.svelte";
  import { content } from "#lib/content.svelte.js";
  import { session } from "#lib/session.svelte.js";
  import { selection } from "#lib/selection.svelte.js";
  import { logicContent, logicFocus } from "#lib/logic-content.svelte.js";
  import { logicTypes, project, type LogicContent } from "#lib/logic/project.js";
  import { NOT_RUNNING, parsePayload, parseValue, stageItems, type StageAction, type StageItem } from "#lib/logic/fire.js";
  import { describePayload } from "#lib/stage/event-log.js";
  import { NOTE_NODE, flowOf, handleId, noteView, type FlowBox } from "#lib/logic/flow.js";
  import { DECK_SIGNALS } from "#lib/logic/signals.js";
  import { addHit, emptyLive, freshLines, liveHit, liveIndex, markSeen, nodeNames, prune, LIVE_MS, type LiveState } from "#lib/logic/live.js";
  import { readStored, writeStored } from "#lib/storage.js";
  import { issueRows, issueSummary, issuesOpen, type IssueRow } from "#lib/logic/issues.js";
  import type { LogicCanvas } from "@engine/types";
  import {
    decodeLogicLocation, encodeLogicLocation, encodeContext, followSelection, levelName, parentLevel, pickSelected, sameContext, sceneOfContext, searchIndex, searchLogic,
    stageMove, type SearchHit, type StageMove,
  } from "#lib/logic/navigation.js";
  import type { Context, LogicPick, Op, RulePlace, RuleRef } from "#lib/logic/types.js";
  import { apply, refOf, takesWire, withoutCanvasBoxes, type OpResult } from "#lib/logic/apply.js";
  import { logicEdit } from "#lib/logic-edit.svelte.js";
  import { addChoices, wireChoices, type AddChoice, type AddContext, type WireFrom } from "#lib/logic/palette.js";
  import { logicDrag } from "#lib/logic-drag.svelte.js";
  import type { Stage } from "#lib/stage/stage.svelte.js";
  import type { CanvasTarget } from "./LogicCanvas.svelte";
  import type { StickPosition } from "#lib/components/faces/StickPad.svelte";
  import LogicMenu, { type LogicMenuItem } from "./LogicMenu.svelte";
  import SignalPin from "./SignalPin.svelte";
  import { soundRanges } from "#lib/logic/sound-ranges.js";
  import { soundReadings } from "#lib/logic/live.js";
  import { mixLevel } from "#lib/logic/mix-level.svelte.js";
  import { connectOutput, inletBus, outputCard, outputFaceView, withOutputValue, OUTPUT, type OutputMode } from "#lib/logic/output.js";
  import { masterCeiling } from "#lib/logic/mix.js";
  import { MixMeters } from "#lib/logic/mix-meters.svelte.js";
  import { getPreview, subscribePreview, updatePreview } from "#lib/stage/preview.js";

  /**
   * The **Logic** panel (#239, #334 L-T3 – research §6): the experience's logic as a graph, **one level at a time** – the
   * experience (groups, scenes, plugins, the variables and core events that cross scenes), a group, a scene, a target's
   * entity – read-only. `logic/project.ts` computes the level's view from the draft, `logic/flow.ts` places it, and
   * `LogicCanvas.svelte` (`@xyflow/svelte`, loaded on first use) draws it.
   *
   * - **The level lives in one place**: `context`, set only by `go()`, and mirrored to the URL as `?logic=` (replaceState: a
   *   reload or a shared link lands on the same level, no history entry per step).
   * - **Moving**: a double-click, Enter or a box's arrow enters its level; the breadcrumb (`View.levels`) and ↑ / Backspace /
   *   Alt+↑ go back up; a stub at the border goes to its far end; the search finds any box of the experience and of each
   *   scene, goes to its level and marks it.
   * - **The stage follows** (§6.3, `onmove`): entering a scene opens it like the Scenes panel, entering an entity selects its
   *   node, a group or the experience selects it. **And the reverse** while *Follow* is on: a selection elsewhere moves the
   *   view to the deepest level that shows it (`followSelection`). A click on a box picks it (`onpick`): a node, a plugin
   *   (the Code tab), a group, the open scene.
   * - **Editing** (L-T4) on the open scene's scene and entity levels: gestures become ops (`logic/apply.ts`) – a drag from a
   *   port to a port connects, Delete on a selected wire or rule disconnects or removes it, a right click (or **+**, or a
   *   node type dragged from the Library's *Nodes*) opens the menu of every type (`logic/palette.ts`, grouped by family – an
   *   action or a condition with no rule selected makes a new rule); a wire let go on the empty canvas opens the menu of what
   *   can be made there and wired to its port, and the new box is pinned where the wire (or the right click) was let go. An op's trees go
   *   to the stage as the Inspector's edits do (`stage.override`: live at once, saved by the autosave, a step in History);
   *   its words – or why it was refused – show for a moment under the bar. A scene's and the experience's rules (content
   *   schema 5.0, L-T5b) go to `logicEdit`, which saves them; the experience level edits the experience's own rules only,
   *   the group level is read-only.
   * - What a plugin listens to, emits, reads and sets is what its specs declare (schema 5.1, `declaredUses`); only for a plugin
   *   that declares nothing it is read from its source (stored, else the compiled module).
   *   On its box (#334, Tilman 2026-11-21) only `emits` and `listens` are pins – a wire to a rule's on, or from a rule's do,
   *   changes the rule (several events: a menu picks one); what it reads, sets and drives are display rows with dotted
   *   reference lines, and a click on them opens its code.
   *   Problems sit in the **issues bar** under the graph (`logic/issues.ts`, the SCUTOONS deck's Problems, more minimal): one
   *   line – a mark and the counts, the first issue beside – that opens a list (remembered per session); a row is the box's
   *   name and the short words, a click marks the box and goes to its level. Only an error has colour (RULES #38).
   * - **Ports from the specs** (L-T6): a node's box shows its wired ports; its **+** (or its right-click menu) shows one of
   *   the hidden ones, *Hide unused ports* (Ctrl+H for every box) hides them again – the level's canvas keeps the choice
   *   (`logicEdit.setCanvas`). While a wire is dragged the inlets that take it light up; one let go where it does not fit
   *   says why.
   * - **The deck's canvas** (L-T7, schema 5.2): a box dragged by its head stays where it is let go (on the 1rem grid), *Tidy*
   *   lays the level out again; the selected boxes group with **Group** or Ctrl+G (a frame in the group's colour – its head
   *   folds it to a pill, its swatch takes the next colour, its name renames in place); a box's chevron folds it to its head.
   *   Each is a canvas op saved with the level's rules, so History lists it and Undo takes it back. The boxes, pins and wires
   *   wear the deck's signal colours (`logic/signals.ts`, L-T8 – the legend shows them).
   *   **Groups** (#334): a click on a frame's head selects its boxes (Shift adds them), so Delete, Ctrl+G and a drag act on
   *   them; a right click on the head (or on a folded group's pill) opens the group's menu – select its boxes, rename, next
   *   colour, fold or open, **Ungroup**; **Ctrl+Shift+G** ungroups the groups of the selected boxes.
   * - **Notes** (schema 5.3, the deck's notes): annotations, no logic – *Add note* on the empty canvas's right-click menu (at
   *   that point), on a box's (beside it, moving with it), or **N** with the pointer over the canvas. A new note opens for
   *   typing; its author is the signed-in person. Notes are selected and dragged like boxes; Delete removes them (an empty
   *   text too). Each is a canvas op (History, Undo).
   * - **Live feedback** (#334, Tilman 2026-11-21): while *Trace* is on (the bar's … view settings, kept in this browser), each new line
   *   of the stage's timeline (`stage.events`) lights what it touches at this level for a second – an event its wires and
   *   box, a `varChanged` its variable's wires and box (with the new value), a `behaviour` line its rule's box and wires
   *   (`logic/live.ts`: the index once per flow, a hit per line). The timeline as it stands when the panel opens counts as
   *   seen: nothing is replayed.
   * - **Testing on the stage** (#334, Tilman 2026-11-21: "manually trigger an event from the nodes to test what firing them
   *   would look like down the line"): a box's right-click menu sets things off on the running stage (`logic/fire.ts`) – an
   *   event box *Fire on stage* (or *Fire with a payload…*: `key: value` pairs typed in the menu's field), and on
   *   hover-capable devices a ▶ on its head; a node's own `tap` box *Tap on stage*; a variable box *Set on stage…* (a value by
   *   its type, `stage.setVar` – `varChanged` as the Variables tab writes it); a rule box *Run this rule* (as if its event
   *   came – its when applies, no other rule runs). The Log marks a fired event's and a run rule's line *by hand*, Trace lights
   *   the wires. Only the running stage changes, never the draft (Restart resets it), so read-only levels allow it too; an
   *   item is disabled with its reason while the stage does not run or what it names is not on the stage.
   */
  let { experienceId, sceneId, stage = null, onpick, onmove }: {
    experienceId: string;
    sceneId: string;
    /** The stage: its live trees are what the view shows, and an op's trees go to it – shown at once, saved by themselves */
    stage?: Stage | null;
    onpick: (pick: LogicPick) => void;
    onmove: (move: StageMove) => void;
  } = $props();

  /** The experience's logic (`logic-content.svelte.ts`, shared with the Log tab's problems) */
  const source = logicContent(() => ({ experienceId, sceneId, stage }));
  const logic = $derived<LogicContent>(source.logic);

  // ── The level: one place, one setter ──
  /** The level the URL names – a scene's level only on its own scene's route */
  const fromUrl = untrack(() => {
    const asked = decodeLogicLocation(page.url.searchParams.get("logic"));
    const scene = asked && sceneOfContext(asked.context);
    return asked && (scene === null || scene === sceneId) ? asked : null;
  });
  /**
   * Opened while the Mix panel shows (#435 slice 4): Logic starts at the Mix's level – the two follow each other while
   * both are open; else the URL's level
   */
  const fromMix = untrack(() => {
    const at = mixLevel.mixShown ? mixLevel.level(experienceId) : null;
    const scene = at && sceneOfContext(at.context);
    return at && (scene === null || scene === sceneId) ? at : null;
  });
  let context = $state<Context>(untrack(() => fromMix?.context ?? fromUrl?.context ?? { level: "scene", scene: sceneId }));
  /** The search's pick: drawn marked until the level changes */
  let flash = $state<string | null>(null);
  /** The view moves with the selection elsewhere (§6.3, the reverse) */
  let follow = $state(true);
  const pane = Symbol("Logic pane");

  /** The one way the level changes; `stage`: the workspace follows (a move made here – not one that follows the workspace) */
  const go = (next: Context, { stage = true, mark = null as string | null } = {}) => {
    flash = mark;
    if (sameContext(next, context)) return;
    menu = null;
    assigning = null;
    inside = undefined;
    context = next;
    if (stage) onmove(stageMove(next));
  };

  let inside = $state<string | undefined>(untrack(() => fromMix ? fromMix.inside : fromUrl?.inside));
  $effect(() => {
    if (inside && content.experienceId === experienceId && !content.loading && !soundData()?.compounds?.[inside] && !atOutput) {
      inside = undefined;
    }
  });
  /** The Output face is open (#446): the experience's level with its Master entered */
  const atOutput = $derived(inside === OUTPUT && context.level === "experience");
  /** The listener's output, this person's preview setting (#446) – the Output shows it, the face's device out switches it */
  let outputMode = $state<OutputMode>(untrack(() => getPreview().headphones ? "headphones" : "speakers"));
  $effect(() => subscribePreview(state => { outputMode = state.headphones ? "headphones" : "speakers"; }));
  const setHeadphones = (on: boolean) => updatePreview({ headphones: on });
  /** The placed sources the preview renders spatially – read again when the stage (re)loads a scene */
  const spatialSources = $derived.by(() => {
    void stage?.status;
    void stage?.sceneId;
    void stage?.soundRevision;
    return stage?.soundSpatialSources?.() ?? [];
  });
  const projected = $derived.by(() => { void soundPlugins.version; return project(logic, context); });
  const rangeFor = $derived(soundRanges(soundData(), Object.fromEntries(projected.nodes.flatMap(node =>
    node.soundAddress && node.soundModule ? [[node.soundAddress, node.soundModule] as const] : []))));
  const view = $derived.by(() => {
    const view = projected, sound = soundData();
    if (!sound) return atOutput ? outputFaceView(view, { modules: {}, links: [] }, outputMode, masterCeiling(logic.sound)) : outputCard(view, { modules: {}, links: [] }, outputMode);
    const compound = atOutput ? outputFaceView(view, sound, outputMode, masterCeiling(sound)) : outputCard(compoundView(view,sound,inside), sound, outputMode);
    // #435: a placed source the scene renders in 3D shows the marker on its card, as its bus's strip does. A card whose
    // marker changes is a new object (#458): a box keeps its card, so a mutated one would not draw the marker.
    const nested = { ...compound, nodes: compound.nodes.map(node => {
      const spatial = !!node.soundAddress && spatialSources.includes(node.soundAddress);
      return !!node.spatial === spatial ? node : { ...node, spatial };
    }) };
    const faces = (soundScene() ? logic.scenes.find(s=>s.id===soundScene())?.canvas : logic.canvas)?.faces;
    for (const node of nested.nodes) if (node.exposedItems) {
      node.face = faces?.[node.id]?.node;
      const slots = new Map(node.ports.map((p, i) => [p.id, node.face?.[p.id.slice("sound:".length)]?.order ?? i]));
      node.ports.sort((a, b) => slots.get(a.id)! - slots.get(b.id)!);
    }
    return nested;
  });
  let soundLevels = $state<Record<string, string>>({});

  $effect(() => {
    const source = stage;
    const doc = context.level === "experience";
    if (!source || !view.nodes.some(node => node.soundAddress)) return;
    const timer = window.setInterval(() => {
      const next = soundReadings(view, (at, item) => source.soundValue(at, item, doc));
      if (JSON.stringify(next) !== JSON.stringify(soundLevels)) soundLevels = next;
    }, 180);
    return () => window.clearInterval(timer);
  });
  const readLevel = (id: string) => soundLevels[id];
  // The Output's L/R meter (#446): the output after the limiter, open only while the Output card or face is drawn. A meter
  // taps the output and has no destination of its own, so drawing the Output never adds a second one.
  const outputShown = $derived(view.nodes.some(node => node.output === "card" || node.output === "master"));
  let outputMeters = $state.raw<MixMeters | null>(null);
  $effect(() => {
    const source = stage;
    if (!source || !outputShown) return;
    const meters = new MixMeters((at, experience, frames) => source.soundMeter(at, experience, frames));
    meters.set([{ key: "output", at: null, experience: true }]);
    outputMeters = meters;
    return () => { meters.stop(); if (outputMeters === meters) outputMeters = null; };
  });
  const outputReading = () => outputMeters?.readings.output;
  /** The level's canvas: its scene's (the scene and entity levels) or the experience's; the group level keeps none */
  const levelCanvas = $derived.by((): LogicCanvas | undefined => {
    const at = context;
    if (at.level === "experience") return logic.canvas;
    if (at.level === "group") return undefined;
    return logic.scenes.find(s => s.id === at.scene)?.canvas;
  });
  const owner = $derived(JSON.stringify([experienceId,soundScene() ?? null]));
  // The route ID is saved in the link (#444/#445, schema 7.0): the bundles are projected from the saved graph itself
  const authorGraph = $derived(soundData());
  const threads = $derived.by(() => {
    const graph = authorGraph;
    if (!graph) return {threads:[],cables:view.edges};
    return projectAssignThreads(view,graph,new Set(graph.links.filter(isAssignRoute)));
  });
  const flow = $derived(flowOf(threads.threads.length ? {...view,edges:[...threads.cables,...threads.threads.map(t=>({
    ...t.members[0].edge,id:"assign:"+t.id,label:t.label,sound:undefined
  }))]} : view, levelCanvas));
  const pickedThread = $derived(threads.threads.find(t=>pickedWires.length===1 && pickedWires[0]==="assign:"+t.id));
  let focusedMember = $state<RouteSelection|null>(null);
  const focusedRoute = $derived(focusedMember?.owner===owner
    ? pickedThread?.members.find(m => isAssignRoute(m.link) && m.link.assign===focusedMember!.routeId) : undefined);
  const litAssign = $derived(pickedThread?.members.filter(m => !focusedMember || m===focusedRoute).map(m=>m.edge.to) ?? []);
  /** The selected route's own arc on its knob (#445): drag the outer ring to edit its signed depth */
  const routeArc = $derived.by(() => {
    const member = focusedRoute, graph = authorGraph;
    if (!member || !graph || !editable) return undefined;
    const spec = soundModuleSpec(graph.modules[member.leaf.at]?.module ?? "")?.interface[member.leaf.item];
    const min = spec?.min ?? 0, max = spec?.max ?? 1;
    const scale = min < 0 && max > 0 ? Math.max(-min, max) : max - min;
    const selection = focusedMember!;
    return { at: member.edge.to, depth: member.link.depth ?? 1, offset: (member.link.offset ?? 0) * scale, scale,
      edit: (depth: number) => editMember(selection, { depth }) };
  });
  /** Why a route's source has no phase to shift (#444): only the built-in sine, square and saw LFO has one */
  const phaseReason = (member: AssignMember) => assignPhaseSupported(authorGraph?.modules[member.source.at], member.source.item)
    ? undefined : "Phase needs a sine, square or saw LFO: this source only gives its current value.";
  function saveAssigned(graph:SoundData) {
    logicEdit.setSound(soundScene(),graph);
  }
  function editMember(selection:RouteSelection,patch:AssignPatch|null) {
    if (!editable || !authorGraph) return;
    const links=editAssignRoute(owner,authorGraph.links,selection,patch);
    if (links!==authorGraph.links) saveAssigned({...authorGraph,links});
  }
  const levelKey = $derived(encodeLogicLocation(context, inside));
  // The Mix panel's level follows Logic's (#435 slice 4) – and Logic goes where the Mix moved, while both are open
  $effect(() => {
    const [at, group] = [context, inside];
    untrack(() => mixLevel.set(experienceId, at, group, "logic"));
  });
  $effect(() => {
    const asked = mixLevel.by === "mix" ? mixLevel.level(experienceId) : null;
    if (!asked) return;
    untrack(() => {
      if (sameContext(asked.context, context) && asked.inside === inside) return;
      go(asked.context);
      inside = asked.inside;
    });
  });

  // ── Live feedback (#334, Tilman 2026-11-21): the stage's new lines light their wires and boxes for a moment ──
  const LIVE_KEY = "osct-editor-logic-trace";
  /** On by default; off is kept in this browser */
  let liveOn = $state(untrack(() => readStored(LIVE_KEY) !== "off"));
  /** What is lit now (`logic/live.ts`): a pulse per wire and box, the value a variable box shows */
  let live = $state.raw<LiveState>(emptyLive());
  let liveTimer: ReturnType<typeof setTimeout> | null = null;
  /** The newest line seen: the timeline as it stands when the panel opens counts as seen – nothing is replayed */
  let liveSeen = untrack(() => markSeen(stage?.events ?? []));
  let livePulse = 0;
  /** The view settings' popover (Follow, Trace): under its … button, from its left edge */
  let viewButton = $state<HTMLButtonElement>();
  let viewPop = $state<HTMLDivElement>();
  let viewAt = $state({ x: 0, y: 0 });
  const placeViewPop = (e: Event) => {
    if ((e as ToggleEvent).newState !== "open" || !viewButton || !viewPop) return;
    const r = viewButton.getBoundingClientRect();
    // From the button's left edge (it may sit first in a wrapped bar), kept on the screen
    viewAt = { x: Math.max(8, Math.min(r.left, window.innerWidth - (viewPop.offsetWidth || 160) - 8)), y: r.bottom + 4 };
  };
  const setLive = (on: boolean) => {
    liveOn = on;
    writeStored(LIVE_KEY, on ? null : "off");
    if (!on) live = emptyLive();
  };
  /** Which wires and boxes an event, a variable or a rule lights – once per flow, not per line */
  const liveAt = $derived(liveOn ? liveIndex(view, flow, nodeNames(logic, sceneOfContext(context) ?? undefined)) : null);
  const liveEnd = () => {
    liveTimer = null;
    live = prune(live, performance.now());
    if (live.wires.size || live.boxes.size) liveTimer = setTimeout(liveEnd, LIVE_MS / 4);
  };
  $effect(() => {
    const lines = stage?.events ?? [];
    const index = liveAt;
    untrack(() => {
      const { fresh, seen } = freshLines(lines, liveSeen);
      liveSeen = seen;
      if (!index || !fresh.length) return;
      const now = performance.now();
      let next: LiveState | null = null;
      for (const line of fresh) {
        const hit = liveHit(index, line);
        if (hit.wires.length || hit.boxes.length) next = addHit(next ?? live, hit, now, ++livePulse);
      }
      if (!next) return;
      live = next;
      liveTimer ??= setTimeout(liveEnd, LIVE_MS / 4);
    });
  });
  $effect(() => () => {
    if (liveTimer) clearTimeout(liveTimer);
  });
  const up = $derived(parentLevel(view));

  // A level from the URL: the workspace shows it too (a node selected, a group, the experience)
  onMount(() => {
    if (fromUrl && fromUrl.context.level !== "scene") onmove(stageMove(fromUrl.context));
  });

  // The URL carries the level (`?logic=`, decision L8) – again after a route change, which drops the query
  $effect(() => {
    const value = levelKey;
    void page.url.pathname;
    untrack(() => {
      const url = new URL(window.location.href);
      if (url.searchParams.get("logic") === value) return;
      url.searchParams.set("logic", value);
      // Before the router is up (the first render) it refuses: the next change writes it
      replaceState(url, page.state).catch(() => {});
    });
  });

  // A box asked for from elsewhere (the Log tab's problems): its level, marked
  $effect(() => {
    if (!logicFocus.asked) return;
    untrack(() => {
      const asked = logicFocus.take();
      if (asked) go(asked.context, { mark: asked.node });
    });
  });

  // The selection elsewhere (the stage, the tree, the Scenes panel, the search) moves the view while it follows
  $effect(() => {
    const state = selection.snapshot();
    const id = sceneId;
    if (!follow || selection.clearedBy === pane) return;
    untrack(() => {
      const next = followSelection(view, state, id);
      go(next, { stage: false, mark: sameContext(next, context) ? flash : null });
    });
  });

  // ── Boxes ──
  const selectedBox = (box: FlowBox): boolean => !!box.node && (pickSelected(box.node.pick, selection.snapshot(), sceneId, view) ||
    // a sound card selected here, in the Mix or the Inspector (#435: a strip is its card)
    !box.node.pick && !!box.node.soundAddress && !!selection.sound && selection.sound.scene === soundScene() && selection.sound.at === box.node.soundAddress);
  const pickBox = (box: FlowBox) => {
    if (box.pill) return;
    if (box.stub) return enterBox(box);
    if (box.node?.pick) onpick(box.node.pick);
    else if (box.node?.soundAddress) {
      const at = box.node.soundAddress;
      const doc = soundScene();
      if (soundData()?.modules[at] || soundData()?.compounds?.[at]) selection.selectSound(at, doc);
    }
  };
  const enterBox = (box: FlowBox) => {
    if (box.node?.output === "card") { inside = OUTPUT; return; }
    if (box.id.startsWith("compound:")) {
      const at = box.node?.soundAddress;
      if (at && !soundData()?.compounds?.[at]?.instrument) inside = at;
      return;
    }
    if (box.pill) return foldBox(box, false);
    if (box.stub) {
      const near = box.stub.side === "in" ? box.stub.edge.to[0] : box.stub.edge.from[0];
      go(box.stub.far, { mark: near });
    } else if (box.node?.enter) go(box.node.enter);
  };
  const goUp = () => { if (inside) inside = Object.entries(soundData()?.compounds ?? {}).find(([,g]) => g.members.includes(inside!))?.[0]; else if (up) go(up); };
  const keydown = (e: KeyboardEvent) => {
    const typing = (e.target as HTMLElement | null)?.closest('input, textarea, select, [role="slider"]');
    if (typing) return;
    // Delete and Backspace here are the panel's: the workspace's own (remove the selected tree node) never sees them
    if (e.key === "Delete" || e.key === "Backspace") e.stopPropagation();
    if (e.key === "Delete") {
      e.preventDefault();
      if (!editable) return say(readOnlyHint ?? "Read-only here.", true);
      const boxes = flow.boxes.filter(b => picked.includes(b.id));
      const notes = picked.filter(id => id.startsWith(NOTE_NODE)).map(id => id.slice(NOTE_NODE.length));
      if (boxes.length || pickedWires.length || notes.length) removeBoxes(boxes, pickedWires, notes);
    } else if (e.key === "Backspace" || (e.altKey && e.key === "ArrowUp")) {
      e.preventDefault();
      goUp();
    } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "g") {
      // As the Scenes strip: Ctrl+Shift+G ungroups the groups of the selected boxes (here – the Scenes panel's never sees it)
      e.preventDefault();
      e.stopPropagation();
      ungroupPicked();
    } else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "n") {
      // N: a note where the pointer is on the canvas
      const over = document.elementFromPoint(pointer.x, pointer.y)?.closest(".flow");
      const at = over ? canvasRef?.flowPoint?.(pointer) : null;
      if (!at) return;
      e.preventDefault();
      addNote({ at });
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "g") {
      // The deck's Ctrl+G: the selected boxes become a group (here – the Scenes panel's never sees it)
      e.preventDefault();
      e.stopPropagation();
      groupPicked();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "h") {
      // Blender's Ctrl+H: every box shows only its wired ports again
      e.preventDefault();
      if (!editable) return say(readOnlyHint ?? "Read-only here.", true);
      run({ op: "canvas", edit: { edit: "hideUnused" } });
    }
  };

  // ── Search ──
  let query = $state("");
  let searchOpen = $state(false);
  const searching = $derived(query.trim().length > 0);
  const index = $derived.by(() => (searching ? searchIndex(logic) : []));
  const hits = $derived(searching ? searchLogic(index, query) : []);
  const choose = (hit: SearchHit) => {
    go(hit.context, { mark: hit.node });
    query = "";
    searchOpen = false;
  };
  const searchKey = (e: KeyboardEvent) => {
    if (e.key === "Enter" && hits.length) {
      e.preventDefault();
      choose(hits[0]);
    } else if (e.key === "Escape") {
      assigning = null;
      query = "";
      searchOpen = false;
    }
  };

  // ── Editing (L-T4): gestures become ops, the ops' trees go to the stage like the Inspector's edits ──
  /**
   * Ops change the open scene's trees and rules at its scene and entity levels while the stage is there, and the
   * experience's own rules at the experience level
   */
  const editable = $derived(!!stage && (context.level === "experience" || ((context.level === "scene" || context.level === "entity") && context.scene === sceneId)));
  const readOnlyHint = $derived(
    context.level === "group" ? "Read-only at this level – open a scene or a target to edit its rules."
      : context.level === "experience" ? (stage ? null : "The stage is not up yet – editing starts with it.")
        : context.scene !== sceneId ? "Another scene – open it to edit its rules." : !stage ? "The stage is not up yet – editing starts with it." : null,
  );
  /** What the last op did, or why it was refused – shown briefly under the bar */
  let status = $state<{ text: string; refused: boolean } | null>(null);
  let statusTimer = 0;
  const say = (text: string, refused = false) => {
    status = { text, refused };
    clearTimeout(statusTimer);
    statusTimer = window.setTimeout(() => (status = null), refused ? 7000 : 5000);
  };
  /** Apply an op: its trees go to the stage (live at once; the autosave writes them to the draft, History has the step) */
  const run = (op: Op) => {
    const result = apply(op, logic, context);
    if (!result.ok) return say(result.reason, true);
    push(result);
  };
  /** An op's result to the stage and the saves */
  const push = (result: Extract<OpResult, { ok: true }>) => {
    for (const change of result.changed) void stage?.override(change.target, change.entity);
    // A scene's and the experience's rules save themselves (`PUT …/scenes/{sid}`, `PUT …/logic`), a step in History each
    for (const change of result.logic) {
      if (change.doc === "scene") logicEdit.setScene(change.scene, change.rules);
      else logicEdit.setExperience(change.rules);
    }
    // The ports exposed on the boxes: the level's canvas, saved with its rules
    for (const change of result.canvas) logicEdit.setCanvas(change);
    say(result.words);
  };
  function soundScene() { return context.level === "scene" || context.level === "entity" ? context.scene : undefined; }
  function soundData() {
    const scene = soundScene();
    return scene ? logic.scenes.find(item => item.id === scene)?.sound : logic.sound;
  };
  let savingInstrument = $state<{ at: string; scene?: string; outputs: string[]; controls: { id: string }[] } | null>(null);
  const startInstrument = (at: string) => {
    const graph = soundData();
    if (!graph) return;
    const ports = instrumentPorts(graph, at);
    savingInstrument = { at, scene: soundScene(),
      outputs: ports.filter(port => port.spec.signal === "audio" && port.spec.direction === "out").map(({ id }) => id),
      controls: ports.filter(port => port.spec.signal === "control" && port.spec.direction !== "out").map(({ id }) => ({ id })),
    };
  };
  const saveInstrument = async (name: string, output: string, labels: Record<string, string>) => {
    const intent = savingInstrument;
    const projectId = experienceId;
    const graph = soundData();
    if (!intent || !graph || !editable || soundScene() !== intent.scene) throw new Error("Reopen the group to save it as an instrument.");
    const scenePorts = projected.nodes.flatMap(node => node.ports.flatMap(port => port.sound && "item" in port.sound ? [port.sound] : []));
    const prepared = prepareInstrument(graph, intent.at, name, output, labels, scenePorts);
    const asset = await library.saveInstrument(projectId, prepared.definition);
    if (experienceId !== projectId || soundScene() !== intent.scene || soundData() !== graph) {
      throw new Error(`Saved ${name} in the Library. The Logic group changed while saving. Reopen it to fold the current group.`);
    }
    logicEdit.setSound(intent.scene, prepared.fold(asset));
    say(`Saved ${name.trim()} in the Library.`);
  };
  const addInstrument = async (asset: LibraryInstrument, pin?: Pin | null) => {
    if (!editable) return say(readOnlyHint ?? "Open an editable Logic level.", true);
    if ("ref" in asset && soundPlugins.autoLoading) return say("The factory instrument's sound modules are loading.", true);
    const projectId = experienceId, doc = soundScene(), parent = inside, location = levelKey;
    if (parent && soundData()?.compounds?.[parent]?.instrument) return say("Place the instrument outside the existing Library placement.", true);
    try {
      const saved = await library.readInstrument(projectId, asset);
      if (experienceId !== projectId || levelKey !== location) return;
      const result = placeInstrument(soundData() ?? { modules: {}, links: [] }, saved, saved.definition,
        projected.nodes.flatMap(node => node.soundAddress ? [node.soundAddress] : []), parent);
      logicEdit.setSound(doc, result.sound);
      const id = `compound:${result.at}`;
      if (pin) canvasOp({ edit: "place", positions: { [id]: pin } });
      selection.selectSound(result.at, doc);
      await tick();
      if (levelKey === location) canvasRef?.selectBoxes?.([id], false, true);
    } catch (error) { say(errorText(error), true); }
  };
  $effect(() => {
    if (library.experienceId !== experienceId) void library.load(experienceId);
  });
  let assigning = $state<[string,string] | null>(null);
  const assignFace = (box: FlowBox, item: string): boolean => {
    if (!assigning) return false;
    const next = soundConnection(assigning,[box.id,item]);
    if (!next || !authorGraph) return false;
    const source=soundPort(assigning), dest=soundPort([box.id,item]);
    if (!source?.sound || !("item" in source.sound) || !dest?.sound || !("item" in dest.sound)) return false;
    const candidate={from:source.sound,to:dest.sound,assign:newRouteId(authorGraph.links)};
    const existing=assignedLeaf(authorGraph,candidate);
    if (existing) {
      const thread=threads.threads.find(t=>t.members.some(m=>isAssignRoute(m.link) && m.link.assign===existing.assign));
      if(thread) pickedWires=["assign:"+thread.id];
      return true;
    }
    if (!dest.many && next===soundData()) return false;
    const old=soundData()!.links;
    const kept=authorGraph.links.filter((_,i)=>next.links.includes(old[i]));
    saveAssigned({...authorGraph,links:[...kept,candidate]});
    return true;
  };
  const editFaceValue = (box: FlowBox, item: string | StickPosition, value?: number | null) => {
    const node = box.node, exposed = typeof item === "string" ? node?.exposedItems?.[item] : undefined;
    const graph = soundData(), at = exposed?.port.at ?? node?.soundAddress;
    if (!editable || !node || !at || !graph) return;
    let updateValues: (values: SoundModuleData["values"]) => SoundModuleData["values"];
    if (typeof item === "string") {
      if (assigning) { assignFace(box,"sound:"+item); return; }
      const inlet = exposed?.port.item ?? item;
      // A compound's public event inlet fires through the placement, so an instrument's trigger targets fire with it (#472).
      if (value === undefined) { void (exposed && node.soundAddress ? stage?.fireSound(node.soundAddress,item,!soundScene()) : stage?.fireSound(at,inlet,!soundScene())); return; }
      if (node.soundAddress && graph.compounds?.[node.soundAddress]?.instrument?.controls[item]) {
        const bound = setInstrumentValue(graph, node.soundAddress, item, value);
        if (bound) logicEdit.setSound(soundScene(), bound);
        return;
      }
      updateValues = values => withSoundSetting(values, inlet, value);
    } else {
      if (assigning || node.soundModule?.module !== "stick") return;
      updateValues = values => ({ ...values, ...item });
    }
    const pick = exposed?.pick ?? node.pick;
    if (pick?.kind === "node" && stage) {
      const tree = stage.treeOf(pick.target);
      const entity = tree && nodeAt(tree,pick.path);
      if (tree && entity) void stage.override(pick.target,withNode(tree,pick.path,{ ...entity, components:entity.components?.map(c => c.type === "sound" ? { ...c, values:updateValues(c.values as SoundModuleData["values"]) } : c) }));
    } else if (at === OUTPUT && typeof item === "string" && (item === "gain" || item === "ceiling")) {
      // The Output's master gain and the limiter's ceiling (#446): the graph's own Master, made when first set
      logicEdit.setSound(soundScene(), withOutputValue(graph, item, value ?? null));
    } else if (graph.modules[at]) {
      const mod = graph.modules[at];
      logicEdit.setSound(soundScene(),{ ...graph, modules:{ ...graph.modules,[at]:{ ...mod, values:updateValues(mod.values) } } });
    }
  };
  const setFace = (id: string, kind: "node" | "inspector", name: string, patch: Partial<FaceItem>) => {
    const scene = soundScene();
    let faces = levelCanvas?.faces ?? {};
    const ids = kind === "inspector" && picked.includes(id) ? picked : [id];
    for (const cardId of ids) {
      const card = view.nodes.find(n => n.id === cardId);
      const spec = card?.exposedItems ? { interface: Object.fromEntries(Object.entries(card.exposedItems).map(([n,i])=>[n,i.spec])) } :
        card?.soundModule && soundModuleSpec(card.soundModule.module);
      const entry = spec && soundFaceItems(spec, kind).find(entry => entry.name === name);
      if (entry) faces = updateFace(faces, cardId, kind, name, entry.base, patch);
    }
    const canvas = { ...levelCanvas, faces };
    logicEdit.setCanvas(scene ? { doc:"scene", scene, canvas } : { doc:"experience", canvas });
  };
  const soundPort = ([id, port]: [string, string]) => {
    const node = view.nodes.find(item => item.id === id);
    const pin = node?.ports.find(item => item.id === port);
    if (pin && !pin.sound && node?.kind === "event" && pin.dir === "out") {
      const own = node.pick?.kind === "node" ? node.pick : undefined;
      const at = own ? (own.path.length ? `${own.target}/${own.path.join(".")}` : own.target) : undefined;
      return { ...pin, sound: { event: node.label, ...(at ? { at } : {}) } };
    }
    return pin;
  };
  const soundConnection = (from: [string, string], to: [string, string]): SoundData | undefined => {
    const source = soundPort(from);
    const target = soundPort(to);
    const sound = soundData();
    if (!sound || !source || !target) return;
    if (inside && (from[0] === "border:in" || to[0] === "border:out")) {
      const group = sound.compounds?.[inside];
      const input = from[0] === "border:in";
      const port = input ? target.sound : source.sound;
      const alias = input ? from[1] : to[1];
      if (!group || !port || !("item" in port) || !group.members.includes(port.at) ||
          source.dir !== "out" || target.dir !== "in" || source.signal !== target.signal) return;
      return { ...sound, compounds: { ...sound.compounds, [inside]: {
        ...group, interface: { ...group.interface, [alias]: port }
      } } };
    }
    // A named inlet of the Output (#446): a bus's route to Master, or a wire into that bus – found by its id now
    if (inletBus(sound, to[1]) && source.sound && "item" in source.sound && source.dir === "out" && source.signal === "audio") {
      return connectOutput(sound, source.sound, to[1]);
    }
    return connectSound(sound, source, target);
  };
  const canConnect = (from: [string, string], to: [string, string]) =>
    editable && (!!soundConnection(from, to) || apply({ op: "connect", from, to }, logic, context).ok);
  const editSoundEdge = (id: string, patch?: Partial<SoundLink>): boolean => {
    const sound = soundData();
    const link = view.edges.find(edge => edge.id === id)?.sound;
    if (!editable || !sound || !link) return false;
    logicEdit.setSound(soundScene(), editSoundLink(sound, link, patch));
    return true;
  };
  /** The handles that take a wire dragged from a port (the canvas lights them): every port on the other side the op would take */
  const takesFrom = (from: [string, string], dir: "in" | "out"): Map<string, Set<string>> => {
    const takes = new Map<string, Set<string>>();
    if (!editable) return takes;
    const ports = takesWire(logic, context, from, dir);
    for (const box of flow.boxes) {
      const ids = ports.get(box.id);
      if (box.stub) continue;
      for (const port of box.ports) {
        const end: [string, string] = [box.id, port.id];
        if (port.dir === dir || !(ids?.has(port.id) || (dir === "in" ? soundConnection(end, from) : soundConnection(from, end)))) continue;
        takes.set(box.id, (takes.get(box.id) ?? new Set()).add(handleId(port)));
      }
    }
    return takes;
  };
  /** A wire let go where it does not fit: the op's refusal says why (B8) */
  const refused = (from: [string, string], to: [string, string]) => {
    const result = apply({ op: "connect", from, to }, logic, context);
    if (!result.ok) say(result.reason, true);
  };
  /** Where the pointer last was on the panel: a wire to a plugin's pin opens its events' menu there */
  let pointer = { x: 0, y: 0 };
  /**
   * A wire let go on a port that takes it: the connect op – at a plugin's emits or listens (#334) with more than one event,
   * the menu of its events first (the wire picks one)
   */
  const connectWire = (from: [string, string], to: [string, string]) => {
    const sound = soundConnection(from, to);
    if (sound) return logicEdit.setSound(soundScene(), sound);
    const ends = [from, to].map(([id, port]) => ({ node: view.nodes.find(n => n.id === id), port }));
    const end = ends.find(e => e.node?.kind === "plugin" && (e.port === "emits" || e.port === "listens"));
    const names = end ? (end.port === "emits" ? end.node!.bus?.emits : end.node!.bus?.listens) ?? [] : [];
    if (names.length < 2) return run({ op: "connect", from, to });
    const verb = end!.port === "emits" ? "listens to" : "emits";
    menu = {
      at: { ...pointer }, head: `Which event – the rule ${verb} it`, add: null,
      items: names.map(name => ({ key: `event:${name}`, label: name, detail: `${end!.node!.label} ${end!.port}`, select: () => run({ op: "connect", from, to, event: name }) })),
    };
  };
  /** The box's +: its hidden ports to show, and hiding the unused ones again */
  const exposeMenu = (box: FlowBox, at: { x: number; y: number }) => {
    if (!editable) return say(readOnlyHint ?? "Read-only here.", true);
    const items: LogicMenuItem[] = box.hidden.map(p => ({
      key: `show:${p.dir}:${p.id}`, label: p.kind === "action" ? `Show the ${p.label} action` : p.kind === "event" ? `Show the ${p.label} event` : `Show ${p.label}`, detail: [p.owner, p.detail].filter(Boolean).join(" · "),
      select: () => run({ op: "canvas", edit: { edit: "expose", box: box.id, ports: [p.id] } }),
    }));
    if (box.hidden.length > 1) items.push({ key: "show:all", label: "Show every port", select: () => run({ op: "canvas", edit: { edit: "expose", box: box.id, ports: box.hidden.map(p => p.id) } }) });
    items.push({ key: "hide", label: "Hide unused ports", detail: "this box", select: () => run({ op: "canvas", edit: { edit: "hideUnused", box: box.id } }) });
    items.push({ key: "hide:all", label: "Hide unused ports on every box", detail: "Ctrl+H", select: () => run({ op: "canvas", edit: { edit: "hideUnused" } }) });
    menu = { at, head: `${box.node?.label ?? ""} – ports`, add: null, items };
  };

  // ── The deck's canvas (L-T7): placing, folding, groups ──
  const canvasOp = (edit: Extract<Op, { op: "canvas" }>["edit"]) => {
    if (!editable) return say(readOnlyHint ?? "Read-only here.", true);
    run({ op: "canvas", edit });
  };
  /** A box's chevron folds it to its head; a folded group's pill opens the group */
  const foldBox = (box: FlowBox, folded: boolean) => {
    if (box.pill) return canvasOp({ edit: "foldGroup", group: box.pill.id, folded: false });
    if (box.node) canvasOp({ edit: "fold", box: box.id, folded });
  };
  /** The selected boxes (the level's own – not a stub or a pill) become a group */
  const groupPicked = () => {
    const boxes = picked.filter(id => view.nodes.some(n => n.id === id));
    if (!boxes.length) return say(editable ? "Select the boxes to group first (Shift adds to the selection)." : readOnlyHint ?? "Read-only here.", true);
    canvasOp({ edit: "group", boxes });
  };
  /** The groups of the selected boxes go – their boxes stay (Ctrl+Shift+G) */
  const ungroupPicked = () => {
    if (!editable) return say(readOnlyHint ?? "Read-only here.", true);
    const groups = (levelCanvas?.groups ?? []).filter(g => g.members.some(m => picked.includes(m))).map(g => g.id);
    if (!groups.length) return say("None of the selected boxes is in a group – select a group's boxes (a click on its head), then Ctrl+Shift+G.", true);
    canvasOp({ edit: "ungroup", groups });
  };
  /** A group's menu: its frame head's right click, or its folded pill's */
  const groupMenu = (id: string, at: Pin) => {
    const group = levelCanvas?.groups?.find(g => g.id === id);
    const shown = flow.groups.find(g => g.id === id);
    if (!group || !shown) return;
    const off = editable ? null : readOnlyHint ?? "Read-only here.";
    menu = { at, head: group.label || group.id, add: null, items: [
      { key: "select", label: "Select its boxes", detail: "Click the head", disabled: off ?? (shown.folded ? "Open the group first – a folded group is one pill." : null),
        select: () => canvasRef?.selectBoxes?.(shown.members) },
      { key: "rename", label: "Rename…", detail: "Click its name", disabled: off ?? (shown.folded ? "Open the group first." : null), select: () => renameGroup(group.label) },
      { key: "colour", label: "Next colour", detail: "Its swatch", disabled: off, select: () => canvasOp({ edit: "groupColour", group: group.id }) },
      { key: "fold", label: shown.folded ? "Open the group" : "Fold to one pill", detail: shown.folded ? "Double-click" : "Its chevron", disabled: off,
        select: () => canvasOp({ edit: "foldGroup", group: group.id, folded: !shown.folded }) },
      { key: "ungroup", label: "Ungroup", detail: "Ctrl+Shift+G", disabled: off, select: () => canvasOp({ edit: "ungroup", groups: [group.id] }) },
    ] };
  };
  /** Rename from the menu: the frame's name field opens (the frame owns the in-place edit) */
  const renameGroup = (label: string) => {
    const name = document.querySelector<HTMLButtonElement>(`.flow [aria-label="Group ${CSS.escape(label)}"] button.name`);
    if (name) name.click();
    else say(`Click ${label}'s name on its frame to rename it.`);
  };
  /** Who writes a note: the signed-in person, by their address's name (the content keeps no address) */
  const author = $derived(session.user?.email.split("@")[0] ?? "");
  /** A new note: free at a point of the flow, or beside a box */
  const addNote = (where: { at?: Pin; box?: string }) => canvasOp({ edit: "note", ...where, ...(author ? { author } : {}) });
  const noteText = (note: string, text: string) => canvasOp({ edit: "noteText", note, text });
  const pinnedHere = $derived(view.nodes.some(n => !!levelCanvas?.positions?.[n.id]));

  /** The boxes selected on the canvas; the rule among them is where an action or a condition goes */
  let picked = $state<string[]>([]);
  /** The wires selected on the canvas (the view's edge ids): Delete disconnects them */
  let pickedWires = $state<string[]>([]);
  const selectedControl = $derived(pickedWires.length === 1
    ? view.edges.find(edge => edge.id === pickedWires[0] && edge.sound && edge.signal === "control")
    : undefined);
  $effect.pre(() => {
    void levelKey;
    picked = [];
    pickedWires = [];
    live = emptyLive();
  });
  /** The rule a rule box stands for (its home without the part) */
  const ruleRefOf = (box: string): RuleRef | null => {
    const home = view.nodes.find(n => n.id === box && n.kind === "rule")?.home;
    return home ? refOf(home) : null;
  };
  const selectedRule = $derived(picked.map(ruleRefOf).find(r => r !== null) ?? null);
  /**
   * Where a new rule goes: a node box picked here, else the workspace's selected node in this scene, else the entity
   * level's own node; at the scene level with no node selected the scene's own rules, at the experience level the experience's
   */
  const place = $derived.by((): RulePlace | null => {
    if (!editable) return null;
    if (context.level === "experience") return { doc: "experience" };
    const box = view.nodes.find(n => picked.includes(n.id) && n.pick?.kind === "node");
    if (box?.pick?.kind === "node") return { doc: "entity", target: box.pick.target, path: box.pick.path };
    const s = selection.snapshot();
    const inScene = s.target && !s.entry && content.scene(sceneId)?.targets.some(t => t.id === s.target);
    if (context.level === "entity") {
      return inScene && s.target === context.target && !s.onTarget && context.path.every((p, i) => s.node[i] === p)
        ? { doc: "entity", target: s.target!, path: s.node } : { doc: "entity", target: context.target, path: context.path };
    }
    return inScene && !s.onTarget ? { doc: "entity", target: s.target!, path: s.node } : { doc: "scene", scene: sceneId };
  });

  // ── The menu: right click, the + button, a node type dropped from the Library ──
  type Pin = { x: number; y: number };
  /** `input`: the menu's field is a value to type (a payload, a variable's value) – its items follow what is typed */
  type MenuState = {
    at: Pin; head: string; add: { kind: string | null; from?: WireFrom | null; pin?: Pin | null } | null; items: LogicMenuItem[];
    input?: { placeholder: string; label: string; items: (typed: string) => LogicMenuItem[] };
  };
  let menu = $state<MenuState | null>(null);
  let menuQuery = $state("");
  const addContext = $derived<AddContext>({
    content: logic, context, place, rule: selectedRule,
    liveVariables: (stage?.vars ?? []).map(v => v.name), liveEvents: (stage?.events ?? []).map(e => e.event),
  });
  /** A choice as a menu row; `pin`: the box it makes is pinned there (a right click or a wire let go on the empty canvas) */
  const rowOf = (c: AddChoice, pin: Pin | null | undefined): LogicMenuItem => ({
    key: c.key, label: c.label, detail: c.detail, disabled: c.disabled, group: c.group, signal: c.signal, type: c.type,
    select: () => c.op && run(pin && c.op.op !== "canvas" ? { ...c.op, pin } : c.op),
  });
  const menuItems = $derived.by((): LogicMenuItem[] => {
    const add = menu?.add;
    if (menu?.input) return menu.input.items(menuQuery);
    if (!add) return menu?.items ?? [];
    const choices = add.from ? wireChoices(addContext, add.from, { query: menuQuery }) : addChoices(addContext, { kind: add.kind, query: menuQuery });
    const rows = choices.map(c => rowOf(c, add.pin));
    if (!add.from && !add.kind) {
      for (const asset of library.experienceId === experienceId ? library.instruments() : []) {
        const label = instrumentName(asset);
        if (`instrument ${label}`.toLowerCase().includes(menuQuery.trim().toLowerCase())) {
          rows.push({ key: `instrument:${asset.id}`, label, group: "Instruments",
            disabled: "ref" in asset && soundPlugins.autoLoading ? "Loading sound modules" : null,
            select: () => void addInstrument(asset, add.pin) });
        }
      }
      for (const [type, label] of soundTypes) {
        if (!`sound ${label}`.toLowerCase().includes(menuQuery.trim().toLowerCase())) continue;
        rows.push({ key: `sound:${type}`, label, group: "Sound", select: () => addSound(type, add.pin) });
      }
    }
    // A right click on the empty canvas: a note there, too (schema 5.3)
    const pin = add.pin;
    if (pin && !add.from && !add.kind && "add note".includes(menuQuery.trim().toLowerCase())) {
      rows.unshift({ key: "note", label: "Add note", detail: "N – an annotation, no logic", group: "Canvas", select: () => addNote({ at: pin }) });
    }
    return rows;
  });
  /** The menu's head: the verb and the kind – where it goes is the breadcrumb's (Tilman, 2026-11-21) */
  const soundTypes = $derived.by(() => {
    void soundPlugins.version;
    return [
    ["macro", "Macro"], ["stick", "XY stick"], ["video", "Video sound"], ["follower", "Follower"], ["vca", "VCA"], ["osc", "Oscillator"], ["env", "Envelope"], ["haptic", "Haptic"],
      ...Array.from(pluginSoundSpecs, ([type, spec]) => [type, spec.label ?? type]),
    ];
  });
  const soundProvider = (type: string): SoundProviderRef | undefined => {
    const registration = pluginSoundFactories.get(type);
    const candidates = soundPlugins.stored.filter(source => source.soundModules?.includes(type));
    const source = candidates.length === 1 && candidates[0].id === registration?.owner ? candidates[0] : undefined;
    if (!source) return;
    return source.factory
      ? { kind: "factory", bundle: "osct", item: source.factory.item }
      : { kind: "project", id: source.id };
  };
  const addSound = (type: string, pin?: Pin | null, graphOnly = false) => {
    const providerRef = soundProvider(type);
    // A bus gets its stable identity once, here (#435): the Mix and the host address it by the id, a rename keeps it
    const doc = soundScene();
    const sound = soundData() ?? { modules: {}, links: [] };
    const module: SoundModuleData = { ...(type === "bus" && { id: newBusId() }), module: type, ...(providerRef && { providerRef }) };
    const target = selection.target;
    const path = selection.node;
    const root = doc && target && stage ? stage.treeOf(target) : undefined;
    const node = root && nodeAt(root, path);
    // A follower placed from the Library starts on its play-state mode (#442)
    const placement: SoundModuleData = type === "follower" ? { ...module, values: { mode: "play-state" } } : module;
    // A Spatial insert (#478) is attached to the selected scene node, whatever it is – it follows that node's pose
    if (soundModuleSpec(type)?.spatial) {
      if (!doc || !root || !target || !stage || selection.onTarget || inside) {
        return say("Select the scene node Spatial follows – in the Tree or on the stage – then place it.", true);
      }
      const placed = placeSpatial(root, target, path, placement, sound);
      if (typeof placed === "string") return say(placed, true);
      void stage.override(target, placed.tree);
      logicEdit.setSound(doc, placed.sound);
      return;
    }
    const onNode = !graphOnly && !pin && !inside && !selection.onTarget && node && ((node.type === "model" && type !== "video") || (node.type === "video" && type === "video"));
    if (onNode && root && target && stage) {
      if (node.components?.some(component => component.type === "sound")) return say("This node already runs a sound module.", true);
      void stage.override(target, withNode(root, path, { ...node, components: [...node.components ?? [], { type: "sound", ...placement }] }));
      if (!soundData()) logicEdit.setSound(doc, sound);
      return;
    }
    if (type === "video") return say("Select a video node to add its sound.", true);
    let at = type;
    for (let index = 2; sound.modules[at] || sound.compounds?.[at] || view.nodes.some(n => n.soundAddress === at); index++) at = `${type}-${index}`;
    const group = inside && sound.compounds?.[inside];
    logicEdit.setSound(doc, { ...sound, modules: { ...sound.modules, [at]: placement },
      ...(inside && group && { compounds: { ...sound.compounds, [inside]: { ...group, members: [...group.members, at] } } })
    });
    if (pin) canvasOp({ edit: "place", positions: { ["sound:" + at]: pin } });
    selection.selectSound(at, doc);
    const level = levelKey;
    const id = `sound:${at}`;
    void tick().then(() => {
      if (levelKey === level && flow.boxes.some(box => box.id === id)) canvasRef?.selectBoxes?.([id], false, true);
    });
  };
  const addHead = (kind: string | null) => `Add${kind ? ` ${kind}` : ""}`;
  const openAdd = (at: Pin, kind: string | null = null, pin: Pin | null = null) => {
    if (!editable) return say(readOnlyHint ?? "Read-only here.", true);
    menuQuery = "";
    // A type dropped with exactly one choice is added at once
    const only = kind ? addChoices(addContext, { kind }) : [];
    if (only.length === 1 && only[0].op) return run(only[0].op);
    menu = { at, head: addHead(kind), add: { kind, pin }, items: [] };
  };
  /** A wire let go on the empty canvas (#334): what can be made there and wired to its port, pinned where it was let go */
  const wireDrop = (from: [string, string], dir: "in" | "out", at: Pin, flowAt: Pin | null) => {
    const soundPin = soundPort(from);
    if (editable && soundPin?.sound) {
      const choices: LogicMenuItem[] = [];
      for (const node of view.nodes) for (const port of node.ports) {
        if (!port.sound || port.dir === dir) continue;
        const end: [string,string] = [node.id,port.id];
        const a = dir === "out" ? from : end, b = dir === "out" ? end : from;
        if (soundConnection(a,b)) choices.push({ key:JSON.stringify(end),label:node.label+" · "+port.label,select:()=>connectWire(a,b) });
      }
      menu = {at,head:dir==="out"?"Connect to inlet":"Connect from outlet",add:null,items:choices};
      return;
    }
    if (!editable) return say(readOnlyHint ?? "Read-only here.", true);
    const node = view.nodes.find(n => n.id === from[0]);
    if (!node) return;
    const port = node.ports.find(p => p.id === from[1] && p.dir === dir);
    menuQuery = "";
    if (port?.sound) {
      const items = view.nodes.flatMap(box => box.ports.flatMap(other => {
        const end: [string, string] = [box.id, other.id];
        const [source, target] = dir === "in" ? [end, from] : [from, end];
        return soundConnection(source, target)
          ? [{ key: JSON.stringify(end), label: `${box.label} · ${other.label}`, select: () => connectWire(source, target) }]
          : [];
      }));
      menu = { at, head: `${dir === "in" ? "Feed" : "Connect"} ${node.label} · ${port.label}`, add: null, items };
      return;
    }
    menu = { at, head: `Add – wired to ${node.label}${port?.label ? ` · ${port.label}` : ""}`, add: { kind: null, from: { node, port: from[1], dir }, pin: flowAt }, items: [] };
  };
  /**
   * Delete selected notes, wires, rules and graph-owned sound cards. Rules go from the last one up so their indexes
   * stay valid. Sound links are matched to the original selection before deleting cards can change wire indexes.
   */
  const removeBoxes = (boxes: FlowBox[], edges: string[], notes: string[] = []) => {
    if (!editable) return say(readOnlyHint ?? "Read-only here.", true);
    canvasRef?.selectBoxes?.([]);
    picked = [];
    pickedWires = [];
    const sound = soundData();
    edges=edges.filter(id=>!id.startsWith("assign:"));
    if(!edges.length && !boxes.length && !notes.length) return;
    const cuts = view.edges.filter(edge => edges.includes(edge.id) && edge.sound);
    const cutIds = new Set(cuts.map(edge => edge.id));
    const nodes = boxes.flatMap(box => box.node && !box.stub && !box.pill ? [box.node] : []);
    const deleted = sound && deleteSoundSelection(sound, nodes, new Set(cuts.map(edge => edge.sound!)));
    const removed = new Set(deleted?.removed.values());
    const refs = boxes.flatMap(b => (b.node?.kind === "rule" ? [ruleRefOf(b.id)] : [])).filter((r): r is RuleRef => r !== null).sort((x, y) => y.rule - x.rule);
    const kept = nodes.find(node => node.kind !== "rule" && !removed.has(node.id));
    const owner = graphSoundCard(sound, kept)?.owner;
    const keptReason = kept && (owner !== undefined ? `${kept.label} belongs to the ${owner} sound module.`
      : kept.pick?.kind === "node" ? `${kept.label} can be deleted from the scene tree.`
        : `${kept.label} is protected at this level.`);
    // Notes first (an empty text removes one), then the wires, then the rules from the last one up
    const ops: Op[] = [
      ...notes.map((note): Op => ({ op: "canvas", edit: { edit: "noteText", note, text: "" } })),
      ...edges.filter(edge => !cutIds.has(edge)).map((edge): Op => ({ op: "disconnect", edge })),
      ...refs.map((ref): Op => ({ op: "removeRule", home: { ...ref, part: "on" } })),
    ];
    if (ops.length === 1 && !deleted && !kept) return run(ops[0]);
    let docs = logic;
    let merged: Extract<OpResult, { ok: true }> | null = null;
    const refused: string[] = [];
    for (const op of ops) {
      const result = apply(op, docs, context);
      if (!result.ok) { refused.push(result.reason); continue; }
      docs = result.content;
      const key = (c: { doc?: string; scene?: string; target?: string }) => c.target ?? c.scene ?? c.doc;
      merged = !merged ? result : {
        ...result,
        changed: [...merged.changed.filter(c => !result.changed.some(n => key(n) === key(c))), ...result.changed],
        logic: [...merged.logic.filter(c => !result.logic.some(n => key(n) === key(c))), ...result.logic],
        canvas: [...merged.canvas.filter(c => !result.canvas.some(n => key(n) === key(c))), ...result.canvas],
      };
    }
    if (!merged && !deleted) return say(refused[0] ?? keptReason ?? "Nothing deleted.", true);
    const count = ops.length - refused.length + removed.size + cuts.length;
    const detail = [refused[0], keptReason].filter(Boolean).join(" ");
    const words = `${count === 1 ? "Deleted 1 item" : `Deleted ${count} items`}.${detail ? ` ${detail}` : ""}`;
    if (deleted) {
      const scene = soundScene();
      const canvas = merged ? (scene ? docs.scenes.find(item => item.id === scene)?.canvas : docs.canvas) : levelCanvas;
      const here = noteView(context);
      const nextCanvas = withoutCanvasBoxes(canvas, removed, note => note.view === here ? flow.notes.find(drawn => drawn.id === note.id) : undefined);
      if (merged) push({ ...merged, words });
      logicEdit.setSound(scene, deleted.sound, removed.size ? { canvas: nextCanvas } : undefined);
      if (selection.sound?.scene === scene && selection.sound && deleted.removed.has(selection.sound.at)) selection.sound = null;
      if (assigning && removed.has(assigning[0])) assigning = null;
      if (!merged) say(words);
    } else if (merged) push({ ...merged, words });
  };
  // ── Testing on the stage (#334): fire an event, set a variable, run a rule – the running stage only, never the draft ──
  const types = $derived(logicTypes(logic));
  /** What a box offers to set off on the stage (`logic/fire.ts`) */
  const stageItemsOf = (box: FlowBox): StageItem[] => (box.node && !box.stub && !box.pill
    ? stageItems(box.node, logic, { running: stage?.status === "running", scene: stage?.sceneId ?? null, context, types, vars: stage?.vars ?? [] }) : []);
  /** An event box the ▶ on its head fires now */
  const fireable = (box: FlowBox): boolean => stageItemsOf(box).some(i => i.key === "stage:fire" && !i.disabled);
  const fireBox = (box: FlowBox) => {
    const item = stageItemsOf(box).find(i => i.key === "stage:fire");
    if (item) stageAct(item.action, { x: 0, y: 0 }, item.disabled);
  };
  const RESET = "Restart on the stage resets it";
  const fireNow = (event: string, payload: Record<string, unknown> | undefined) => {
    const refused = stage ? stage.fire(event, payload) : NOT_RUNNING;
    say(refused ?? `Fired ${event}${payload ? ` with ${describePayload(payload)}` : ""} on the stage, by hand – the Log and Trace show what it set off. ${RESET}.`, !!refused);
  };
  const setNow = (name: string, value: string | number | boolean, scope: Extract<StageAction, { kind: "set" }>["scope"]) => {
    if (!stage) return say(NOT_RUNNING, true);
    void stage.setVar(name, value, scope).then(refused => say(refused ?? `${name} = ${JSON.stringify(value)} on the stage (${scope}), by hand. ${RESET}.`, !!refused));
  };
  /** A menu whose field is a value to type – opened once the menu that asked for it has gone (so its field takes the focus) */
  const askMenu = (next: MenuState) => {
    menu = null;
    menuQuery = "";
    void tick().then(() => (menu = next));
  };
  /** Do what a stage item says (`off`: why it cannot – said instead) */
  const stageAct = (action: StageAction, at: Pin, off: string | null = null) => {
    if (off) return say(off, true);
    if (!stage) return say(NOT_RUNNING, true);
    if (action.kind === "fire") {
      if (!action.ask) return fireNow(action.event, undefined);
      const event = action.event;
      return askMenu({ at, head: `Fire ${event} – its payload`, add: null, items: [], input: {
        placeholder: "key: value, key: value – or nothing", label: "The payload",
        items: typed => {
          const parsed = parsePayload(typed);
          return [{ key: "fire", label: parsed.ok && parsed.value ? `Fire with ${describePayload(parsed.value)}` : `Fire ${event}${parsed.ok ? " with no payload" : ""}`,
            detail: "on the stage's bus, by hand", disabled: parsed.ok ? null : parsed.reason, select: () => { if (parsed.ok) fireNow(event, parsed.value); } }];
        },
      } });
    }
    if (action.kind === "tap") {
      const target = action.target;
      void stage.tap(target).then(ok => say(ok ? `Tapped ${target} on the stage, by hand – its nodes got the tap. ${RESET}.` : `${target} is not found on the stage – show its target first.`, !ok));
      return;
    }
    if (action.kind === "set") {
      const { name, type, scope } = action;
      if (type === "boolean") {
        return askMenu({ at, head: `Set ${name} on the stage (${scope})`, add: null, items: [true, false].map(value => ({
          key: String(value), label: `${name} = ${value}`, detail: "varChanged, by hand", select: () => setNow(name, value, scope),
        })) });
      }
      return askMenu({ at, head: `Set ${name} on the stage (${type ?? "untyped"} · ${scope})`, add: null, items: [], input: {
        placeholder: type === "string" ? "The text" : type ? `A ${type}` : "true, false, a number or a text", label: `${name}'s value`,
        items: typed => {
          const parsed = parseValue(type, typed);
          return [{ key: "set", label: parsed.ok ? `${name} = ${JSON.stringify(parsed.value)}` : `Set ${name}`, detail: "varChanged, by hand",
            disabled: parsed.ok ? null : parsed.reason, select: () => { if (parsed.ok) setNow(name, parsed.value, scope); } }];
        },
      } });
    }
    const result = stage.runRule(action.home, action.rule);
    say(result === "ran" ? `Ran the rule on the stage as if ${action.on} came, by hand – the Log and Trace show what it did. ${RESET}.`
      : result === "held" ? "Its when is false on the stage – nothing ran (set its variables first)."
        : result === "stopped" ? NOT_RUNNING : "That rule is not on the stage – Restart the stage, then try again.", result !== "ran" && result !== "held");
  };

  const openMenu = (at: Pin, target: CanvasTarget, flowAt?: Pin) => {
    if (target.kind === "pane") return openAdd(at, null, flowAt ?? null);
    if (target.kind === "pin") return wireDrop([target.box, target.port], target.dir, at, null);
    if (target.kind === "group") return groupMenu(target.group, at);
    if (target.kind === "note") {
      const note = target.note;
      const off = editable ? null : readOnlyHint ?? "Read-only here.";
      menu = { at, head: `Note${note.author ? ` by ${note.author}` : ""}`, add: null, items: [
        { key: "edit", label: "Edit the note", detail: "Double-click", disabled: off,
          select: () => document.querySelector<HTMLElement>(`.svelte-flow__node[data-id="${CSS.escape(`${NOTE_NODE}${note.id}`)}"] .note`)?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })) },
        { key: "delete", label: "Delete the note", detail: "Delete", disabled: off, select: () => noteText(note.id, "") },
      ] };
      return;
    }
    if (target.kind === "wire") {
      if (target.edge.startsWith("assign:")) {pickedWires=[target.edge];return;}
      const edge = view.edges.find(edge => edge.id === target.edge);
      const items: LogicMenuItem[] = [{
        key: "disconnect", label: "Disconnect", detail: "Delete", disabled: editable ? null : readOnlyHint,
        select: () => { if (!editSoundEdge(target.edge)) run({ op: "disconnect", edge: target.edge }); },
      }];
      if (edge?.sound && edge.signal === "control" && editable) items.push({
        key: "depth", label: "Set depth…", detail: String(edge.sound.depth ?? 1),
        select: () => askMenu({ at, head: "Control wire depth", add: null, items: [], input: {
          placeholder: "-1 to 1", label: "Depth", items: typed => {
            const depth = Number(typed);
            const valid = !!typed.trim() && Number.isFinite(depth) && Math.abs(depth) <= 1;
            return [{ key: "depth", label: "Set depth", detail: typed, disabled: valid ? null : "Enter a number from -1 to 1.",
              select: () => { if (valid) editSoundEdge(target.edge, {depth}); } }];
          },
        } }),
      });
      menu = { at, head: `Wire ${target.label}`, add: null, items };
      return;
    }
    const box = target.box;
    const items: LogicMenuItem[] = [];
    if (box.id.startsWith("compound:") && box.node?.detail !== "instrument") items.push({key:"inside",label:"Enter module",select:()=>enterBox(box)});
    if (editable && box.node?.soundAddress && !box.node.far) {
      const groupAt = box.node.soundAddress;
      const group = soundData()?.compounds?.[groupAt];
      if (group && !group.instrument) items.push({key:"save-instrument",label:"Save as instrument…",select:()=>startInstrument(groupAt)});
      const members = picked.includes(box.id) ? view.nodes.filter(n => picked.includes(n.id)) : [box.node];
      items.push({key:"make-module",label:"Create node face from selection", detail:"Make module",select:() => {
        const graph = soundData(), wrapped = graph && wrapSound(graph,members,inside);
        if (wrapped) logicEdit.setSound(soundScene(),wrapped.sound);
      }});
      const bodies = members.filter(member => member.pick?.kind === "node" && member.soundModule);
      const editBody = (member: typeof bodies[number]) => {
        if (member.pick) onpick(member.pick);
        void tick().then(() => document.querySelector<HTMLDetailsElement>("[data-body-face]")?.setAttribute("open", ""));
      };
      if (bodies.length) items.push({ key: "body-face", label: "Create body face from selection", select: () => {
        if (bodies.length === 1) editBody(bodies[0]);
        else menu = { at, head: "Choose the body to map", add: null, items: bodies.map(member => ({
          key: member.id, label: member.label, select: () => editBody(member)
        })) };
      } });
    }
    if (editable && (box.node?.soundModule || box.node?.exposedItems)) {
      const spec = box.node.exposedItems ? {interface:Object.fromEntries(Object.entries(box.node.exposedItems).map(([n,i])=>[n,i.spec]))} : soundModuleSpec(box.node.soundModule!.module)!;
      const outlet = Object.keys(spec.interface).find(k => spec.interface[k].direction === "out" && spec.interface[k].signal === "control");
      if (outlet) items.push({ key:"assign",label: assigning ? "Finish Assign" : "Assign to controls",select:() => { assigning = assigning ? null : [box.id,"sound:"+outlet]; } });
      for (const kind of ["node","inspector"] as const) items.push({key:"face:"+kind,label:kind === "inspector" ? "Create inspector face from selection…" : "Edit node face…",select:() => {
        const entries = soundFaceItems(spec, kind, levelCanvas?.faces?.[box.id]?.[kind]);
        const first = Math.min(0, ...entries.map(entry => entry.face.order)) - 1;
        menu = { at, head:"Choose a face item", add:null, items:entries.map(entry => ({
          key: entry.name, label: entry.name, select: () => {
            const { name, face: f } = entry;
            const firstSlot = { key:"first", label:"Move to first slot", select:() => setFace(box.id,kind,name,{order:first}) };
            if (entry.type === "display") {
              menu = { at, head:name, add:null, items:[
                { key:"visible", label:f.control === "wave" ? "Hide waveform" : "Show waveform",
                  select:() => setFace(box.id,kind,name,{control:f.control === "wave" ? "none" : "wave"}) }, firstSlot,
              ] };
              return;
            }
            const item = entry.spec;
            const choices = item.direction === "out" ? ["none","wave","scope","level","steps"] : item.signal === "control" ? ["none","knob","scrub","pills","toggle","level"] : item.signal === "event" ? ["none","button"] : ["none","level"];
            menu = { at,head:name,add:null,items:[
              ...FACE_CONTROLS.filter(c => choices.includes(c)).map(control => ({key:control,label:control,select:() => setFace(box.id,kind,name,{control})})),
              {key:"port",label:f.port ? "Hide port" : "Show port",select:() => setFace(box.id,kind,name,{port:!f.port})},
              ...(kind === "inspector" ? [{key:"section",label:"Set section…",select:()=>askMenu({at,head:"Inspector section",add:null,items:[],input:{
                placeholder:"Section name",label:"Section",items:typed=>[{key:"save",label:typed || "Main section",select:()=>setFace(box.id,kind,name,{section:typed.trim() || undefined})}]
              }})}] : []),
              firstSlot,
            ] };
          }
        })) };
      } });
    }
    if (box.node?.enter || box.stub) items.push({ key: "enter", label: box.stub ? "Go there" : "Open its level", detail: "Double-click", select: () => enterBox(box) });
    if (box.node?.pick) items.push({ key: "pick", label: "Select", detail: "In the tree and the Inspector", select: () => pickBox(box) });
    // Testing on the stage (#334): read-only levels too – it changes the running stage, not the draft
    for (const item of stageItemsOf(box)) items.push({ key: item.key, label: item.label, detail: item.detail, disabled: item.disabled, select: () => stageAct(item.action, at) });
    if (box.node?.kind === "rule") {
      items.push({ key: "add", label: "Add an action or a condition…", disabled: editable ? null : readOnlyHint, select: () => { picked = [box.id]; void tick().then(() => openAdd(at)); } });
      items.push({ key: "delete", label: "Delete the rule", detail: "Delete", disabled: editable ? null : readOnlyHint, select: () => removeBoxes([box], []) });
    } else if (box.node?.kind === "node" && box.node.pick?.kind === "node") {
      items.push({ key: "add", label: "Add a rule on this node…", disabled: editable ? null : readOnlyHint, select: () => { picked = [box.id]; void tick().then(() => openAdd(at)); } });
    }
    const graphCard = !box.stub && graphSoundCard(soundData(), box.node);
    if (graphCard) items.push({ key: "delete-sound", label: "Delete sound module", detail: "Delete",
      disabled: graphCard.owner === undefined ? (editable ? null : readOnlyHint) : `This card belongs to the ${graphCard.owner} sound module.`,
      select: () => removeBoxes([box], []) });
    if (box.pill) return groupMenu(box.pill.id, at);
    if (box.node) {
      items.push({ key: "fold", label: box.folded ? "Open the box" : "Fold to its head", disabled: editable ? null : readOnlyHint, select: () => foldBox(box, !box.folded) });
      if (box.pinned) items.push({ key: "unpin", label: "Tidy the level", detail: "the layout places every box again", disabled: editable ? null : readOnlyHint, select: () => canvasOp({ edit: "tidy" }) });
      items.push({ key: "group", label: picked.includes(box.id) && picked.length > 1 ? `Group the ${picked.length} selected boxes` : "Group this box", detail: "Ctrl+G", disabled: editable ? null : readOnlyHint,
        select: () => canvasOp({ edit: "group", boxes: picked.includes(box.id) ? picked.filter(id => view.nodes.some(n => n.id === id)) : [box.id] }) });
    }
    if (box.node && !box.stub) {
      items.push({ key: "note", label: "Add note", detail: "beside the box – it moves with it", disabled: editable ? null : readOnlyHint, select: () => addNote({ box: box.id }) });
    }
    if (box.hidden.length || box.ports.some(p => p.kind)) {
      items.push({ key: "ports", label: "Show a port…", detail: box.hidden.length ? `${box.hidden.length} hidden` : "none hidden", disabled: editable ? (box.hidden.length ? null : "Every port shows.") : readOnlyHint, select: () => exposeMenu(box, at) });
      items.push({ key: "hide", label: "Hide unused ports", detail: "Ctrl+H: every box", disabled: editable ? null : readOnlyHint, select: () => run({ op: "canvas", edit: { edit: "hideUnused", box: box.id } }) });
    }
    menu = { at, head: box.stub ? box.stub.label : box.node?.label ?? "", add: null, items };
  };
  let addButton = $state<HTMLButtonElement>();
  const plusMenu = () => {
    const rect = addButton?.getBoundingClientRect();
    openAdd({ x: rect?.left ?? 0, y: (rect?.bottom ?? 0) + 4 });
  };
  // A node type dragged from the Library lands here while the canvas is there
  $effect(() => {
    if (!Canvas) return;
    logicDrag.ondrop = (kind, at) => {
      if (kind.startsWith("sound:")) {
        const type = kind.slice("sound:".length);
        if (!editable) return say(readOnlyHint ?? "Read-only here.", true);
        // A Fundamental (#477): a built-in module of the core – no provider; a click places it as the canvas's menu does
        // (on the selected node where that fits), a drop at the point it was let go
        if (Object.prototype.hasOwnProperty.call(SOUND_MODULES, type) && type !== "master") {
          addSound(type, at && canvasRef?.flowPoint?.(at), !!at);
          return;
        }
        if (soundProvider(type)?.kind !== "factory") {
          return say("The factory module is not registered in this draft.", true);
        }
        addSound(type, at && canvasRef?.flowPoint?.(at), true);
        return;
      }
      if (!kind.startsWith("instrument:")) {
        if (at) openAdd(at, kind);
        return;
      }
      const asset = library.experienceId === experienceId && library.instruments().find(asset => `instrument:${asset.id}` === kind);
      if (asset) void addInstrument(asset, at && canvasRef?.flowPoint?.(at));
    };
    return () => { logicDrag.ondrop = null; };
  });

  // ── The canvas, loaded on first use (xyflow stays out of the editor's first load) ──
  let Canvas = $state<Component<any> | null>(null);
  /** The canvas's own calls: select a group's boxes, a screen point on the flow */
  let canvasRef = $state<any>(null);
  let canvasError = $state<string | null>(null);
  onMount(() => {
    import("./LogicCanvas.svelte").then(m => (Canvas = m.default)).catch(e => (canvasError = String(e?.message ?? e)));
  });

  // ── The issues bar ──
  const issues = $derived(issueRows(view.problems));
  const issueErrors = $derived(issues.filter(i => i.severity === "error").length);
  let issuesShown = $state(issuesOpen.read());
  const toggleIssues = () => {
    issuesShown = !issuesShown;
    issuesOpen.write(issuesShown);
  };
  /** A row goes to its box: marked here, or at the level it is drawn at (a scene's box at the experience level) */
  const goToIssue = (issue: IssueRow) => {
    if (issue.context && !sameContext(issue.context, context)) go(issue.context, { mark: issue.node });
    else flash = issue.node;
  };

  const never = $derived(flow.wires.some(w => w.never));
  /** The signals OSCT draws, and what each stands for here (DESIGN.md "Logic canvas: signals") */
  const LEGEND = DECK_SIGNALS;
  const SIGNAL_WORDS: Record<string, string> = {
    event: "An event, and a rule's verb inlet", control: "A value: a number, a text, a choice, a colour",
    audio: "A sound file", picture: "A picture, a video, a texture or a model", address: "A node a verb acts on (show, hide, play …), an address",
    vote: "A value true / false", scene: "A scene (goto)", far: "From outside this level",
  };
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="logic" onkeydown={keydown} onpointermovecapture={e => (pointer = { x: e.clientX, y: e.clientY })}>
  <div class="bar">
    <button type="button" class="icon-button" disabled={!up && !inside} onclick={goUp} aria-label="Up one level" title="Up one level (Backspace)"
      data-help-name="Up one level" data-help="Goes to the level above: from a target's entity to its scene, from a scene to its group or the experience. Backspace or Alt+↑ too."><Icon name="up" /></button>
    <nav class="crumbs" aria-label="Logic levels">
      {#if assigning}<button type="button" class="crumb" onclick={()=>assigning=null}>Finish Assign</button>{/if}
      {#each view.levels as level, i (encodeContext(level))}
        {#if i > 0}<span class="sep" aria-hidden="true">›</span>{/if}
        {#if i < view.levels.length - 1}
          <button type="button" class="crumb" onclick={() => go(level)}>{levelName(logic, level)}</button>
        {:else}
          <span class="crumb current" aria-current="location">{levelName(logic, level)}</span>
        {/if}
      {/each}
      {#if inside}<span class="sep">›</span><span class="crumb current">{atOutput ? "Output" : inside}</span>{/if}
    </nav>
    <div class="search">
      <Icon name="search" />
      <input class="field" type="search" placeholder="Search the logic" aria-label="Search the experience's logic" bind:value={query}
        onfocus={() => (searchOpen = true)} onblur={() => setTimeout(() => (searchOpen = false), 150)} onkeydown={searchKey}
        data-help-name="Search the logic" data-help="Every box of the experience and of each scene – events, rules, variables, nodes, plugins, scenes. A hit opens its level and marks the box." />
      {#if searchOpen && searching}
        <ul class="hits" role="listbox" aria-label="Logic search">
          {#each hits as hit (`${encodeContext(hit.context)}|${hit.node}`)}
            <li role="option" aria-selected="false"><button type="button" onmousedown={e => e.preventDefault()} onclick={() => choose(hit)}>
              <span class="hit-label">{hit.label}</span><span class="hit-where">{hit.kind} · {hit.where}</span>
            </button></li>
          {:else}
            <li class="muted small none">Nothing found.</li>
          {/each}
        </ul>
      {/if}
    </div>
    <button bind:this={addButton} type="button" class="icon-button" disabled={!editable} onclick={plusMenu} aria-label="Add to the logic" title={editable ? "Add a rule, an action or a condition (or right-click the canvas)" : readOnlyHint ?? ""}
      data-help-name="Add to the logic" data-help="Every type, by family: an event (a new rule listens to it), a condition or an action – for the selected rule, or with no rule selected a new rule on found (a node) or sceneChanged (the scene, the experience) that carries it. Type to filter; emit name, set name, when name or rule on name add a new one. A right click on the canvas, or a node dragged from the Library's Nodes, opens the same list; a wire let go on the empty canvas lists what can be made there and wired to it.">+</button>
    <button type="button" class="pill" disabled={!editable || !picked.some(id => view.nodes.some(n => n.id === id))} onclick={groupPicked}
      title={editable ? "Group the selected boxes (Ctrl+G) – Ctrl+Shift+G ungroups" : readOnlyHint ?? ""}
      data-help-name="Group" data-help="The selected boxes (Shift adds to the selection) get a frame of their own, as in the SCUTOONS deck: its chevron folds it to a pill, its swatch takes the next colour, a click on its name renames it. A click on the frame's head selects the group's boxes (Shift adds them); a right click on it, or on a folded group's pill, opens its menu – select, rename, colour, fold, Ungroup. Ctrl+Shift+G ungroups the groups of the selected boxes; the boxes stay where they are. A box sits in one group at most. Notes: right-click the canvas or a box and Add note, or press N over the canvas.">Group</button>
    <button type="button" class="pill" disabled={!editable || !pinnedHere} onclick={() => canvasOp({ edit: "tidy" })}
      title={editable ? (pinnedHere ? "Lay the level out again: every box you placed goes back into the layout" : "Nothing placed by hand at this level") : readOnlyHint ?? ""}
      data-help-name="Tidy" data-help="A box dragged by its head stays where you let it go (on the 1rem grid). Tidy drops those places at this level: the automatic layout places every box again.">Tidy</button>
    <!-- The view's settings (#334, Tilman 2026-11-21: "clearly a setting for this view, not an action"): Follow and Trace -->
    <button bind:this={viewButton} type="button" class="icon-button" aria-haspopup="true" aria-label="View settings" title="View settings: Follow, Trace"
      onclick={() => viewPop?.togglePopover()} data-help-name="View settings" data-help="The Logic view's own settings: Follow (the view moves to what is selected elsewhere) and Trace (the stage's events light their wires; kept in this browser)."><Icon name="more" /></button>
    <div bind:this={viewPop} class="view-pop" popover="auto" ontoggle={placeViewPop} style:left="{viewAt.x}px" style:top="{viewAt.y}px">
      <label class="setting">
        <Toggle on={follow} label="Follow" onchange={on => (follow = on)} help="On: selecting a scene, a group or a node elsewhere (the stage, the tree, the Scenes panel) moves the Logic view to its level. Off: the view stays where you put it." />
        <span>Follow</span>
      </label>
      <label class="setting">
        <Toggle on={liveOn} label="Trace" onchange={setLive} help="On: what happens on the stage shows on the canvas as it happens – a wire that carries an event lights up in its colour when the event fires, the wires of a variable when it changes (its box shows the new value for a moment), and a rule that ran pulses with the wires out of its actions. Only what happens from now on; off keeps the canvas still. Remembered in this browser." />
        <span>Trace</span>
      </label>
    </div>
  </div>
  <div class="legend-area">
    <div class="legend small" aria-label="Legend: the signals">
      {#each LEGEND as signal (signal)}
        <span class="sig" title={SIGNAL_WORDS[signal]}><SignalPin {signal} />{signal}</span>
      {/each}
      {#if never}
        <span class="wire never" data-help-name="Never fires"
          data-help="An event between two scenes: the engine builds the rules of the open scene only, so an event a rule emits in one scene never reaches another scene's rules. Plugins listen to every scene."><svg viewBox="0 0 24 6" aria-hidden="true"><line x1="0" y1="3" x2="24" y2="3" /></svg>never fires</span>
      {/if}
    </div>
    {#if readOnlyHint}
      <p class="read-only small muted">{readOnlyHint}</p>
    {/if}
    <p class="status small" role="status" aria-live="polite">
      {#if status}<span class:danger={status.refused}>{status.text}</span>{/if}
    </p>
  </div>
  {#if content.loading && !content.scenes.length}
    <p class="muted small">Loading the draft…</p>
  {:else if !view.nodes.length && !view.stubs.length && !flow.notes.length}
    <p class="muted small">No logic at this level: no rules and no plugin. Add a rule with + (or a behaviour to a node in the Inspector).</p>
  {:else if canvasError}
    <p class="danger small">The graph could not load: {canvasError}</p>
  {:else if Canvas}
    <Canvas bind:this={canvasRef} {flow} {live} {readLevel} {outputReading} onheadphones={setHeadphones} level={levelKey} selected={selectedBox} {flash} {editable} onpick={pickBox} onenter={enterBox} canconnect={canConnect}
      onconnect={connectWire}
      onblank={() => { if (context.level === "experience") selection.selectExperience(); else selection.clear(pane); }}
      onselect={(ids: string[], wires: string[]) => { picked = ids; pickedWires = wires; }} onmenu={openMenu}
      takesfrom={takesFrom} onrefused={refused} onwiredrop={wireDrop} onexpose={exposeMenu}
      {rangeFor} {litAssign} {routeArc} assign={assigning ? assignFace : undefined} onsound={editFaceValue} readsound={(box: FlowBox,item: string,samples?: Float32Array<ArrayBuffer>) => {
        const p = box.node?.exposedItems?.[item]?.port;
        return box.node?.soundAddress ? stage?.soundValue(p?.at ?? box.node.soundAddress,p?.item ?? item,!soundScene(),samples) : undefined;
      }}
      {fireable} onfire={fireBox}
      onplace={(positions: Record<string, { x: number; y: number }>) => canvasOp({ edit: "place", positions })} onfold={foldBox}
      ongroupfold={(group: string, folded: boolean) => canvasOp({ edit: "foldGroup", group, folded })} ongroupcolour={(group: string) => canvasOp({ edit: "groupColour", group })}
      ongrouprename={(group: string, label: string) => canvasOp({ edit: "renameGroup", group, label })} onnoteedit={noteText} />
  {:else}
    <p class="muted small">Loading the graph…</p>
  {/if}
  {#if issues.length}
    <section class="issues small" class:open={issuesShown} aria-label="Issues">
      <button type="button" class="issues-line" aria-expanded={issuesShown} onclick={toggleIssues}
        title={issuesShown ? "Hide the issues" : "Show the issues"}
        data-help-name="Issues" data-help="What is wrong with the logic, across the experience: errors (a name that is not there, a type the rule refuses – in the error colour) and warnings (an event nothing listens to, a variable nothing sets – it never does anything). A click opens the list; a row marks its box and goes to its level.">
        <span class="mark {issueErrors ? 'error' : 'warning'}" aria-hidden="true"></span>
        <span class="count">{issueSummary(issues)}</span>
        {#if !issuesShown}
          <span class="first">{issues[0].place ? `${issues[0].place} · ` : ""}{issues[0].text}</span>
        {/if}
        <span class="chevron" aria-hidden="true"><Icon name={issuesShown ? "down" : "up"} /></span>
      </button>
      {#if issuesShown}
        <ul class="issue-list">
          {#each issues as issue, i (i)}
            <li><button type="button" class="issue" class:error={issue.severity === "error"} title={issue.message} disabled={!issue.node} onclick={() => goToIssue(issue)}>
              <span class="mark {issue.severity}" aria-label={issue.severity}></span>
              {#if issue.place}<span class="place">{issue.place}</span>{/if}
              <span class="text">{issue.text}</span>
            </button></li>
          {/each}
        </ul>
      {/if}
    </section>
  {/if}
  {#if editable && threads.threads.length && !pickedThread}
    <div class="sound-depth" role="group" aria-label="Assign threads">
      {#each threads.threads as t (t.id)}
        <button type="button" class="crumb" onclick={()=>{picked=[];pickedWires=["assign:"+t.id];}}>
          {t.members[0].source.at} → {t.members[0].link.to.at} · {t.label}
        </button>
      {/each}
    </div>
  {/if}
  {#if pickedThread && editable}
    {#key pickedThread.id}
      <div class="sound-depth"><AssignRoutePicker {owner} label={pickedThread.label} members={pickedThread.members} {phaseReason} onselect={route=>focusedMember=route} onedit={editMember} initiallyOpen /></div>
    {/key}
  {/if}
  {#if selectedControl?.sound && editable}
    <div class="sound-depth">
      <WireMapping wire={selectedControl.sound} onchange={patch => { if (selectedControl) editSoundEdge(selectedControl.id, patch); }}/>
    </div>
  {/if}

  {#if menu}
    <LogicMenu at={menu.at} head={menu.head} items={menuItems} filter={!!menu.add || !!menu.input} placeholder={menu.input?.placeholder} fieldLabel={menu.input?.label}
      bind:query={menuQuery} onclose={() => (menu = null)} />
  {/if}
  {#if savingInstrument}
    <InstrumentForm title="Save as instrument" outputs={savingInstrument.outputs} controls={savingInstrument.controls}
      onsave={saveInstrument} onclose={() => (savingInstrument = null)} />
  {/if}
</div>

<style>
  .sound-depth { display: flex; align-items: center; gap: .5rem; padding: .25rem .5rem; }
  .logic { display: flex; flex-direction: column; gap: .375rem; min-height: 0; flex: 1; padding: .375rem .5rem .5rem; }
  .bar { display: flex; align-items: center; gap: .375rem; flex-wrap: wrap; }
  .crumbs { display: flex; align-items: center; gap: .125rem; min-width: 0; flex: 1; overflow: hidden; white-space: nowrap; }
  .crumb { border: 0; background: none; padding: 0 .25rem; height: var(--control-height); color: var(--muted); font: inherit; cursor: pointer; overflow: hidden; text-overflow: ellipsis; max-width: 12rem; }
  @media (hover: hover) {
    .crumb:hover { color: var(--text); background: var(--hover-background); }
    .hits button:hover { background: var(--hover-background); }
  }
  .crumb.current { color: var(--text); font-weight: 600; display: inline-flex; align-items: center; cursor: default; }
  .sep { color: var(--muted); }
  .search { position: relative; display: flex; align-items: center; gap: .25rem; color: var(--muted); }
  .search .field { width: 11rem; }
  .hits {
    position: absolute; z-index: 5; top: 100%; right: 0; width: 18rem; max-height: 16rem; overflow-y: auto; margin: .125rem 0 0; padding: .125rem 0;
    list-style: none; background: var(--surface); border: 1px solid var(--line);
  }
  .hits button {
    display: flex; flex-direction: column; align-items: flex-start; width: 100%; border: 0; background: none; padding: .25rem .5rem; font: inherit; color: var(--text); text-align: left; cursor: pointer;
  }
  .hits button:focus-visible { background: var(--hover-background); }
  .hit-label { font-weight: 600; }
  .hit-where { font-size: var(--text-small); color: var(--muted); }
  .none { padding: .25rem .5rem; }
  .legend-area { position: relative; display: flex; flex-direction: column; gap: .375rem; }
  .legend { display: flex; flex-wrap: wrap; align-items: center; gap: .25rem; color: var(--muted); }
  .sig { display: inline-flex; align-items: center; gap: .1875rem; margin-right: .25rem; }
  .wire { display: inline-flex; align-items: center; gap: .1875rem; margin-left: .25rem; }
  .wire svg { width: 1.5rem; height: .375rem; }
  .wire line { stroke: var(--muted); stroke-width: 1.5; }
  .wire.never line { stroke-dasharray: 1 4; stroke-width: 1; }
  .read-only, .status { margin: 0; overflow-wrap: anywhere; }
  .status {
    position: absolute; inset-block-start: calc(100% + .375rem); inset-inline: 0; z-index: 4; pointer-events: none;
  }
  .status span { display: block; inline-size: fit-content; padding: .25rem .5rem; border: 1px solid var(--line); background: var(--surface); }
  /* The issues bar: one quiet line under the graph, a list when open; colour only for an error (RULES #38) */
  .issues { display: flex; flex-direction: column; border-top: 1px solid var(--line); margin: 0 -.5rem -.5rem; }
  .issues-line, .issue {
    display: flex; align-items: center; gap: .375rem; width: 100%; min-width: 0; border: 0; background: none; padding: 0 .5rem;
    font: inherit; color: var(--muted); text-align: left; cursor: pointer; white-space: nowrap;
  }
  .issues-line { height: 1.5rem; }
  .issues-line .count { color: var(--text); flex: none; }
  .issues-line .first { overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  .issues-line .chevron { margin-left: auto; display: inline-flex; flex: none; }
  .issues-line .chevron :global(svg) { width: .75rem; height: .75rem; }
  .issue-list { list-style: none; margin: 0; padding: 0 0 .25rem; max-height: 7.5rem; overflow-y: auto; }
  .issue { height: 1.25rem; padding-left: 1rem; }
  .issue:disabled { cursor: default; }
  .issue .place { color: var(--text); flex: none; max-width: 40%; overflow: hidden; text-overflow: ellipsis; }
  .issue .text { overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  @media (hover: hover) {
    .issues-line:hover, .issue:not(:disabled):hover { background: var(--hover-background); }
  }
  .issues-line:focus-visible, .issue:focus-visible { background: var(--hover-background); outline: none; }
  /* an error: a filled dot in the error colour; a warning: a hollow muted ring (the shape tells it apart, not a colour) */
  .mark { flex: none; width: .4375rem; height: .4375rem; border-radius: 50%; box-sizing: border-box; }
  .mark.error { background: var(--danger); }
  .mark.warning { border: 1.5px solid var(--muted); }
  .view-pop { position: fixed; inset: auto; margin: 0; padding: .375rem .5rem; display: none; flex-direction: column; gap: .375rem; min-width: 9rem;
    border: 1px solid var(--line); background: var(--surface); color: var(--text); }
  .view-pop:popover-open { display: flex; }
  .setting { display: flex; align-items: center; gap: .5rem; cursor: pointer; }
</style>
