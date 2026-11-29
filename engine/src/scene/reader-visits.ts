import { logicRules } from "@shared/types/logic";
import { getExperience, getScene, getTargets, getVariableTypes } from "../content/game-config";
import { applyLogic, namedPaths, type LogicInstance, type NodeLookup } from "./behaviour";
import { sceneChanged, setVariableTypes, stageEnded } from "./plugin-runtime";
import type { SoundPresetRef } from "@shared/types/sound-presets";

export interface SceneVisit {
  readonly sceneId: string;
  readonly generation: number;
}

type FindNode = (target: string, name: string) => NodeLookup;

/** The attached scene's sound owner: recalls a rule's `@preset` in the scene's or the experience's graph. */
export type PresetOwner = (experience: boolean, at: string, pin: SoundPresetRef | null) => void;

/**
 * The attached scene's sound owner for a rule's `sound` action (#438): `experience` is the rule's home, `live` its caller
 * (a scene rule's visit, the experience's session). A play that waits for its decode checks `live` again.
 */
export type SoundOwner = (experience: boolean, op: "play" | "stop", address: string, live: () => boolean) => void;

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
  private presets?: PresetOwner;
  private sound?: SoundOwner;
  /** Experience `@preset` recalls made before any scene's sound owner is bound. */
  private pendingPresets: Array<() => void> = [];

  /** A rule's `@preset` reaches the bound sound owner; a scene's waits for its visit's attachment. */
  private recall = (experience: boolean) => (at: string, pin: SoundPresetRef | null) => {
    const visit = this.current;
    const now = () => {
      if (!this.presets) throw new Error("This rule does not own a sound graph.");
      this.presets(experience, at, pin);
    };
    if (experience ? this.presets : this.visual) return now();
    const later = () => {
      if (!experience && this.current !== visit) return;
      try { now(); } catch (error) { console.error(`[behaviour] @preset ${at}:`, error); }
    };
    (experience ? this.pendingPresets : this.pendingVisual).push(later);
  };
  /** A rule's `sound` action reaches the bound owner now, or not at all: a play is never deferred to a later visit */
  private direct = (experience: boolean) => {
    const call = (op: "play" | "stop") => (address: string) => {
      const visit = this.current;
      if (!this.sound) throw new Error(`${op} ${address}: no sound owner is bound`);
      this.sound(experience, op, address, experience ? () => this.current !== null : () => !!visit && this.current === visit);
    };
    return { play: call("play"), stop: call("stop") };
  };
  private sceneRules = (sceneId: string) =>
    applyLogic(logicRules(getScene(sceneId)?.logic), { home: "scene", sceneId, node: this.node, recallPreset: this.recall(false), sound: this.direct(false) });

  /** Bind the sound owner a rule's `sound` action plays and stops in (#438) */
  bindSound(owner: SoundOwner): () => void {
    this.sound = owner;
    return () => {
      if (this.sound === owner) this.sound = undefined;
    };
  }

  /** Bind the sound owner that `@preset` rules recall into. Bind it before `attach`, so a visit's held recalls reach it. */
  bindPresets(owner: PresetOwner): () => void {
    this.presets = owner;
    for (const recall of this.pendingPresets.splice(0)) recall();
    return () => {
      if (this.presets === owner) this.presets = undefined;
    };
  }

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
        this.scene = this.sceneRules(sceneId);
        return previous;
      }
    }
    this.pendingVisual = [];
    this.visibility.clear();
    const visit = this.current = { sceneId, generation: ++this.generation };
    setVariableTypes(getVariableTypes());
    this.scene = this.sceneRules(sceneId);
    this.experience ??= applyLogic(logicRules(getExperience().logic), { home: "experience", node: this.node, recallPreset: this.recall(true), sound: this.direct(true) });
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
    this.pendingPresets = [];
    this.visibility.clear();
    this.visual = null;
    this.scene?.dispose();
    this.experience?.dispose();
    this.scene = this.experience = null;
    retire?.();
    stageEnded();
  }
}
