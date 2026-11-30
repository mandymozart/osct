<script lang="ts">
  import { untrack } from "svelte";
  import { page } from "$app/state";
  import { newBusId, type SoundData } from "@shared/types/sound";
  import { content } from "#lib/content.svelte.js";
  import { selection } from "#lib/selection.svelte.js";
  import { logicEdit } from "#lib/logic-edit.svelte.js";
  import { logicContent } from "#lib/logic-content.svelte.js";
  import { plugins as soundPlugins } from "#lib/plugins.svelte.js";
  import { project, type LogicContent } from "#lib/logic/project.js";
  import { compoundView } from "#lib/logic/sound-compound.js";
  import { flowOf } from "#lib/logic/flow.js";
  import { soundRanges } from "#lib/logic/sound-ranges.js";
  import { decodeLogicLocation, encodeContext, levelName, sceneOfContext } from "#lib/logic/navigation.js";
  import { addMixBus, masterCeiling, spatialFeeds, mixStrips, stripColour, mixStripValues, stripOutlet, withBusValue, withMixRoute, type MixOut, type MixStrip } from "#lib/logic/mix.js";
  import { mixLevel } from "#lib/logic/mix-level.svelte.js";
  import type { Context } from "#lib/logic/types.js";
  import type { LogicCanvas } from "@engine/types";
  import type { Stage } from "#lib/stage/stage.svelte.js";
  import { OUTPUT } from "#lib/logic/output.js";
  import { getPreview, subscribePreview } from "#lib/stage/preview.js";
  import MixTray, { type MixLevel } from "./MixTray.svelte";
  import MixMap from "./MixMap.svelte";
  import { isSoundSource, sourceRoute, type MapSource } from "#lib/logic/mix-map.js";
  import type { SpatialSourcePose } from "@engine/scene/scene-sound";

  /**
   * The **Mix** panel (#435 slice 4 – M2 changed, Tilman 2026-11-29: *"i always considered the mixer its own panel"* /
   * *"not a part of logic panel"*): a panel of the workspace like Tree, Logic or Library, with its own place, size, fold
   * and close. It shows the buses of its own open level (`mix-level.svelte.ts`) – the level tabs and a group strip's ›
   * move it; while the Logic panel is open the two follow each other. It keeps no document and no state of its own: the
   * strips are read from the level's sound graph (`logic/mix.ts`, their order the canvas's), every control writes the graph
   * through `logicEdit.setSound` as a knob on a card does, and a strip is its card – selecting one selects the other, and
   * the Inspector shows it (`onpick`), with Logic closed too. The one meter reader lives with this component: it is
   * mounted only while the panel is visible (open, not folded, its tab in front), so closing it stops every meter.
   */
  let { experienceId, sceneId, stage = null, onpick }: {
    experienceId: string;
    sceneId: string;
    stage?: Stage | null;
    /** A strip selected: the workspace shows the Inspector */
    onpick?: () => void;
  } = $props();

  const source = logicContent(() => ({ experienceId, sceneId, stage }));
  const logic = $derived<LogicContent>(source.logic);

  // ── The level: the Mix's own (kept with Logic closed), shared with Logic while it is open ──
  /** Where the Mix starts: where it was for this experience, else the level the URL names (`?logic=`), else the scene */
  untrack(() => {
    if (mixLevel.level(experienceId)) return;
    const asked = decodeLogicLocation(page.url.searchParams.get("logic"));
    const scene = asked && sceneOfContext(asked.context);
    const start = asked && (scene === null || scene === sceneId) ? asked : { context: { level: "scene", scene: sceneId } as Context, inside: undefined };
    mixLevel.set(experienceId, start.context, start.inside, "mix");
  });
  $effect(() => {
    mixLevel.mixShown = true;
    return () => { mixLevel.mixShown = false; };
  });
  const context = $derived<Context>(mixLevel.level(experienceId)?.context ?? { level: "scene", scene: sceneId });
  const inside = $derived(mixLevel.level(experienceId)?.inside);
  /** The Output face (#446): the experience's level with Master entered – the Mix is its strip view, the experience's buses */
  const atOutput = $derived(inside === OUTPUT && context.level === "experience");
  const group = $derived(atOutput ? undefined : inside);
  /** The listener's output, this person's preview setting – read-only on Master, switched on the Output face */
  let outputMode = $state<"speakers" | "headphones">(untrack(() => getPreview().headphones ? "headphones" : "speakers"));
  $effect(() => subscribePreview(state => { outputMode = state.headphones ? "headphones" : "speakers"; }));
  const move = (next: Context, group?: string) => mixLevel.set(experienceId, next, group, "mix");
  // Another scene opened: a scene's level of the scene left goes to the open one (its meters close with it)
  $effect(() => {
    const id = sceneId;
    untrack(() => {
      const scene = sceneOfContext(context);
      if (scene !== null && scene !== id) move({ level: "scene", scene: id });
    });
  });

  function soundScene() { return context.level === "scene" || context.level === "entity" ? context.scene : undefined; }
  function soundData(): SoundData | undefined {
    const scene = soundScene();
    return scene ? logic.scenes.find(item => item.id === scene)?.sound : logic.sound;
  }
  // A group gone (removed, ungrouped): the level's top again
  $effect(() => {
    if (inside && !atOutput && content.experienceId === experienceId && !content.loading && !soundData()?.compounds?.[inside]) untrack(() => move(context));
  });

  const projected = $derived.by(() => { void soundPlugins.version; return project(logic, context); });
  const view = $derived.by(() => {
    const sound = soundData();
    return sound ? compoundView(projected, sound, group) : projected;
  });
  const levelCanvas = $derived.by((): LogicCanvas | undefined => {
    const at = context;
    if (at.level === "experience") return logic.canvas;
    if (at.level === "group") return undefined;
    return logic.scenes.find(s => s.id === at.scene)?.canvas;
  });
  /** The level's cards as Logic places them: their order is the strips' (left to right), their colours the strips' */
  const flow = $derived(flowOf(view, levelCanvas));
  const order = $derived(flow.boxes.filter(box => box.node?.soundAddress && !box.stub)
    .sort((a, b) => a.x - b.x || a.y - b.y).map(box => box.node!.soundAddress!));
  /** The placed sources the preview renders spatially – read again when the stage (re)loads a scene */
  const spatialSources = $derived.by(() => {
    void stage?.status;
    void stage?.sceneId;
    void stage?.soundRevision;
    return stage?.soundSpatialSources?.() ?? [];
  });
  const strips = $derived(mixStrips(soundData(), order, { inside: group, scene: soundScene() ?? null, spatial: spatialSources }));
  /** Each strip's colour: exactly its card's (`stripColour` → the canvas's `boxColour`); Master's its card's, if shown */
  const colours = $derived(Object.fromEntries(strips.map(strip => [strip.bus, stripColour(flow.boxes, strip.select ?? strip.bus)])));
  const masterColour = $derived(stripColour(flow.boxes, "master"));
  const rangeFor = $derived(soundRanges(soundData(), Object.fromEntries(projected.nodes.flatMap(node =>
    node.soundAddress && node.soundModule ? [[node.soundAddress, node.soundModule] as const] : []))));

  /** The tabs: the levels above and the open one, then the groups entered */
  const levels = $derived.by((): MixLevel[] => {
    const tabs: MixLevel[] = view.levels.map(level => ({ key: encodeContext(level), label: levelName(logic, level),
      go: () => move(level) }));
    const chain: string[] = [];
    const groups = soundData()?.compounds ?? {};
    if (atOutput) return [...tabs, { key: "output", label: "Output", go: () => move(context, OUTPUT) }];
    for (let at = inside; at && !chain.includes(at); at = Object.entries(groups).find(([, g]) => g.members.includes(at!))?.[0]) chain.unshift(at);
    // The open level's tab with a group entered goes back to the level's top
    const last = tabs.at(-1);
    if (last && chain.length) last.go = () => move(context);
    return [...tabs, ...chain.map(id => ({ key: "group:" + id, label: id, go: () => move(context, id) }))];
  });

  // ── Editing: the open scene's levels and the experience, while the stage is up (as Logic) ──
  const editable = $derived(!!stage && (context.level === "experience" || ((context.level === "scene" || context.level === "entity") && context.scene === sceneId)));
  const readOnlyHint = $derived(
    context.level === "group" ? "Read-only at this level – open a scene to change its buses."
      : !stage ? "The stage is not up yet – editing starts with it."
        : context.level !== "experience" && context.scene !== sceneId ? "Another scene – open it to change its buses." : null,
  );
  /** Why the last change was refused – shown briefly under the tabs */
  let refused = $state<string | null>(null);
  let refusedTimer = 0;
  const refuse = (text: string) => {
    refused = text;
    clearTimeout(refusedTimer);
    refusedTimer = window.setTimeout(() => (refused = null), 7000);
  };
  $effect(() => () => clearTimeout(refusedTimer));

  const values = $derived(Object.fromEntries(strips.map(strip =>
    [strip.bus, mixStripValues(soundData(), strip, strips, { scene: soundScene() ?? null, inside: group })])));
  const edit = (next: SoundData) => {
    if (!editable) return refuse(readOnlyHint ?? "Open an editable level.");
    logicEdit.setSound(soundScene(), next);
  };
  const setValue = (strip: MixStrip, key: "gain" | "mute" | "solo" | "pan", value: number | boolean | null) => {
    const sound = soundData();
    if (sound) edit(withBusValue(sound, strip.bus, key, value));
  };
  const setOut = (strip: MixStrip, choice: MixOut) => {
    const sound = soundData(), from = stripOutlet(strip);
    if (sound && from) edit(withMixRoute(sound, from, choice.to));
  };
  const add = () => {
    if (!editable) return refuse(readOnlyHint ?? "Open an editable level.");
    const doc = soundScene();
    const result = addMixBus(soundData() ?? { modules: {}, links: [] }, newBusId(), {
      scene: doc ?? null, inside: group, taken: key => view.nodes.some(node => node.soundAddress === key),
    });
    logicEdit.setSound(doc, result.sound);
    selection.selectSound(result.at, doc);
    onpick?.();
  };
  const probe = (bus: string, experience: boolean, driven: boolean) => ({
    heard: stage?.soundBusHeard?.(bus, experience),
    live: driven ? stage?.soundValue(bus, "gain", experience) : undefined,
  });
  const selected = $derived(selection.sound && selection.sound.scene === soundScene() ? selection.sound.at : null);
  const select = (strip: MixStrip) => {
    if (!strip.select) return;
    selection.selectSound(strip.select, soundScene());
    onpick?.();
  };
  // ── The spatial map (#474): the stage's open scene, whatever level the strips show ──
  const sceneLevel = $derived<Context>({ level: "scene", scene: sceneId });
  const sceneProjected = $derived.by(() => { void soundPlugins.version; return project(logic, sceneLevel); });
  const sceneFlow = $derived(flowOf(sceneProjected, logic.scenes.find(s => s.id === sceneId)?.canvas));
  const sceneSound = $derived(logic.scenes.find(item => item.id === sceneId)?.sound);
  const sourceName = (address: string) => sceneProjected.nodes.find(node => node.soundAddress === address)?.label ?? address;
  const describeSource = (address: string): Omit<MapSource, "number" | "address" | "pose"> => ({
    name: sourceName(address), route: sourceRoute(sceneSound, address), colour: stripColour(sceneFlow.boxes, address),
  });
  /** Sources not placed in the room: every module that makes sound and is not rendered spatially */
  const directSources = $derived.by((): Omit<MapSource, "number">[] => {
    const spatial = new Set(spatialSources);
    // a source wired into a Spatial insert (#478) is placed by it
    const placed = sceneSound ? spatialFeeds(sceneSound, spatial) : new Set<string>();
    return sceneProjected.nodes.flatMap(node => node.soundAddress && !spatial.has(node.soundAddress) && !placed.has(node.soundAddress) && isSoundSource(node.soundModule?.module)
      ? [{ address: node.soundAddress, ...describeSource(node.soundAddress) }] : []);
  });
  const samplerPath = (address: string) => {
    const at = address.indexOf("/");
    return at < 0 ? [] : address.slice(at + 1).split(".").map(Number);
  };
  /** A source is selected as its Spatial insert's node or its card (Logic, the strips' sound selection) */
  const chosenSource = (pose: SpatialSourcePose): boolean => {
    if (selection.sound) return selection.sound.scene === sceneId && selection.sound.at === pose.address;
    if (selection.target !== pose.target || selection.onTarget) return false;
    const path = selection.node.join(".");
    return path === pose.sourcePath.join(".") || path === samplerPath(pose.address).join(".");
  };
  const pickSource = (pose: SpatialSourcePose) => {
    selection.selectNode(pose.target, [...pose.sourcePath]);
    onpick?.();
  };

  /** The meters' scope: the open scene's graph or the experience's – another one closes every meter of the last */
  const scope = $derived(soundScene() ?? "experience");
</script>

<MixTray {strips} {colours} {masterColour} {levels} {scope} experience={!soundScene()} {selected} {values} {editable} notice={refused ?? readOnlyHint}
  {probe} range={(bus, gain) => rangeFor(bus, "gain", gain)} onvalue={setValue} onout={setOut} onadd={add}
  ceiling={masterCeiling(logic.sound, soundScene() ? soundData() : undefined)} {outputMode} onoutput={() => move({ level: "experience" }, OUTPUT)}
  open={(at, experience, frames) => stage ? stage.soundMeter(at, experience, frames) : Promise.resolve(undefined)}
  onselect={select} onenter={group => move(context, group)}>
  {#snippet map({ size, wide })}
    {#key sceneId}
      <MixMap {size} {wide} read={() => stage?.soundSpatialPoses?.() ?? []} model={stage?.soundSpatialDistanceModel?.() ?? null}
        describe={describeSource} direct={directSources} {outputMode} chosen={chosenSource} onselect={pickSource} />
    {/key}
  {/snippet}
</MixTray>
