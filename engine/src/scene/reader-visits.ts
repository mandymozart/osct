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
  private retiring?: { visit: SceneVisit; nextScene: string };
  private pendingVisual: Array<() => void> = [];
  private visibility = new Map<string, { target: string; name: string; visible: boolean }>();
  private visual: FindNode | null = null;

  private node: FindNode = (id, name) => {
    if (this.visual) {
      const found = this.visual(id, name);
      if ("missing" in found || !found.object) return found;
      const object = found.object;
      return { ...found, setVisible: visible => {
        object.visible = visible;
        this.visibility.set(JSON.stringify([id, name]), { target: id, name, visible });
      } };
    }
    const target = this.current && getTargets(this.current.sceneId).find(item => item.id === id);
    if (!target) return { missing: `target "${id}" is not in the open scene` };
    if (!target.entity) return { missing: `target "${id}" has no entity` };
    if (name && !namedPaths(target.entity).has(name)) return { missing: `no node named "${name}" on target "${id}"` };
    return { whenAttached: apply => this.pendingVisual.push(apply) };
  };

  enter(sceneId: string): SceneVisit {
    // Keep outgoing losses together. A loss rule can select a different scene synchronously.
    if (this.retiring) {
      this.retiring.nextScene = sceneId;
      return this.retiring.visit;
    }
    if (this.current?.sceneId === sceneId) return this.current;
    const previous = this.current;
    this.scene?.dispose();
    this.scene = null;
    const retire = this.retireVisual;
    this.retireVisual = undefined;
    this.visual = null;
    if (previous && retire) {
      const retiring = this.retiring = { visit: previous, nextScene: sceneId };
      try {
        retire();
      } finally {
        this.retiring = undefined;
      }
      if (this.current !== previous) return previous;
      sceneId = retiring.nextScene;
      if (sceneId === previous.sceneId) {
        this.scene = applyLogic(logicRules(getScene(sceneId)?.logic), { home: "scene", sceneId, node: this.node });
        return previous;
      }
    }
    this.pendingVisual = [];
    this.visibility.clear();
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
      for (const { target, name, visible } of this.visibility.values()) {
        const found = node(target, name);
        if (!("missing" in found) && found.object) found.object.visible = visible;
      }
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
    const retire = this.retireVisual;
    this.retireVisual = undefined;
    this.current = null;
    this.pendingVisual = [];
    this.visibility.clear();
    this.visual = null;
    this.scene?.dispose();
    this.experience?.dispose();
    this.scene = this.experience = null;
    retire?.();
    stageEnded();
  }
}
