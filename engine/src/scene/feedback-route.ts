import type { EntityData } from "../types/index";
import { findCueLeaf } from "@shared/types/find-cue";
import { hapticRoutes, type HapticRoute, type HapticRoutes, type SoundData } from "@shared/types/sound";

/**
 * The sound branch of an admitted reader feedback occurrence (#439, with #428's authored-route part).
 *
 * The reader's FeedbackService stays the only admission point: it checks the cooldown, plays the haptic synchronously and
 * then asks the bound owner – the open stage's sound – once which branch sounds the cue:
 * 1. `found` on a known target whose effective entity marks a placement `replaces: "found"`: that placement's play inlet
 *    in the scene graph ("placed");
 * 2. an authored unqualified `ui.<cue>` wire in the experience graph ("authored");
 * 3. none (`null`): the service plays its default WAV.
 * A chosen branch is final: a failure after the choice is reported once and nothing else plays. A marker that does not
 * resolve in saved content (two markers, no play inlet) is reported and takes branch 2 or 3 before anything is dispatched.
 * Continuations that wait for the audio unlock carry the visit they were admitted in and drop when it changed.
 */
export type FeedbackCue = "tick" | "tap" | "found" | "unlock";
export type FeedbackBranch = "placed" | "authored";

export const FEEDBACK_SOURCES: ReadonlySet<string> = new Set(["ui.tick", "ui.tap", "ui.found", "ui.unlock"]);

export interface FeedbackOwner {
  route(cue: FeedbackCue, key: string): FeedbackBranch | null;
}

let owner: FeedbackOwner | undefined;

/** The open stage's sound binds itself while it runs; the binding it replaced is not restored */
export function bindFeedbackOwner(next: FeedbackOwner): () => void {
  owner = next;
  return () => {
    if (owner === next) owner = undefined;
  };
}

/** The sound branch for an admitted occurrence; null = the default cue */
export function routeFeedback(cue: FeedbackCue, key = ""): FeedbackBranch | null {
  try {
    return owner?.route(cue, key) ?? null;
  } catch (error) {
    // Resolution only: dispatch failures are handled (and reported) by the owner after its choice
    console.warn("[feedback]", error);
    return null;
  }
}

/**
 * The haptic branch of an admitted occurrence (#443): the experience graph's authored haptic for the cue, compiled from the
 * graph's data once per document – no AudioContext, no unlock, sound on or off. FeedbackService asks before its stock
 * vibration: a route replaces it (an invalid pattern, or two haptic wires for one cue, vibrates nothing – never the stock
 * pulse); undefined = no authored haptic, the stock pattern plays. The audio graph never subscribes these wires again.
 */
const compiledHaptics = new WeakMap<SoundData, HapticRoutes>();
const reportedHaptics = new WeakSet<SoundData>();
export function authoredHaptic(cue: FeedbackCue, sound: SoundData | undefined): HapticRoute | undefined {
  if (!sound) return;
  let compiled = compiledHaptics.get(sound);
  if (!compiled) {
    compiled = hapticRoutes(sound);
    compiledHaptics.set(sound, compiled);
  }
  const source = `ui.${cue}`;
  if (compiled.ambiguous.has(source)) {
    if (!reportedHaptics.has(sound)) console.warn(`[feedback] ${[...compiled.ambiguous].join(", ")}: more than one haptic wire – none vibrates`);
    reportedHaptics.add(sound);
    return { at: "", pattern: null };
  }
  const route = compiled.routes.get(source);
  if (route && !route.pattern && !reportedHaptics.has(sound)) {
    reportedHaptics.add(sound);
    console.warn(`[feedback] ${source} → ${route.at}: invalid vibration pattern – it does not vibrate`);
  }
  return route;
}

/** One graph a branch delivers into */
interface Graph { fire(at: string, item: string): void }

export interface FeedbackRouteHost {
  /** The admission's visit token (ReaderVisits.current; the open content without one) */
  visit(): unknown;
  /** The effective entity of a target in the open scene (overrides and shared definitions resolved) */
  entityOf(target: string): EntityData | undefined;
  found(target: string): boolean;
  sceneGraph(): Graph | undefined;
  experienceGraph(): Graph | undefined;
  /** Whether the experience's graph data has an unqualified `ui.<cue>` wire */
  authored(source: string): boolean;
  /** Unlock and build the graphs (the first trusted gesture's path) */
  unlock(): Promise<void>;
  report(message: string): void;
}

export class FeedbackRoutes implements FeedbackOwner {
  /** The experience graph's compiled `ui.*` wires, by reserved source */
  private readonly wires = new Map<string, Set<() => void>>();

  constructor(private readonly host: FeedbackRouteHost) {}

  /** A compiled experience wire whose source is a reserved `ui.*` name: never on the public event bus */
  subscribe(source: string, fire: () => void): () => void {
    const fires = this.wires.get(source) ?? new Set();
    this.wires.set(source, fires);
    const entry = () => fire();
    fires.add(entry);
    return () => {
      fires.delete(entry);
      if (!fires.size && this.wires.get(source) === fires) this.wires.delete(source);
    };
  }

  /** The placed find cue of a known target in the open scene, if its effective entity marks one */
  placedLeaf(target: string) {
    const { leaf, problem } = findCueLeaf(target, this.host.entityOf(target));
    if (problem) this.host.report(`[find cue] ${problem} – the experience's find cue plays instead`);
    return leaf;
  }

  route(cue: FeedbackCue, key: string): FeedbackBranch | null {
    const leaf = cue === "found" && key ? this.placedLeaf(key) : undefined;
    if (leaf) {
      this.deliver(() => this.host.sceneGraph(), graph => graph.fire(leaf.at, leaf.item), `find cue ${leaf.at}.${leaf.item}`, key);
      return "placed";
    }
    const source = `ui.${cue}`;
    if (!this.host.authored(source)) return null;
    this.deliver(() => this.host.experienceGraph(), () => {
      const fires = this.wires.get(source);
      if (!fires?.size) throw new Error(`no compiled ${source} wire`);
      for (const fire of [...fires]) fire();
    }, source);
    return "authored";
  }

  private deliver(graph: () => Graph | undefined, play: (graph: Graph) => void, label: string, target?: string): void {
    const attempt = (built: Graph | undefined) => {
      try {
        if (!built) throw new Error("no sound graph");
        play(built);
      } catch (error) {
        this.host.report(`[feedback] ${label} failed after it was chosen (not replayed): ${String(error)}`);
      }
    };
    const ready = graph();
    if (ready) return attempt(ready);
    const visit = this.host.visit();
    void this.host.unlock().then(() => {
      if (this.host.visit() !== visit || (target !== undefined && !this.host.found(target))) {
        this.host.report(`[feedback] ${label} dropped: its visit ended before the audio was ready`);
        return;
      }
      attempt(graph());
    }, error => this.host.report(`[feedback] ${label} failed after it was chosen (not replayed): ${String(error)}`));
  }
}
