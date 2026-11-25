import type * as THREE from "three";
import type { Material, Object3D } from "three";
import { type AppearanceSpec, type Moment, registerAppearanceSpec, unregisterAppearanceSpec } from "../types/index";

/**
 * The looks of a plugin's own: how an entity appears and disappears, in code. The content names a look by its type
 * for a moment (`experience.appearance: { reveal, found, lost }`, `shared/types/appearance.ts`) – a built-in one, which the
 * engine's own animation plays from its values (`./celebration`), or one registered here through the plugin API's
 * `registerAppearance` with the plugin as the owner; it then plays in the built-in one's place.
 *
 *   api.registerAppearance("softFade", SPEC, ({ params, materials }) => {
 *     const surface = materials();
 *     return {
 *       duration: params.duration,
 *       update: visible => surface.forEach(material => { material.transparent = true; material.opacity = visible; }),
 *     };
 *   });
 */

/**
 * The three.js layer of a look's own objects (`AppearanceContext.overlay`, plugin API 4.2): the AR camera draws it, but
 * a render of its own – a contact shadow, the editor's picking – leaves it out, as their cameras see layer 0 only.
 */
export const OVERLAY_LAYER = 2;

/** The target a look plays on (plugin API 4.2) */
export interface AppearanceTarget {
  /** The target's id – the anchor's name */
  id: string;
  /** Its entry's id */
  entry: string;
  /** The scene it lies on */
  scene: string;
  /** The printed image, as a URL to load (a content path resolved against the content's base) */
  imageSrc: string;
  /** Its printed size in mm, when it has a place on a surface */
  width?: number;
  height?: number;
  /** Height by width of the print – what 1 unit across the anchor is high; null when nothing says (no place) */
  aspect: number | null;
}

/** What a look's factory gets, once per animation */
export interface AppearanceContext<P = Record<string, unknown>> {
  /**
   * The entity on its anchor – its whole node tree. Its position, rotation and scale are its placement; whatever the
   * look sets on them is put back when the animation ends
   */
  object: Object3D;
  /** The target's anchor: the page – x to the right, y to the top of the page, z out of it, 1 unit = the target's width */
  anchor: Object3D;
  /** The look's parameters with the spec's defaults filled in */
  params: P;
  /** What happens: the first find (`reveal`), a later one (`found`), the page is lost (`lost`) */
  moment: Moment;
  /** The app's three.js (one instance – a plugin never imports three itself) */
  three: typeof THREE;
  /**
   * Copies of the entity's materials for this animation, on its meshes until it ends (a model's own materials are
   * shared with every entity of the same file – never change those): set opacity, colour or a shader of your own on these
   */
  materials(): Material[];
  /** The target it plays on: its printed image and its proportions (plugin API 4.2) */
  target: AppearanceTarget;
  /**
   * Who named the look (plugin API 4.2): `experience` – the experience's `appearance`, every target's moment; `entity` –
   * the node's own `reveal` / `found` / `lost` component, a local override for this entity or node
   */
  source: "experience" | "entity";
  /** The node it animates, as a path of child indices from the entity's root (`""` = the root itself) */
  node: string;
  /**
   * How much of the entity the code on it should see (`userData.shown`, 0…1 – a contact shadow, the lights) from now
   * on, in place of `visible`: a look that keeps the entity hidden for a while, or grows it, says so here. `null` hands
   * it back to `visible`. Plugin API 4.2 – a look that writes `userData.shown` itself still works, but this is the way.
   */
  shown(value: number | null): void;
  /**
   * An object of the look's own on the page – a copy of the print, a glow: added to the anchor for this animation, on
   * the overlay layer (`OVERLAY_LAYER`), so the AR picture shows it but a contact shadow or the editor's picking does
   * not. Taken off the anchor when the animation ends; its geometry and materials are the look's to dispose. Returns
   * the object. Plugin API 4.2.
   */
  overlay<T extends Object3D>(object: T): T;
}

/** One running animation of a look */
export interface AppearanceRun {
  /** ms */
  duration: number;
  /**
   * Show the entity `visible` of the way there: 0 = nothing of it, 1 = as it is. `reveal` and `found` run from 0 to 1,
   * `lost` from 1 to 0 – a look that only says how the entity looks at `visible` covers all three
   */
  update(visible: number): void;
  /** Free what the look created; the engine puts the placement and the materials back itself */
  dispose?(): void;
}

export type AppearanceFactory<P = Record<string, unknown>> = (context: AppearanceContext<P>) => AppearanceRun;

export interface AppearanceRegistration {
  owner: string;
  spec: AppearanceSpec;
  factory: AppearanceFactory;
}

const registry = new Map<string, AppearanceRegistration>();

/**
 * Register a look: its spec (parameters with kind, default and range, the same shape as a component's) and the factory
 * that plays it. A type registered by another owner is refused; the same owner replaces its own.
 */
export const registerAppearance = (type: string, spec: AppearanceSpec, factory: AppearanceFactory, owner: string): void => {
  const existing = registry.get(type);
  if (existing && existing.owner !== owner) throw new Error(`The look "${type}" is registered by ${existing.owner}`);
  registry.set(type, { owner, spec, factory });
  // The checks of an experience's and an entity's looks read the spec from the contract's registry
  registerAppearanceSpec(type, spec);
};

/** Every look an owner registered leaves the registry (a plugin is uninstalled) */
export const unregisterAppearancesOf = (owner: string): void => {
  registry.forEach((registration, type) => {
    if (registration.owner !== owner) return;
    registry.delete(type);
    unregisterAppearanceSpec(type);
  });
};

export const appearanceRegistration = (type: string): AppearanceRegistration | undefined => registry.get(type);

export const registeredAppearanceTypes = (): string[] => [...registry.keys()];
