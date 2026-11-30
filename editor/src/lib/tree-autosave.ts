import { getEntityRef, getTarget, getTargetsUsingEntity } from "@engine/content/game-config";
import type { EntityData } from "@engine/types";
import { putEntity, putTargetEntity } from "./api";
import { autosave, type Autosave } from "./autosave.svelte";
import { noteBaseline } from "./baselines";
import { treeBehaviourIssues } from "./behaviour-edit";
import { content } from "./content.svelte";
import { library } from "./library.svelte";
import { REMOVED_ENTITY } from "#lib/stage/stage-types.js";
import type { Stage } from "#lib/stage/stage.svelte.js";
import { contentTree } from "./values";

/** A target's tree as a subject of the autosaver and of *Undo edits* */
export const treeKey = (experienceId: string, targetId: string): string => `tree:${experienceId}:${targetId}`;

/** What of the stage the saves need: its live trees, and the two ways the draft's change reaches it */
export type TreeStage = Pick<Stage, "overrides" | "adopt">;

/** A tree as the draft would hold it (`null`: no AR content), for *Undo edits* and its comparison */
export const treeContent = (tree: EntityData | null | undefined): EntityData | null => (tree && tree !== REMOVED_ENTITY ? contentTree(tree) : null);

/**
 * Write a target's live tree to the draft: the shared entity when the target refers to one, else the target's own; a
 * removed root leaves the target without an entity. The draft is read again and the stage takes the tree over as the
 * draft's without building anything – it shows it already. Other targets that share this entity adopt their new tree in place.
 */
const saveTree = async (stage: TreeStage, experienceId: string, targetId: string, tree: EntityData, ref: string | undefined): Promise<void> => {
  if (tree === REMOVED_ENTITY) await putTargetEntity(experienceId, targetId, null);
  else if (ref) await putEntity(experienceId, ref, contentTree(tree));
  else await putTargetEntity(experienceId, targetId, contentTree(tree));
  if (content.experienceId !== experienceId) return;
  await content.load(experienceId);
  const siblings = ref && tree !== REMOVED_ENTITY ? getTargetsUsingEntity(ref).filter(id => id !== targetId) : [];
  await stage.adopt(targetId, tree, siblings);
  // A file the tree uses now, or no longer: the Library counts its uses
  void library.refresh();
};

/**
 * The stage's live trees reach the draft by themselves (#259): every override is an edit the draft does not hold yet –
 * the Inspector's rows, a file picked or uploaded for a node, the tree's moves and removals, a gizmo drag – whichever
 * panel is open. The queue tracks the document written by the PUT: the shared entity ref or the individual target.
 * A newer tree for that document replaces its waiting save; a tree whose behaviour rules are incomplete is held until
 * they are; an override that went (saved, or taken back) has nothing left to save.
 */
export const queueTreeSaves = (stage: TreeStage, experienceId: string, queued: Map<string, EntityData>, saver: Autosave = autosave): void => {
  const active = new Set<string>();
  for (const [targetId, tree] of stage.overrides) {
    const targetKey = treeKey(experienceId, targetId);
    const ref = tree === REMOVED_ENTITY ? undefined : getEntityRef(targetId);
    const key = ref ? `entity:${experienceId}:${ref}` : targetKey;
    active.add(key);
    if (queued.get(key) === tree) continue;
    if (!queued.has(key)) {
      const baseline = treeContent(getTarget(targetId)?.entity);
      for (const id of ref ? getTargetsUsingEntity(ref) : [targetId]) noteBaseline(treeKey(experienceId, id), baseline);
    }
    queued.set(key, tree);
    const [issue] = tree === REMOVED_ENTITY ? [] : treeBehaviourIssues(tree);
    if (issue) saver.hold(key, issue);
    else saver.queue(key, () => saveTree(stage, experienceId, targetId, tree, ref));
  }
  for (const key of queued.keys()) {
    if (active.has(key)) continue;
    queued.delete(key);
    saver.drop(key);
  }
};
