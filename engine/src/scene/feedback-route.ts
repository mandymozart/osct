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

/**
 * How an admitted occurrence may wait (#428, option A): `wait` is true once the page had its trusted gesture – the gesture
 * that started the audio unlock. Then a cue whose graph is not ready yet waits for that readiness, each occurrence on its
 * own (two taps owe two starts, however long the decode takes). Before it, the cue is unavailable now and never queued:
 * no pre-gesture backlog. Omitted: it may wait (the editor's and the tests' callers).
 */
export interface FeedbackAdmission {
  wait: boolean;
}

export interface FeedbackOwner {
  route(cue: FeedbackCue, key: string, admission?: FeedbackAdmission): FeedbackBranch | null;
  /** Drop every occurrence still waiting for readiness: Sounds off, the owner retired or replaced (#428) */
  invalidate?(reason: string): void;
}

let owner: FeedbackOwner | undefined;

/**
 * The reader's sound owner binds itself while it lives – the experience's headless sound in the reader (#428), the open
 * stage's in the editor. The binding it replaced is not restored; its waiting cues are dropped.
 */
export function bindFeedbackOwner(next: FeedbackOwner): () => void {
  if (owner !== next) owner?.invalidate?.("another sound owner was bound");
  owner = next;
  return () => {
    if (owner === next) owner = undefined;
  };
}

/** Drop the bound owner's waiting cues (FeedbackService: the Sounds switch turned off) */
export function invalidateFeedback(reason: string): void {
  owner?.invalidate?.(reason);
}

/** The sound branch for an admitted occurrence; null = the default cue */
export function routeFeedback(cue: FeedbackCue, key = "", admission?: FeedbackAdmission): FeedbackBranch | null {
  try {
    return owner?.route(cue, key, admission) ?? null;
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
  /** The Sounds switch, read again when a waiting cue's readiness arrives */
  enabled?(): boolean;
  report(message: string): void;
}

/** An admitted occurrence waiting for the owner's audio readiness: its own identity, its visit and (placed) its target */
interface Pending {
  readonly label: string;
  readonly visit: unknown;
  readonly target?: string;
  readonly graph: () => Graph | undefined;
  readonly play: (graph: Graph) => void;
}

/** One readiness attempt: its continuation reaches the owner only through this token, cleared when it is invalidated */
interface Readiness { routes: FeedbackRoutes | null }

export class FeedbackRoutes implements FeedbackOwner {
  /** The experience graph's compiled `ui.*` wires, by reserved source */
  private readonly wires = new Map<string, Set<() => void>>();
  /** Admitted occurrences waiting for readiness: one cancelable collection behind one continuation per attempt (#428) */
  private readonly pending = new Set<Pending>();
  private readiness?: Readiness;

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

  route(cue: FeedbackCue, key: string, admission?: FeedbackAdmission): FeedbackBranch | null {
    const leaf = cue === "found" && key ? this.placedLeaf(key) : undefined;
    if (leaf) {
      this.deliver(() => this.host.sceneGraph(), graph => graph.fire(leaf.at, leaf.item), `find cue ${leaf.at}.${leaf.item}`, admission, key);
      return "placed";
    }
    const source = `ui.${cue}`;
    if (!this.host.authored(source)) return null;
    this.deliver(() => this.host.experienceGraph(), () => {
      const fires = this.wires.get(source);
      if (!fires?.size) throw new Error(`no compiled ${source} wire`);
      for (const fire of [...fires]) fire();
    }, source, admission);
    return "authored";
  }

  /**
   * Drop every waiting occurrence and fence the attempt's late completion: a later attempt (after Sounds on again, a fresh
   * gesture, a new owner) never consumes them. The haptic was played at admission and is never repeated.
   */
  invalidate(reason: string, token?: Readiness): void {
    if (token && this.readiness !== token) return;
    if (this.readiness) this.readiness.routes = null;
    this.readiness = undefined;
    const dropped = this.pending.size;
    this.pending.clear();
    if (dropped) this.host.report(`[feedback] ${dropped} waiting cue${dropped === 1 ? "" : "s"} dropped: ${reason}`);
  }

  /** How many admitted occurrences wait for readiness (the proofs read it) */
  get waiting(): number {
    return this.pending.size;
  }

  private attempt(built: Graph | undefined, play: (graph: Graph) => void, label: string): void {
    try {
      if (!built) throw new Error("no sound graph");
      play(built);
    } catch (error) {
      this.host.report(`[feedback] ${label} failed after it was chosen (not replayed): ${String(error)}`);
    }
  }

  private deliver(graph: () => Graph | undefined, play: (graph: Graph) => void, label: string, admission?: FeedbackAdmission, target?: string): void {
    const ready = graph();
    if (ready) return this.attempt(ready, play, label);
    if (admission && !admission.wait) {
      this.host.report(`[feedback] ${label} unavailable: no trusted gesture has unlocked the audio yet (not queued)`);
      return;
    }
    this.pending.add({ label, visit: this.host.visit(), target, graph, play });
    if (this.readiness) return;
    const token: Readiness = this.readiness = { routes: this };
    void this.host.unlock().then(() => token.routes?.flush(token),
      error => token.routes?.invalidate(`the audio unlock failed (${String(error)})`, token));
  }

  /** Readiness arrived: each waiting occurrence starts once – if its visit, its target and the Sounds switch still hold */
  private flush(token: Readiness): void {
    if (this.readiness !== token) return;
    this.readiness = undefined;
    token.routes = null;
    for (const entry of [...this.pending]) {
      this.pending.delete(entry);
      if (this.host.visit() !== entry.visit || (entry.target !== undefined && !this.host.found(entry.target))) {
        this.host.report(`[feedback] ${entry.label} dropped: its visit ended before the audio was ready`);
        continue;
      }
      if (this.host.enabled && !this.host.enabled()) {
        this.host.report(`[feedback] ${entry.label} dropped: Sounds was switched off before the audio was ready`);
        continue;
      }
      this.attempt(entry.graph(), entry.play, entry.label);
    }
  }
}
