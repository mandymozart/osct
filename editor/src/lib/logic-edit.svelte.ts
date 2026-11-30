import type { SoundData } from "@shared/types/sound";
import type { BehaviourRule, LogicCanvas, VariableDeclaration } from "@engine/types";
import { rulesData, rulesProblems } from "@shared/types/behaviour";
import { logicRules, type LogicHome } from "@shared/types/logic";
import { putExperienceLogic, putExperienceVariables, putScene } from "./api";
import { autosave } from "./autosave.svelte";
import { noteBaseline } from "./baselines";
import { content } from "./content.svelte";
import type { LogicContent } from "#lib/logic/project.js";
import { prunePresetCache } from "#lib/logic/preset-edit.js";

/**
 * A scene's and the experience's **rules** and the experience's **variables** as the editor edits them (content schema 5.0,
 * #334): what the draft has (`content` – `scene.logic`, `experience.logic`, `experience.variables`) with the edits not saved
 * yet on top. The Inspector's rule lists (`BehaviourRules`, home scene / experience), its variables editor and the Logic
 * panel's ops all write here; every edit reaches the draft by itself a moment later (#259, `autosave`): a scene's rules with
 * `PUT …/scenes/{sid}` `{ logic }`, the experience's with `PUT …/logic`, the variables with `PUT …/variables`. Each save is a
 * change in the experience's log (#312, kinds `scene`, `logic`, `variables`), so History lists it and Undo takes it back.
 * A save keeps the canvas the draft holds (L-T7's authoring data) – or the one the Logic view changed (`setCanvas`: the ports
 * exposed on its boxes, schema 5.1). Sound and canvas edits adopt the PUT response. Changes to rules and variables also
 * reload the configuration so the engine can infer variable types again.
 */
/**
 * What keeps a scene's or the experience's rules from being saved – an event not chosen, a node or a scene not picked yet,
 * an empty name (the shared grammar's problems, `rule 2 – do[1].goto: …`): the Inspector lists them, the save waits (held)
 */
export const logicIssues = (rules: readonly BehaviourRule[], home: LogicHome): string[] =>
  rulesProblems(rulesData(rules), "rules", home).map(problem => problem.replace(/^rules\[(\d+)\]\.?/, (_, n: string) => `rule ${Number(n) + 1} – `));

interface LogicDraft {
  rules?: BehaviourRule[];
  canvas?: LogicCanvas;
  sound?: SoundData;
}

class LogicEdit {
  experienceId = $state<string | null>(null);
  /** Each subject writes one whole document. A placement can coalesce with a rule or a sound edit. */
  private drafts = $state.raw<Record<string, LogicDraft>>({});
  /** The declarations edited and not in the draft yet (`null`: none – the field goes); undefined: the draft's */
  variables = $state.raw<Record<string, VariableDeclaration> | null | undefined>(undefined);
  /** The draft holds an edit now: the workspace reads it again */
  onsaved: ((experienceId: string, sceneId?: string) => Promise<void>) | null = null;

  /** Another experience: the edits of the last one are gone (their saves still run) */
  enter(experienceId: string): void {
    if (this.experienceId === experienceId) return;
    this.experienceId = experienceId;
    this.drafts = {};
    this.variables = undefined;
  }

  /** A scene's canvas as edited (the draft's when none is pending) */
  sceneCanvas(sceneId: string): LogicCanvas | undefined {
    return sceneId in this.drafts ? this.drafts[sceneId].canvas : content.scene(sceneId)?.logic?.canvas;
  }

  /** The experience's canvas as edited */
  experienceCanvasNow(): LogicCanvas | undefined {
    return this.drafts[""] ? this.drafts[""].canvas : content.experienceLogic?.canvas;
  }

  /** A scene's rules as edited (the draft's when none is pending) */
  sceneRules(sceneId: string): BehaviourRule[] {
    return this.drafts[sceneId]?.rules ?? logicRules(content.scene(sceneId)?.logic);
  }

  /** The experience's rules as edited */
  experienceRules(): BehaviourRule[] {
    return this.drafts[""]?.rules ?? logicRules(content.experienceLogic);
  }

  /** The declared variables as edited (null: none) */
  declared(): Record<string, VariableDeclaration> | null {
    return this.variables !== undefined ? this.variables : content.experienceVariables;
  }

  sound(sceneId?: string): SoundData | undefined {
    return this.drafts[sceneId ?? ""]?.sound ?? (sceneId ? content.scene(sceneId)?.logic?.sound : content.experienceLogic?.sound);
  }

  private edit(sceneId: string | undefined, patch: Partial<LogicDraft>): void {
    const experienceId = this.experienceId ?? content.experienceId;
    if (!experienceId) return;
    const id = sceneId ?? "";
    const key = sceneId ? `logic:${experienceId}:${sceneId}` : `logic:${experienceId}`;
    const original = sceneId ? content.scene(sceneId)?.logic : content.experienceLogic;
    noteBaseline(key, original ?? null);
    const current = this.drafts[id] ?? { canvas: original?.canvas, sound: original?.sound };
    const draft = { ...current, ...patch };
    const parsedRules = draft.rules ?? logicRules(original);
    if (draft.sound) draft.sound = prunePresetCache(draft.sound, parsedRules);
    this.drafts = { ...this.drafts, [id]: draft };
    const home = sceneId ? "scene" : "experience";
    const [issue] = logicIssues(parsedRules, home);
    if (issue) return autosave.hold(key, `A rule of the ${home} is not complete yet – ${issue}`);
    const rules = draft.rules ? rulesData(draft.rules) : original?.rules ?? [];
    const logic = rules.length || draft.canvas || draft.sound
      ? { rules, ...(draft.canvas && { canvas: draft.canvas }), ...(draft.sound && { sound: draft.sound }) }
      : null;
    autosave.queue(key, async () => {
      const saved = sceneId ? (await putScene(experienceId, sceneId, { logic })).scene.logic
        : (await putExperienceLogic(experienceId, logic)).logic;
      if (content.experienceId !== experienceId || this.experienceId !== experienceId) return;
      const previous = sceneId ? content.scene(sceneId)?.logic : content.experienceLogic;
      // Changed rules may change the inferred variable types. Reload those through the usual configuration path.
      if (draft.rules && JSON.stringify(logicRules(previous)) !== JSON.stringify(logicRules(saved))) {
        await this.onsaved?.(experienceId, sceneId);
      } else {
        content.adoptLogic(sceneId, saved ?? undefined);
      }
      if (this.drafts[id] === draft) {
        const { [id]: _saved, ...rest } = this.drafts;
        this.drafts = rest;
      }
    });
  }

  setSound(sceneId: string | undefined, sound: SoundData, canvas?: { canvas: LogicCanvas | undefined }): void {
    this.edit(sceneId, { ...canvas, sound });
  }

  /** The logic content with the rules and variables as edited: the scenes' and the experience's rules, the declarations */
  withLogic<T extends LogicContent>(logic: T): T {
    return {
      ...logic,
      scenes: logic.scenes.map(scene => ({ ...scene, rules: this.sceneRules(scene.id), canvas: this.sceneCanvas(scene.id), sound: this.sound(scene.id) })),
      rules: this.experienceRules(),
      canvas: this.experienceCanvasNow(),
      sound: this.sound(),
      variables: this.declared() ?? undefined,
    };
  }

  /** A scene's rules changed: saved with `PUT …/scenes/{sid}` `{ logic }` a moment after the last edit */
  setScene(sceneId: string, rules: BehaviourRule[]): void {
    this.edit(sceneId, { rules });
  }

  setExperience(rules: BehaviourRule[]): void {
    this.edit(undefined, { rules });
  }

  setRules(sceneId: string | undefined, rules: BehaviourRule[], sound?: SoundData): void {
    this.edit(sceneId, { rules, ...(sound && { sound }) });
  }

  setCanvas(change: { doc: "scene"; scene: string; canvas: LogicCanvas | undefined } | { doc: "experience"; canvas: LogicCanvas | undefined }): void {
    this.edit(change.doc === "scene" ? change.scene : undefined, { canvas: change.canvas });
  }

  /** The declarations changed (`null`: none left): saved with `PUT …/variables` */
  setVariables(variables: Record<string, VariableDeclaration> | null): void {
    const experienceId = this.experienceId ?? content.experienceId;
    if (!experienceId) return;
    noteBaseline(`variables:${experienceId}`, content.experienceVariables);
    this.variables = variables;
    autosave.queue(`variables:${experienceId}`, async () => {
      await putExperienceVariables(experienceId, variables && Object.keys(variables).length ? variables : null);
      await this.onsaved?.(experienceId);
      if (this.experienceId === experienceId && this.variables === variables) this.variables = undefined;
    });
  }
}

export const logicEdit = new LogicEdit();
