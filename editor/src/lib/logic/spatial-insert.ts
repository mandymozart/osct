import type { ComponentData, EntityData } from "@shared/types/game-config";
import type { SoundComponentData, SoundData, SoundModuleData } from "@shared/types/sound";
import { addNode } from "#lib/tree.js";
import { nodeAt, withNode } from "#lib/values.js";

/**
 * Placing the factory bundle's Spatial insert (#478) – how it is attached to a scene node: the node selected in the Tree
 * (or on the stage) when it is placed, from the Library or the Logic menu.
 *
 * - A node without a sound module (a model, a group – any node): Spatial becomes the node's sound component and follows
 *   its pose. Any audio source is then wired into its `in` in Logic (a Logic sampler, an oscillator, a bus …).
 * - A node that already runs a sound module (a sampler placed on a model): a child group "Spatial" carries it, and the
 *   module's audio `out` is wired through it (out → Spatial in, Spatial out → where out went) – the shape #458's Spatial
 *   Source had, and what `Migration7.php` rewrites one into.
 *
 * Nothing selected (or the target itself): refused – Spatial needs a node whose place it is.
 */
export interface SpatialPlacement {
  tree: EntityData;
  /** The path of the node that carries the Spatial module */
  path: number[];
  /** The scene graph with the re-wired links (unchanged when nothing was wired through) */
  sound: SoundData;
  /** The Spatial module's address (`target/path`) */
  address: string;
}

export const nodeAddress = (target: string, path: readonly number[]): string => path.length ? `${target}/${path.join(".")}` : target;

export function placeSpatial(root: EntityData, target: string, path: number[], module: SoundModuleData, sound: SoundData): SpatialPlacement | string {
  const node = nodeAt(root, path);
  if (!node) return "Select the scene node Spatial follows – in the Tree or on the stage.";
  const component = { type: "sound", ...module } as SoundComponentData & ComponentData;
  const runs = node.components?.find(part => part.type === "sound") as SoundComponentData | undefined;
  if (!runs) {
    const tree = withNode(root, path, { ...node, components: [...node.components ?? [], component] });
    return { tree, path, sound, address: nodeAddress(target, path) };
  }
  const placed = addNode(root, path, { type: "group", name: "Spatial", assets: [], components: [component] }, "inside");
  const from = nodeAddress(target, path);
  const address = nodeAddress(target, placed.path);
  const outs = sound.links.filter(link => "item" in link.from && link.from.at === from && link.from.item === "out");
  if (!outs.length) return { tree: placed.tree, path: placed.path, sound, address };
  const links = sound.links.map(link => outs.includes(link) ? { ...link, from: { at: address, item: "out" } } : link);
  links.push({ from: { at: from, item: "out" }, to: { at: address, item: "in" } });
  return { tree: placed.tree, path: placed.path, sound: { ...sound, links }, address };
}
