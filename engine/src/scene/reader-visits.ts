import { logicRules } from "@shared/types/logic";
import { getExperience, getScene, getTargets, getVariableTypes } from "../content/game-config";
import { applyLogic, namedPaths, type LogicInstance, type NodeLookup } from "./behaviour";
import { sceneChanged, setVariableTypes, stageEnded } from "./plugin-runtime";

export interface SceneVisit {
  readonly sceneId: string;
  readonly generation: number;
}

type FindNode = (target: string, name: string) => NodeLookup;

/** Owns the reader's rule listeners across camera attachment and scene navigation. */
export class ReaderVisits {
  current: SceneVisit | null = null;
  private generation = 0;
  private experience: LogicInstance | null = null;
  private scene: LogicInstance | null = null;
  private retireVisual?: () => void;
  private pendingVisual: Array<() => void> = [];
  private visual: FindNode | null = null;

  private node: FindNode = (id, name) => {
    if (this.visual) return this.visual(id, name);
    const target = this.current && getTargets(this.current.sceneId).find(item => item.id === id);
    if (!target) return { missing: `target "${id}" is not in the open scene` };
    if (!target.entity) return { missing: `target "${id}" has no entity` };
    if (name && !namedPaths(target.entity).has(name)) return { missing: `no node named "${name}" on target "${id}"` };
    return { whenAttached: apply => this.pendingVisual.push(apply) };
  };

  enter(sceneId: string): SceneVisit {
    if (this.current?.sceneId === sceneId) return this.current;
    this.scene?.dispose();
    this.retireVisual?.();
    this.retireVisual = undefined;
    this.visual = null;
    this.pendingVisual = [];
    const visit = this.current = { sceneId, generation: ++this.generation };
    setVariableTypes(getVariableTypes());
    this.scene = applyLogic(logicRules(getScene(sceneId)?.logic), { home: "scene", sceneId, node: this.node });
    this.experience ??= applyLogic(logicRules(getExperience().logic), { home: "experience", node: this.node });
    sceneChanged(sceneId);
    if (this.current === visit) this.experience.opened();
    if (this.current === visit) this.scene.opened();
    return visit;
  }

  attach(visit: SceneVisit, node: FindNode, retire?: () => void): () => void {
    if (this.current === visit) {
      this.visual = node;
      this.retireVisual = retire;
      for (const apply of this.pendingVisual.splice(0)) {
        if (this.current !== visit || this.visual !== node) break;
        apply();
      }
    }
    return () => {
      if (this.current === visit && this.visual === node) {
        this.visual = null;
        this.retireVisual = undefined;
      }
    };
  }

  dispose(): void {
    if (!this.current) return;
    this.retireVisual?.();
    this.retireVisual = undefined;
    this.current = null;
    this.pendingVisual = [];
    this.visual = null;
    this.scene?.dispose();
    this.experience?.dispose();
    this.scene = this.experience = null;
    stageEnded();
  }
}
