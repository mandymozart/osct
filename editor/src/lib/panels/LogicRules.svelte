<script lang="ts">
  import { nodeAddress } from "@engine/types";
  import { content } from "#lib/content.svelte.js";
  import { logicEdit, logicIssues } from "#lib/logic-edit.svelte.js";
  import { experienceEvents, experienceVariables, subtreeNames } from "#lib/behaviour-edit.js";
  import { logicTypes, typeProblemsByRule, type LogicContent } from "#lib/logic/project.js";
  import Section from "#lib/components/Section.svelte";
  import type { Stage } from "#lib/stage/stage.svelte.js";
  import BehaviourRules, { type InstrumentChoice, type NodeChoice } from "./BehaviourRules.svelte";
  import VariablesEditor from "./VariablesEditor.svelte";
  import { presetLibrary } from "#lib/preset-library.svelte.js";
  import { cachePreset } from "#lib/logic/preset-edit.js";
  import { instrumentReference } from "@shared/types/sound";
  import { libraryDocumentKey, soundPresetKey } from "@shared/types/sound-presets";

  /**
   * A scene's or the experience's **rules** in the Inspector (content schema 5.0, #334): the rule list of
   * `BehaviourRules` with the differences of these homes – they listen to the bus (scene events and core events, not a node's
   * own), name a node by address (`target:<id>/<name>` – a scene's rules its own targets', the experience's any scene's)
   * and go to a scene (goto). The experience also shows its **variables** (`VariablesEditor`). Edits go to `logicEdit`,
   * which saves them by themselves (`PUT …/scenes/{sid}` `{ logic }`, `PUT …/logic`) – History lists them, Undo takes
   * them back. A condition or a set value that does not check out is refused in its field (B8); the rules' type problems
   * show under each rule.
   */
  let { home, sceneId = null, stage = null }: { home: "scene" | "experience"; sceneId?: string | null; stage?: Stage | null } = $props();

  /** The draft's logic with the edits not saved yet */
  const logic = $derived<LogicContent>(logicEdit.withLogic({ scenes: content.scenes }));
  const rules = $derived(home === "scene" && sceneId ? logicEdit.sceneRules(sceneId) : logicEdit.experienceRules());
  const docId = $derived(home === "scene" ? sceneId ?? undefined : undefined);
  const graph = $derived(logicEdit.sound(docId));
  const instrumentGroups = $derived(Object.entries(graph?.compounds ?? {}).flatMap(([at, group]) => group.instrument ? [[at, group.instrument] as const] : []));
  const factoryBundles = $derived([...new Set(instrumentGroups.flatMap(([, instrument]) => instrument.ref?.kind === "factory" ? [instrument.ref.bundle] : []))].join(","));
  $effect(() => {
    const experience = content.experienceId;
    if (!experience) return;
    void presetLibrary.load(experience);
    for (const bundle of factoryBundles.split(",").filter(Boolean)) void presetLibrary.load(experience, bundle);
  });
  const instruments = $derived(instrumentGroups.map(([at, instrument], index): InstrumentChoice => {
    const ref = instrumentReference(instrument);
    const docs = presetLibrary.documents(content.experienceId ?? "", ref);
    const pinned = (graph?.presets ?? []).filter(doc => libraryDocumentKey(doc.definition.instrument) === libraryDocumentKey(ref));
    const documents = new Map([...pinned, ...docs].map(doc => [soundPresetKey(doc), doc]));
    return { at, label: `${instrument.name} · placement ${index + 1}`, documents: [...documents.values()] };
  }));
  const types = $derived(logicTypes(logic));
  const trees = $derived(content.scenes.flatMap(s => s.targets.flatMap(t => (t.entity ? [t.entity] : []))));
  const allRules = $derived([...(logic.rules ?? []), ...logic.scenes.flatMap(s => s.rules ?? [])]);
  const variables = $derived([...new Set([...experienceVariables(trees, (stage?.vars ?? []).map(v => v.name), allRules), ...Object.keys(logic.variables ?? {})])].sort());
  const events = $derived(experienceEvents(trees, (stage?.events ?? []).map(e => e.event), allRules));
  const scenes = $derived(content.scenes.map(s => ({ id: s.id, label: s.label || s.id })));
  /** The nodes the rules can name: a scene's targets' (its own), or every scene's for the experience */
  const nodes = $derived.by((): NodeChoice[] => {
    const shown = home === "scene" ? content.scenes.filter(s => s.id === sceneId) : content.scenes;
    return shown.flatMap(scene => scene.targets.flatMap(t => {
      if (!t.entity) return [];
      const prefix = home === "experience" ? `${scene.label || scene.id} · ` : "";
      return [
        { address: nodeAddress(t.id), label: `${prefix}${t.id}` },
        ...subtreeNames(t.entity).filter(name => name !== t.entity!.name).map(name => ({ address: nodeAddress(t.id, name), label: `${prefix}${t.id} / ${name}` })),
      ];
    }));
  });
  const problems = $derived(typeProblemsByRule(rules, types));
  /** What is not complete yet (an event, a node or a scene not picked): listed, and the save waits */
  const issues = $derived(logicIssues(rules, home));
  const change = (next: typeof rules) => {
    let sound = graph;
    if (sound) for (const rule of next) for (const action of rule.do) {
      if (action.action !== "@preset" || !action.preset) continue;
      const key = soundPresetKey(action.preset);
      const document = instruments.find(item => item.at === action.at)?.documents.find(doc => soundPresetKey(doc) === key);
      if (document) sound = cachePreset(sound, document);
    }
    logicEdit.setRules(docId, next, sound === graph ? undefined : sound);
  };
</script>

<Section id="logic.{home}" label="rules" summary={rules.length ? String(rules.length) : "none"} open={rules.length > 0}
  help={home === "scene"
    ? "The scene's own rules: live while the scene is open. They listen to the stage's events (a scene event, or a core event like sceneChanged or targetFound), read variables in a condition and act on the scene's targets' nodes, set variables, emit events and go to another scene. Every edit saves itself."
    : "The experience's own rules: live for the whole session, across scene switches – they listen to the stage's events in every scene, act on a node of the open scene's targets, set variables, emit events and go to a scene. Every edit saves itself."}>
  <BehaviourRules {rules} {home} {nodes} {scenes} {instruments} {variables} {events} {types} uid="logic-{home}"
    problemsOf={i => problems.filter(p => p.rule === i).map(p => p.message)} onchange={change} />
  {#if issues.length}
    <ul class="issues small danger" aria-label="Rule problems">{#each issues as issue (issue)}<li>{issue}</li>{/each}</ul>
  {/if}
</Section>

<style>
  .issues { margin: .25rem 0 0; padding-left: 1rem; overflow-wrap: anywhere; }
</style>

{#if home === "experience"}
  <Section id="logic.variables" label="variables" summary={String(Object.keys(logic.variables ?? {}).length)} open={false}
    help="The rules' variables with their type (number, integer, true / false, text), the scope a set without its own writes and the value a variable has before anything sets it. A variable that is not declared takes the type of its first set – shown as inferred, with a button to declare it. A set or a condition of another type is a problem.">
    <VariablesEditor {types} />
  </Section>
{/if}
