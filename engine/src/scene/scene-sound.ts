import * as THREE from "three";
import { Quaternion, Vector2, Vector3, type Object3D } from "three";
import type { EntityData, PassData, SceneInspection, Target } from "../types/index";
import { contentUrl, getImpulsePins, getExperience, getPlugins, getScene } from "../content/game-config";
import type { AssetStore } from "./assets";
import type { EntityInstance } from "./entities";
import type { SceneContent } from "./ar-scene";
import type { ArView } from "./view";
import { SoundTransport, type ScheduledSubscription, type PreparedSound } from "../audio/transport";
import { DirectSoundTransport, type Operation } from "../audio/direct-transport";
import { deliverSoundOccurrence, validatePredictableEvent, runtimeApi } from "./plugin-runtime";
import { onAppUi } from "./ui";
import { numericPassInputs, numericPluginInputs } from "@shared/types/plugin-inputs";
import { resolveSoundPort, type SoundPort } from "@shared/types/sound";
import type { SoundOptions, SoundParameterBinding } from "../audio/sound";
import { acquireAudio, type AudioLease } from "../audio/context";
import { soundGraphEngine } from "../audio/graph-engine";
import type { SoundInstance } from "../audio/sound";
import type { SpatialAudioHost, SpatialAudioPose, SpatialAudioPoses, SpatialAudioRendererFactory, SpatialAudioRoute } from "../audio/spatial-audio";
import { CLAW_DISTANCE_MODEL, createClawSpatialAudio, type ClawOutputMode, type ClawSpatialAudio } from "../audio/claw-spatial-audio";
import { selectedVideoAsset } from "../audio/playback-binding";
import { soundHoses } from "./sound-hoses";
import { hitSoundPore, soundNodes, type SoundNode } from "./sound-nodes";
import { hapticDestination, soundBusIdentities, soundModuleSpec, type SoundData, type SoundModuleData, type SoundEvent } from "@shared/types/sound";
import { createSoundGesture } from "./sound-gesture";
import { selectSoundPreset } from "@shared/types/resolve-sound-preset";
import type { SoundPresetRef } from "@shared/types/sound-presets";
import { bindFeedbackOwner, FEEDBACK_SOURCES, FeedbackRoutes } from "./feedback-route";
import { listensToFound } from "@shared/types/find-cue";
import { sameData } from "./scene-sound-api";
import { withDefaultCues } from "./feedback-defaults";
export { sameVisualEntity } from "./scene-sound-api";

function sameSource(before: SoundModuleData, after: SoundModuleData): boolean {
  const video = (module: SoundModuleData) => module.videoPlacement && [module.videoPlacement.scene, module.videoPlacement.target, module.videoPlacement.nodeId].join("|");
  return before.module === after.module && before.id === after.id && before.src === after.src && before.values?.sample === after.values?.sample &&
    video(before) === video(after) &&
    Object.entries(soundModuleSpec(after.module)?.fields ?? {}).every(([name, field]) =>
      field.kind !== "audio" || before.values?.[name] === after.values?.[name]);
}

function sameRouting(before: SoundData["compounds"], after: SoundData["compounds"]): boolean {
  if (before === after) return true;
  const groups = Object.entries(before ?? {});
  return groups.length === Object.keys(after ?? {}).length && groups.every(([id, group]) => {
    const other = after && Object.prototype.hasOwnProperty.call(after, id) ? after[id] : undefined;
    return !!other && sameData(group.members, other.members) && sameData(group.interface, other.interface);
  });
}

function tuneModule(graph: SoundInstance | undefined, at: string, before: SoundModuleData, after: SoundModuleData): void {
  if (!graph || before.values === after.values) return;
  const values = Object.fromEntries(Object.entries(after.values ?? {}).filter(([key, value]) => before.values?.[key] !== value));
  const removed = Object.keys(before.values ?? {}).filter(key => !Object.prototype.hasOwnProperty.call(after.values ?? {}, key));
  if (Object.keys(values).length || removed.length) graph.tune(at, values, removed);
}

const emptyGraph: SoundData = { modules: {}, links: [] };

/** Whether a placed module renders spatially at its node (its spec's `spatial`: the factory bundle's Spatial insert, #478) */
const spatialModule = (module: SoundModuleData): boolean => soundModuleSpec(module.module)?.spatial === true;

/**
 * Host opt-in for a placed scene sampler address (the Claw proof). Undefined keeps the authored wires – through a Spatial
 * insert where the content has one (#478). `mode` is the host's output setting – the one for the whole experience (#458).
 */
export type SceneSpatialAudio = ((sceneId: string, address: string) => SpatialAudioRendererFactory | undefined) & {
  mode?: () => ClawOutputMode;
};

/**
 * A spatial source as the stage hears it now (#474: the Mix's spatial map reads it; nothing is drawn by the engine): its
 * placed address, Width, and its pose relative to the listener (the active camera – in the editor the stage's orbit
 * camera): `x` right, `y` up, `z` back (forward is −z, three.js), metres. `relative` is null while the target is not
 * found or the source's object is not built.
 */
export interface SpatialSourcePose {
  readonly address: string;
  /** "content": a Spatial insert placed on a scene node (#478); "host": the host's opt-in renderer (the Claw proof) */
  readonly origin: "content" | "host";
  readonly widthMetres: number;
  /** The target it is placed on, and the path of the node whose place it is (the Spatial insert's node; a host's: the sampler) */
  readonly target: string;
  readonly sourcePath: readonly number[];
  /**
   * `axisRadians`: where the source's own X axis (its Width's L → R) points seen from above, 0 to the listener's right,
   * positive towards the front
   */
  readonly relative: {
    readonly positionMetres: readonly [number, number, number]; readonly distanceMetres: number; readonly bearingRadians: number;
    readonly axisRadians: number;
  } | null;
  /**
   * While `relative` is null: where the draft places it on its target, in target widths (`x` right, `y` towards the top
   * of the page, `z` out of it) and its X axis seen from above the page (0 to the right, positive towards the top); null
   * when the object is not built
   */
  readonly authored: {
    readonly positionTargetWidths: readonly [number, number, number]; readonly axisRadians: number;
    /** How many metres one target width is on the stage (the target's scale): the Width drawn to the same scale */
    readonly metresPerTargetWidth: number;
  } | null;
}

function worldPose(object: Object3D): SpatialAudioPose {
  const position = new Vector3(), orientation = new Quaternion();
  object.updateWorldMatrix(true, false);
  object.matrixWorld.decompose(position, orientation, new Vector3());
  return { positionMetres: position.toArray(), orientation: orientation.normalize().toArray() };
}

export interface SoundHost {
  readonly content: SceneContent | null;
  readonly view: ArView | null;
  readonly found: ReadonlySet<string>;
  readonly clockHeld: boolean;
  readonly running: boolean;
  readonly container: HTMLElement;
  asset: AssetStore["get"];
  entityOf(target: Target): EntityData | undefined;
  passesOf(scene: string): readonly PassData[];
  selectSample?: (src: string, levels: SoundModuleData["levels"]) => string;
  soundEnabled(): boolean;
  /** The reader's scene visit (ReaderVisits.current): feedback continuations admitted in an earlier visit drop (#439) */
  visit?(): unknown;
}

export interface SceneSoundOptions {
  /**
   * The reader's app base URL (#428): the experience graph gets the default feedback cues as in-graph sources
   * (`withDefaultCues`). The editor passes none – its graphs are exactly the author's.
   */
  defaultCues?: string;
}

/**
 * Owns the sound graphs, stage gestures and visual feedback for one AR session – or, in the reader (#428), for the whole
 * experience: `openExperience()` runs the experience graph headless before any camera starts (landing, tutorial, scan
 * screens), and each AR stage attaches its host for its lifetime (`attachHost`) and detaches it again, leaving the
 * experience graph, its `ui.*` subscriptions and the audio lease in place.
 */
export class SceneSound {
  private host: SoundHost;

  constructor(private readonly base: SoundHost, private readonly spatialAudio?: SceneSpatialAudio, private readonly options: SceneSoundOptions = {}) {
    this.host = base;
  }

  private audio: AudioLease | undefined;
  private transport?: SoundTransport;
  private ordinal = 0;
  private readonly receiptListeners = new Map<ScheduledSubscription, (payload: unknown) => void>();
  private sceneSound: SoundInstance | undefined;
  private experienceSound: SoundInstance | undefined;
  private sceneSoundData: SoundData | undefined;
  private experienceSoundData: SoundData | undefined;
  private hoses?: ReturnType<typeof soundHoses>;
  private objectAt(target: string, path: string) {
    const entity = this.host.content?.anchors.find(anchor => anchor.target.id === target)?.entity;
    return entity?.nodes?.[path] ?? (!path ? entity?.object : undefined);
  }
  private soundObject = (node: SoundNode) => {
    return this.objectAt(node.target, node.path);
  };
  private resetHoses(): void {
    this.hoses?.dispose();
    // Hoses need links between pores; a pulse needs only a module on the stage (#385)
    this.hoses = this.host.view && this.sceneSoundData && this.audioNodes.length
      ? soundHoses(this.host.view.scene, this.audioNodes, this.sceneSoundData) : undefined;
  }
  private audioNodes: SoundNode[] = [];
  private audioWarnings = new Set<string>();
  private readonly soundEvents = runtimeApi("sound graph").events;
  private unbindFeedback?: () => void;

  /** The sound branch of the reader's admitted feedback (#439): a target's placed find cue, the experience's `ui.*` wires */
  readonly feedback = new FeedbackRoutes({
    visit: () => this.host.visit?.() ?? this.host.content,
    entityOf: target => this.entityOfTarget(target),
    found: target => this.host.found.has(target),
    sceneGraph: () => this.sceneSound,
    experienceGraph: () => this.experienceSound,
    // A sound branch only: a `ui.<cue>` wire into a haptic is the reader's FeedbackService's own (#443), not a sound
    authored: source => !!this.experienceSoundData?.links.some(link => "event" in link.from && !link.from.at && link.from.event === source
      && !hapticDestination(this.experienceSoundData!, link.to)),
    unlock: () => this.unlockSound(),
    enabled: () => this.host.soundEnabled(),
    report: message => this.reportSound(message),
  });

  /** The experience owns this sound (#428): the feedback binding and the gesture listeners live until `release` */
  private experienceOwned = false;
  private stopExperience?: () => void;
  /** When an attached stage last ticked the graphs (performance.now); the headless loop ticks the experience graph otherwise */
  private stageTicked = -Infinity;

  /**
   * The experience's sound before and between AR stages (#428, reader only): its graph – with the default cues – is built on
   * the first trusted gesture (pointerdown or click, Sounds on) and runs headless: `ui.*` wires, default cues and haptics
   * from other sources work on the landing, tutorial and scan screens. It is bound as the feedback owner once, for the
   * experience's lifetime: a scan remount neither subscribes nor builds anything again.
   */
  openExperience(): void {
    if (this.experienceOwned || typeof document === "undefined") return;
    this.experienceOwned = true;
    this.syncGraph(getExperience().logic?.sound, true);
    const unbind = bindFeedbackOwner(this.feedback);
    const prime = (event: Event) => {
      if (event.isTrusted && this.host.soundEnabled()) void this.unlockSound();
    };
    document.addEventListener("pointerdown", prime, { capture: true, passive: true });
    document.addEventListener("click", prime, { capture: true });
    // The clock's own frame functions, taken once: a callback already queued when the experience is released (or its
    // window torn down) ends at `stopped` instead of reaching for a global that may be gone
    const raf = globalThis.requestAnimationFrame?.bind(globalThis);
    const caf = globalThis.cancelAnimationFrame?.bind(globalThis);
    let frame = 0, last = performance.now(), stopped = false;
    const loop = (now: number) => {
      if (stopped || !raf) return;
      frame = raf(loop);
      const delta = Math.min(.1, Math.max(0, now - last) / 1000);
      last = now;
      // An attached, running stage ticks both graphs itself; without one the experience graph keeps its own clock
      if (now - this.stageTicked < 100 || !this.experienceSound) return;
      try {
        this.experienceSound.mute(this.host.soundEnabled() === false);
        if (!this.host.clockHeld) this.experienceSound.tick(delta);
      } catch (error) { this.reportSound(error); }
    };
    if (raf) frame = raf(loop);
    this.stopExperience = () => {
      stopped = true;
      caf?.(frame);
      document.removeEventListener("pointerdown", prime, { capture: true });
      document.removeEventListener("click", prime, { capture: true });
      unbind();
    };
  }

  /**
   * An AR stage's host for its lifetime (#428): the stage's content, view and found targets replace the headless host. The
   * returned detach closes the stage's scene graph and returns to the headless host – only while this host is the
   * attached one, so a stage torn down after the next one attached changes nothing.
   */
  attachHost(host: SoundHost): () => void {
    this.host = host;
    return () => {
      if (this.host !== host) return;
      this.closeScene();
      this.host = this.base;
      this.stageTicked = -Infinity;
      this.experienceSound?.resume();
    };
  }

  /** Whether this host is the attached one (a stage that was replaced leaves the shared sound alone) */
  attached(host: SoundHost): boolean {
    return this.host === host;
  }

  private entityOfTarget(target: string): EntityData | undefined {
    const anchor = this.host.content?.anchors.find(item => item.target.id === target);
    return anchor && this.host.entityOf(anchor.target);
  }

  private reportSound(error: unknown): void {
    const message = String(error);
    if (this.audioWarnings.has(message)) return;
    this.audioWarnings.add(message);
    console.warn("[sound]", error);
  }

  openSceneSound(sceneId: string): void {
    const anchors = this.host.content?.anchors ?? [];
    this.audioNodes = anchors.flatMap(anchor => {
      const entity = this.host.entityOf(anchor.target);
      return entity ? soundNodes(anchor.target.id, entity) : [];
    });
    this.syncSound(sceneId, getScene(sceneId)?.logic?.sound, getExperience().logic?.sound);
  }

  /** Reconcile the active document. An unopened graph also takes the latest settings for its first unlock. */
  syncSound(sceneId: string, scene: SoundData | undefined, experience: SoundData | undefined): void {
    if (this.host.content?.sceneId !== sceneId) return;
    this.syncGraph(scene ?? (this.audioNodes.length ? emptyGraph : undefined), false);
    this.syncGraph(experience, true);
    this.sceneSound?.syncPresets(this.sceneSoundData!, this.experienceSoundData?.presets);
    this.buildSound();
  }

  private syncGraph(next: SoundData | undefined, experience: boolean): void {
    // The reader's experience graph carries the default cues (#428): the same composed object for the same document
    if (experience && this.options.defaultCues !== undefined) next = withDefaultCues(next, this.options.defaultCues);
    const previous = experience ? this.experienceSoundData : this.sceneSoundData;
    if (previous === next) return;
    const graph = experience ? this.experienceSound : this.sceneSound;
    if (experience) this.experienceSoundData = next;
    else this.sceneSoundData = next;
    if (previous && next && sameData(previous.links, next.links) && sameRouting(previous.compounds, next.compounds) &&
        Object.keys(previous.modules).length === Object.keys(next.modules).length &&
        Object.entries(next.modules).every(([at, mod]) => Object.prototype.hasOwnProperty.call(previous.modules, at) && sameSource(previous.modules[at], mod))) {
      for (const [at, mod] of Object.entries(next.modules)) tuneModule(graph, at, previous.modules[at], mod);
      graph?.syncPresets(next);
      return;
    }
    graph?.dispose();
    if (experience) this.experienceSound = undefined;
    else {
      this.sceneSound = undefined;
      this.resetHoses();
    }
  }

  async unlockSound(): Promise<void> {
    if (!(this.sceneSoundData || this.experienceSoundData)) return;
    try {
      this.audio ??= acquireAudio(soundGraphEngine);
      if (!this.audio) return;
      const lease = this.audio;
      await lease.unlock();
      if (this.audio === lease) this.buildSound();
    } catch (error) { this.reportSound(error); }
  }

  private readonly direct = new DirectSoundTransport();
  private readonly mounted = new Map<"scene" | "experience", { graph: unknown; retire(): void }>();

  /**
   * A rule's `sound` action (#438): play or stop a module of the scene's or the experience's graph by address. Each live
   * graph is mounted as its scope's owner while it is the current one; a play waiting for its decode starts only while the
   * rule's caller (`live`) and that exact graph still hold. No graph (sound not unlocked, none authored): a diagnostic.
   */
  directSound(experience: boolean, op: Operation, address: string, live: () => boolean): void {
    for (const scope of ["scene", "experience"] as const) {
      const current = () => scope === "scene" ? this.sceneSound : this.experienceSound;
      const graph = current();
      const mount = this.mounted.get(scope);
      if (mount?.graph === graph) continue;
      mount?.retire();
      this.mounted.delete(scope);
      if (graph) this.mounted.set(scope, this.direct.mountGraph(scope, graph, () => current() === graph));
    }
    this.direct.caller(experience ? "experience" : "scene", live)(op, address);
  }

  recallPreset(experience: boolean, at: string, preset: SoundPresetRef | null): void {
    const live = experience ? this.experienceSound : this.sceneSound;
    if (live) return live.recallPreset(at, preset);
    const data = experience ? this.experienceSoundData : this.sceneSoundData;
    if (!data) throw new Error(`${at}: no sound graph in this rule's scope.`);
    const docs = [...(experience ? [] : this.experienceSoundData?.presets ?? []), ...data.presets ?? []];
    const { sound, diagnostics } = selectSoundPreset(data, at, preset, docs);
    if (experience) this.experienceSoundData = sound;
    else this.sceneSoundData = sound;
    diagnostics.forEach(message => this.reportSound(message));
  }

  private pluginInputs(sound: SoundData, experience = false) {
    const bindings = new Map<string, SoundParameterBinding>();
    const passes = experience ? getExperience().passes : this.host.content && this.host.passesOf(this.host.content.sceneId);
    const passInputs = numericPassInputs(passes, getPlugins());
    for (const wire of sound.links) {
      const to = resolveSoundPort(wire.to,sound.compounds);
      if (!to?.at.endsWith("@params") || bindings.has(to.at)) continue;
      const pass = passInputs.get(to.at);
      if (pass) {
        bindings.set(to.at, { items: pass.items, update: values => {
          const data = this.host.content && this.host.passesOf(this.host.content.sceneId)[pass.index];
          if (data?.type === pass.type && !(experience && this.host.content && getScene(this.host.content.sceneId)?.passes)) {
            this.host.view?.drivePass(data, values);
          }
        } });
        continue;
      }
      if (experience) continue;
      const [target,path = ""] = to.at.slice(0,-7).split("/");
      const anchor = this.host.content?.anchors.find(a=>a.target.id===target);
      if (!anchor) continue;
      let data = this.host.entityOf(anchor.target);
      for (const index of path ? path.split(".") : []) data = data?.children?.[Number(index)];
      const items = numericPluginInputs(data,getPlugins());
      let last: Record<string,number> = {};
      let recipient: EntityInstance | null = null;
      bindings.set(to.at,{ items,update(values) {
        if (recipient === anchor.entity && Object.keys(values).every(k=>last[k]===values[k])) return;
        recipient = anchor.entity;
        recipient?.parameters?.[path]?.(values);
        last = {...values};
      }});
    }
    return bindings;
  }

  /** The host's opt-in renderer routes of the open scene (the Claw proof): one per sampler address it selects */
  private spatialRoutes(sceneId: string): ReadonlyMap<string, SpatialAudioRoute> {
    const routes = new Map<string, SpatialAudioRoute>();
    for (const node of this.audioNodes) {
      const hosted = this.spatialAudio?.(sceneId, node.address);
      if (hosted) routes.set(node.address, { createRenderer: hosted, readPoses: () => this.hostedPoses(node) });
    }
    return routes;
  }

  /**
   * The spatial host of a Spatial insert placed on a node of the open scene (#478): the engine's Claw renderer with the
   * module's Width and the experience's one output mode, at the node's pose with the camera as the listener. One
   * controller per placed module – a mode switch reaches every renderer it made.
   */
  private spatialHost(context: AudioContext, at: string): SpatialAudioHost | undefined {
    const node = this.audioNodes.find(node => node.address === at);
    if (!node || !spatialModule(node.module)) return;
    const width = node.module.values?.width;
    const controller = createClawSpatialAudio({ widthMetres: typeof width === "number" ? width : undefined, mode: this.outputMode() });
    this.spatialControllers.set(at, controller);
    return {
      createRenderer: tap => controller.createRenderer(context, tap),
      setWidthMetres: widthMetres => controller.setWidthMetres(widthMetres),
      readPoses: () => this.nodePoses(at),
    };
  }

  /** The host route's source is the sampler's own placed object */
  private hostedPoses(node: SoundNode): SpatialAudioPoses | null {
    const listener = this.host.view?.camera;
    const source = this.host.found.has(node.target) && this.soundObject(node);
    if (!source || !listener) return null;
    return { source: worldPose(source), listener: worldPose(listener) };
  }

  /** A Spatial insert's source is the node it is placed on, read from the current tree (an edit moves it live) */
  private nodePoses(address: string): SpatialAudioPoses | null {
    const current = this.audioNodes.find(node => node.address === address);
    const camera = this.host.view?.camera;
    if (!current || !camera || !this.host.found.has(current.target)) return null;
    const object = this.soundObject(current);
    if (!object) return null;
    return { source: worldPose(object), listener: worldPose(camera) };
  }

  private buildSound(): void {
    const audio = this.audio;
    if (!audio?.running || !audio.graphReady) return;
    const impulsePins = getImpulsePins();
    const selectedVideo: NonNullable<SoundOptions["selectedVideo"]> = placement => {
      const content = this.host.content;
      if (!content || content.sceneId !== placement.scene) return;
      const anchor = content.anchors.find(a => a.target.id === placement.target);
      const id = anchor && selectedVideoAsset(this.host.entityOf(anchor.target), placement.nodeId);
      const asset = id && this.host.asset(id);
      return asset && asset.assetType === "video" ? asset.element : undefined;
    };
    const sample = (src: string) => audio.sample(contentUrl(src));
    const transport = this.transport ??= new SoundTransport(audio.context, (occurrence, covered, eligible) => {
      const listeners = new Set<(payload: unknown) => void>();
      for (const [receipt, listener] of this.receiptListeners) {
        if (covered.has(receipt) || !eligible.has(receipt)) listeners.add(listener);
      }
      // A scheduled occurrence is already one batch: the immediate ingress stays out of its delivery
      for (const group of this.ingress.values()) listeners.add(group.dispatch);
      deliverSoundOccurrence(occurrence.event, occurrence.payload, listeners);
    }, { rejected: (occurrence, reason, detail) =>
      this.reportSound(`${occurrence.event}: no recipient plays it – one of its placements ${reason === "declined" ? "declined" : reason}${detail ? ` (${detail})` : ""} (#475)`) });
    const scheduleEvent = (event: string, frame: number, payload: unknown, delivered: () => void) => {
      validatePredictableEvent(event);
      const ordinal = ++this.ordinal;
      transport.enqueue({ event, frame, payload, ordinal }, delivered);
      return Object.assign((frame?: number) => transport.cancel(ordinal, frame),
        { rebase: (frame: number, effective?: number) => transport.rebase(ordinal, frame, effective),
           retire: () => transport.retire(ordinal) });
    };
    const listenIn = (experience: boolean) => (source: SoundEvent, fire: () => void, prepare?: (frame: number, payload?: unknown) => PreparedSound | undefined, sounded?: (frame: number) => void, to?: SoundPort) => {
      // The four reader feedback cues are the experience's global sources: the owner's registry, never the public bus
      if (FEEDBACK_SOURCES.has(source.event)) {
        if (source.at || !experience) {
          this.reportSound(`${source.at ? source.at + " " : ""}${source.event}: a feedback cue is an unqualified source of the experience's sound`);
          return () => {};
        }
        // Its haptic wire was compiled by the reader before the unlock (FeedbackService, #443): the graph never fires it again
        if (to && this.experienceSoundData && hapticDestination(this.experienceSoundData, to)) return () => {};
        return this.feedback.subscribe(source.event, fire);
      }
      const core: Record<string, string> = { tap: "targetTapped", found: "targetFound", lost: "targetLost" };
      const event = source.at ? core[source.event] ?? source.event : source.event;
      // A found wire into a target's own marked find cue would play it twice on that target's find: the cue owns it (#439)
      const duplicate = (target: unknown) => !experience && !!to && typeof target === "string" && listensToFound(source, target) &&
        ((leaf => !!leaf && leaf.at === to.at && leaf.item === to.item)(this.feedback.placedLeaf(target)));
      const matches = (payload: unknown) => (!source.at || (payload !== null && typeof payload === "object" &&
        "targetId" in payload && source.at.split("/")[0] === payload.targetId)) &&
        !(event === "targetFound" && payload !== null && typeof payload === "object" && "targetId" in payload && duplicate(payload.targetId));
      const receipt: ScheduledSubscription = {
        label: to ? `${to.at}.${to.item}` : undefined,
        sounded,
        matches: occurrence => occurrence.event === event && matches(occurrence.payload),
        prepare: prepare && (occurrence => prepare(occurrence.frame, occurrence.payload)),
      };
      // The event's ingress (subscribed before this wire) may have taken this wire into a batch for this emission (#475)
      const group = this.ingressFor(event, transport);
      group.wires.add(receipt);
      const listener = (payload: unknown) => {
        if (!matches(payload)) return;
        const claim = this.claims.get(event);
        if (claim?.delete(receipt)) {
          if (!claim.size) this.claims.delete(event);
          return;
        }
        fire();
      };
      const unsubscribe = this.soundEvents.on(event, listener);
      this.receiptListeners.set(receipt, listener);
      const remove = transport.subscribe(receipt);
      return Object.assign(() => {
        remove(); unsubscribe(); this.receiptListeners.delete(receipt);
        group.wires.delete(receipt);
        if (!group.wires.size && this.ingress.get(event) === group) { group.off(); this.ingress.delete(event); }
      },
        { refresh: prepare && (() => transport.refresh(receipt)),
           renderedFrame: prepare && (() => transport.renderedFrame(receipt)) });
    };
    try {
      const experienceId = getExperience().id;
      if (!this.experienceSound && this.experienceSoundData) {
        this.experienceSound = audio.graph(this.experienceSoundData, {
          sample, selectSample: this.host.selectSample, listen: listenIn(true), impulsePins, selectedVideo, scheduleEvent, busScope: { experienceId }, parameters: this.pluginInputs(this.experienceSoundData, true),
          busIdentities: soundBusIdentities(this.experienceSoundData),
          presetDiagnostic: message => this.reportSound(message),
        });
        this.experienceSound.mute(this.host.soundEnabled() === false);
        if (this.host.clockHeld) this.experienceSound.hold();
      }
      if (!this.sceneSound && this.sceneSoundData) {
        const nodes = new Map(this.audioNodes.map(node => [node.address, node.module]));
        this.spatialControllers.clear();
        const context = audio.context;
        this.sceneSound = audio.graph(this.sceneSoundData, {
          sample, selectSample: this.host.selectSample, listen: listenIn(false), impulsePins, selectedVideo, scheduleEvent, nodes, page: true, parameters: this.pluginInputs(this.sceneSoundData),
          busScope: { experienceId, sceneId: this.host.content?.sceneId }, busIdentities: soundBusIdentities(this.sceneSoundData),
          spatialAudio: this.host.content ? this.spatialRoutes(this.host.content.sceneId) : undefined,
          spatialHost: at => this.spatialHost(context, at),
          presets: this.experienceSoundData?.presets, presetDiagnostic: message => this.reportSound(message),
          video: id => {
            const node = this.audioNodes.find(node => node.address === id);
            for (const asset of node?.data.assets ?? []) {
              const loaded = this.host.asset(asset.id);
              if (loaded?.assetType === "video") return loaded.element;
            }
          },
        });
        this.sceneSound.mute(this.host.soundEnabled() === false);
        if (!this.host.found.size || this.host.clockHeld) this.sceneSound.hold();
      }
    } catch (error) {
      this.reportSound(error);
      this.sceneSoundData = undefined;
      if (!this.experienceSound) this.experienceSoundData = undefined;
    }
  }

  /** Per bus event wired into sound: its wires and the one ingress listener ahead of them (#475) */
  private readonly ingress = new Map<string, { wires: Set<ScheduledSubscription>; dispatch: (payload: unknown) => void; off: () => void }>();
  /** The wires the current emission of an event took into its batch: they do not also fire on their own */
  private readonly claims = new Map<string, Set<ScheduledSubscription>>();

  /**
   * One owner-scoped ingress per event (#475): an emission that reaches two or more wires able to prepare becomes one
   * occurrence – one ordinal, one frame (`ingressFrame`) – for those wires across the scene's and the experience's graph,
   * all of them or none. A single wire keeps its immediate fire (and a sampler's queued play, #438).
   */
  private ingressFor(event: string, transport: SoundTransport) {
    const existing = this.ingress.get(event);
    if (existing) return existing;
    const wires = new Set<ScheduledSubscription>();
    const dispatch = (payload: unknown) => {
      this.claims.delete(event);
      const recipients = new Set([...wires].filter(wire => wire.prepare && wire.matches({ event, payload, frame: 0, ordinal: 0 })));
      if (recipients.size < 2) return;
      try {
        transport.enqueue({ event, payload, frame: transport.ingressFrame, ordinal: ++this.ordinal }, undefined, { recipients, quiet: true });
        this.claims.set(event, new Set(recipients));
      } catch (error) { this.reportSound(error); }
    };
    const group = { wires, dispatch, off: this.soundEvents.on(event, dispatch) };
    this.ingress.set(event, group);
    return group;
  }

  private updateSound(delta: number): void {
    const muted = this.host.soundEnabled() === false;
    for (const sound of [this.experienceSound, this.sceneSound]) {
      if (!sound) continue;
      try {
        sound.mute(muted);
        if (!this.host.clockHeld) sound.tick(delta);
      } catch (error) {
        this.reportSound(error);
        sound.dispose();
      }
    }
  }

  private updateSoundDrives(): void {
    if (!this.sceneSound || this.host.clockHeld) return;
    for (const node of this.audioNodes) {
      if (!this.host.found.has(node.target)) continue;
      const state = this.sceneSound.live.get(node.address);
      if (!state) continue;
      for (const pore of node.pores) {
        if (!pore.clip) continue;
        const timeline = this.host.content?.anchors.find(a => a.target.id === node.target)?.entity?.timelines?.[node.path];
        const spec = soundModuleSpec(node.module.module)?.interface[pore.item];
        if (spec?.signal === "control") {
          const low = spec.min ?? 0, high = spec.max ?? 1;
          timeline?.drive?.(pore.clip, (state.values[pore.item] - low) / (high - low || 1));
        } else {
          const onset = this.sceneSound.onset(node.address, pore.item);
          if (onset !== undefined && this.lastDrive.get(pore) !== onset) {
            this.lastDrive.set(pore, onset);
            timeline?.triggerDrive?.(pore.clip);
          }
        }
      }
    }
  }
  private lastDrive = new WeakMap<object, number>();

  pageSound(found: boolean): void {
    const item = found ? "resume" : "hold";
    if (this.sceneSoundData?.links.some(link => link.to.at === "page" && link.to.item === item)) return;
    if (found && !this.host.clockHeld) this.sceneSound?.resume();
    else if (!this.host.found.size) this.sceneSound?.hold();
  }

  private soundHit(x: number, y: number, mode: "press" | "drag") {
    if (!this.sceneSoundData || !this.host.view) return;
    const rect = this.host.container.getBoundingClientRect();
    if (!rect.width || !rect.height || x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return;
    const point = new Vector2((x - rect.left) / rect.width * 2 - 1, 1 - (y - rect.top) / rect.height * 2);
    return hitSoundPore(this.audioNodes.filter(node => this.host.found.has(node.target)), this.soundObject, this.host.view.camera, point, mode);
  }

  private dial?: { arc: THREE.Mesh<THREE.RingGeometry,THREE.MeshBasicMaterial>; node: SoundNode; item: string; local: Vector3 };
  private clearDial(): void {
    if (!this.dial) return;
    const {arc} = this.dial;
    arc.removeFromParent();
    arc.geometry.dispose();
    arc.material.dispose();
    this.dial = undefined;
  }
  private showDial(hit: NonNullable<ReturnType<SceneSound["soundHit"]>>): void {
    if (!this.host.view || this.dial?.node === hit.node && this.dial.item === hit.item) return;
    this.clearDial();
    const object = this.soundObject(hit.node);
    if (!object) return;
    const local = hit.pore.point ? new Vector3(...hit.pore.point) : object.worldToLocal(hit.point.clone());
    const arc = new THREE.Mesh(new THREE.RingGeometry(.078,.091,48,1,Math.PI*.75,Math.PI*1.5),
      new THREE.MeshBasicMaterial({color:0x46d36a,depthTest:false,side:THREE.DoubleSide}));
    arc.raycast = () => {};
    arc.renderOrder = 10;
    this.host.view.scene.add(arc);
    this.dial = {arc,node:hit.node,item:hit.item,local};
    this.updateDial();
  }
  private updateDial(): void {
    if (!this.dial || !this.host.view) return;
    const {arc,node,item,local} = this.dial;
    const object = this.soundObject(node);
    if (!object || !this.host.found.has(node.target)) { this.clearDial(); return; }
    const spec = soundModuleSpec(node.module.module)?.interface[item];
    if (!spec) return;
    object.localToWorld(arc.position.copy(local));
    object.getWorldScale(arc.scale);
    arc.quaternion.copy(this.host.view.camera.quaternion);
    const value = this.sceneSound?.live.get(node.address)?.values[item] ?? Number(node.module.values?.[item] ?? spec.default ?? 0);
    const fraction = (value-(spec.min ?? 0))/((spec.max ?? 1)-(spec.min ?? 0) || 1);
    arc.geometry.setDrawRange(0,6*Math.max(1,Math.min(48,Math.round(48*fraction))));
  }

  private dragSound?: { id: number; target: string; move(e: PointerEvent): void; end(): void };
  private suppressSoundClick = false;
  private startSoundDrag = (event: PointerEvent) => {
    if (this.dragSound || !this.host.running || event.button !== 0 || onAppUi(event)) return;
    this.suppressSoundClick = false;
    const hit = this.soundHit(event.clientX, event.clientY, "drag");
    if (!hit) return;
    void this.unlockSound();
    this.showDial(hit);
    const { pore, node, at } = hit;
    const items = soundModuleSpec(node.module.module)!.interface;
    const ids = pore.gesture === "tilt" && pore.yItem ? [pore.item, pore.yItem] : [pore.item];
    const axes = ids.map(id => ({
      value: this.sceneSound?.base(at, id) ?? Number(node.module.values?.[id] ?? items[id].default ?? 0),
      min: Math.max(items[id].min ?? 0, pore.range?.[0] ?? -Infinity),
      max: Math.min(items[id].max ?? 1, pore.range?.[1] ?? Infinity),
    }));
    const drag = createSoundGesture(pore.gesture, axes, !!pore.spring, values =>
      this.sceneSound?.tune(at, Object.fromEntries(ids.map((id, i) => [id, values[i]]))));
    const x = event.clientX, y = event.clientY;
    this.dragSound = {
      id: event.pointerId, target: node.target,
      move: e => drag.move(e.clientX - x, e.clientY - y),
      end: drag.end,
    };
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  private moveSoundDrag = (event: PointerEvent) => {
    if (!this.dragSound) {
      if (event.pointerType !== "mouse" || !this.host.running || !this.audioNodes.some(n=>n.pores.some(p=>p.gesture && p.gesture !== "press"))) return;
      const hit = !onAppUi(event) && this.soundHit(event.clientX,event.clientY,"drag");
      if (hit) this.showDial(hit); else this.clearDial();
      return;
    }
    if (this.dragSound.id !== event.pointerId) return;
    this.dragSound.move(event);
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  private finishSoundDrag = (event?: PointerEvent) => {
    if (!this.dragSound || (event && event.pointerId !== this.dragSound.id)) return;
    this.dragSound.end();
    this.dragSound = undefined;
    this.suppressSoundClick = true;
    this.clearDial();
    event?.stopImmediatePropagation();
  };

  fireSoundPore(clientX: number, clientY: number): boolean {
    const hit = this.soundHit(clientX, clientY, "press");
    if (!hit) return false;
    if (this.sceneSound) this.sceneSound.fire(hit.at, hit.item);
    else {
      const visit = this.host.content;
      void this.unlockSound().then(() => {
        if (this.host.content === visit && this.host.found.has(hit.node.target)) this.sceneSound?.fire(hit.at, hit.item);
      });
    }
    return true;
  }
  override(targetId: string, target: Target): void {
    if (!this.host.content) return;
    const before = this.audioNodes.filter(node => node.target === targetId);
    const data = this.host.entityOf(target);
    const after = data ? soundNodes(targetId, data) : [];
    if (!before.length && !after.length) return;
    const sameGraph = before.length === after.length && after.every((node, i) =>
      node.address === before[i].address && sameSource(before[i].module, node.module));
    // Pore identity remembers the last event sent to a clip. A settings-only edit must not replay it.
    const samePores = sameGraph && after.every((node, i) => sameData(node.pores, before[i].pores));
    if (samePores) after.forEach((node, i) => { node.pores = before[i].pores; });
    this.audioNodes = [...this.audioNodes.filter(node => node.target !== targetId), ...after];
    if (sameGraph) {
      after.forEach((node, i) => tuneModule(this.sceneSound, node.address, before[i].module, node.module));
    } else {
      this.sceneSound?.dispose();
      this.sceneSound = undefined;
      if (this.audioNodes.length) this.sceneSoundData ??= emptyGraph;
      else if (this.sceneSoundData === emptyGraph) this.sceneSoundData = undefined;
    }
    if (!samePores) this.resetHoses();
    if (!sameGraph) this.buildSound();
  }

  holdClock(held: boolean): void {
    if (held) {
      this.sceneSound?.hold();
      this.experienceSound?.hold();
    } else {
      if (this.host.found.size) this.sceneSound?.resume();
      this.experienceSound?.resume();
    }
  }

  tick(delta: number): void {
    this.stageTicked = typeof performance !== "undefined" ? performance.now() : 0;
    this.updateSound(delta);
    this.updateSoundDrives();
    this.updateDial();
    this.hoses?.update(this.soundObject, this.sceneSound, this.host.clockHeld ? 0 : delta, this.audio?.time ?? 0);
  }

  // Logic buttons consume their click; wake the audio graph before the event reaches the button.
  private unlockOnClick = () => { void this.unlockSound(); };

  listen(target: EventTarget): void {
    // The experience's own sound stays bound across stages (#428); a stage-owned one binds while its stage runs
    if (!this.experienceOwned) {
      this.unbindFeedback?.();
      this.unbindFeedback = bindFeedbackOwner(this.feedback);
    }
    target.addEventListener("click", this.unlockOnClick, true);
    target.addEventListener("pointerdown", this.startSoundDrag as EventListener, true);
    target.addEventListener("pointermove", this.moveSoundDrag as EventListener, true);
    target.addEventListener("pointerup", this.finishSoundDrag as EventListener, true);
    target.addEventListener("pointercancel", this.finishSoundDrag as EventListener, true);
  }

  unlisten(target: EventTarget): void {
    this.unbindFeedback?.();
    this.unbindFeedback = undefined;
    target.removeEventListener("click", this.unlockOnClick, true);
    target.removeEventListener("pointerdown", this.startSoundDrag as EventListener, true);
    target.removeEventListener("pointermove", this.moveSoundDrag as EventListener, true);
    target.removeEventListener("pointerup", this.finishSoundDrag as EventListener, true);
    target.removeEventListener("pointercancel", this.finishSoundDrag as EventListener, true);
  }

  closeScene(): void {
    this.sceneSound?.dispose();
    this.sceneSound = undefined;
    this.sceneSoundData = undefined;
    this.finishSoundDrag();
    this.clearDial();
    this.resetHoses();
    this.audioNodes = [];
  }

  release(): void {
    this.feedback.invalidate("the sound owner was released");
    this.stopExperience?.();
    this.stopExperience = undefined;
    this.experienceOwned = false;
    this.experienceSound?.dispose();
    this.experienceSound = undefined;
    this.experienceSoundData = undefined;
    this.transport?.dispose();
    this.transport = undefined;
    this.audio?.release();
    this.audio = undefined;
  }


  lostTarget(id: string): void {
    if (this.dragSound?.target === id) this.finishSoundDrag();
  }

  consumeClick(): boolean {
    const suppress = this.suppressSoundClick;
    this.suppressSoundClick = false;
    return suppress;
  }

  readonly fire: SceneInspection["fireSound"] = async (at, item, experience) => {
    const visit = this.host.content;
    const previousLease = this.audio;
    await this.unlockSound();
    if (experience ? previousLease && this.audio !== previousLease : this.host.content !== visit) return;
    (experience ? this.experienceSound : this.sceneSound)?.fire(at, item);
  };

  readonly read: SceneInspection["soundValue"] = (at, item, experience, samples) =>
    (experience ? this.experienceSound : this.sceneSound)?.read(at, item, samples);
  /** A meter on a bus of the open graph (after its fader) or, with no bus, on the output after the limiter (#435) */
  readonly meter: SceneInspection["soundMeter"] = async (at, experience, windowFrames) => {
    if (at === null) return (this.experienceSound ?? this.sceneSound)?.observeOutputPeaks(windowFrames);
    const graph = experience ? this.experienceSound : this.sceneSound;
    const address = graph?.busAddress(at);
    return address === undefined ? undefined : graph!.observeBusPeaks(address, windowFrames);
  };

  /** Whether a bus of the open graph is heard now: the solo and mute rule's result (#435: the Mix dims the others) */
  readonly heard: SceneInspection["soundBusHeard"] = (at, experience) => {
    const graph = experience ? this.experienceSound : this.sceneSound;
    const address = graph?.busAddress(at);
    return address === undefined ? undefined : graph!.busEligible(address);
  };

  /**
   * The placed sources of the open scene rendered spatially (#435: the Mix's 3D marker and locked balance): the host's
   * opt-in ones and every Spatial insert placed on a node (#478) – whatever signal runs through it
   */
  spatialSources(): string[] {
    return this.spatialNodes().map(({ node }) => node.address);
  }

  private spatialNodes(): { node: SoundNode; origin: "content" | "host" }[] {
    const sceneId = this.host.content?.sceneId;
    if (!sceneId) return [];
    return this.audioNodes.flatMap((node): { node: SoundNode; origin: "content" | "host" }[] =>
      this.spatialAudio?.(sceneId, node.address) ? [{ node, origin: "host" }] : spatialModule(node.module) ? [{ node, origin: "content" }] : []);
  }

  /**
   * Each spatial source's pose relative to the listener now (#474's map; read on demand, nothing polls). Pure reads of the
   * stage's objects – drawing it changes nothing audible.
   */
  readonly spatialPoses = (): SpatialSourcePose[] => this.spatialNodes().map(({ node, origin }) => {
    const poses = origin === "host" ? this.hostedPoses(node) : this.nodePoses(node.address);
    const widthMetres = origin === "content" ? this.spatialWidth(node) : 0;
    const sourcePath = node.path ? node.path.split(".").map(Number) : [];
    const base = { address: node.address, origin, widthMetres, target: node.target, sourcePath };
    if (!poses) return { ...base, relative: null, authored: this.authoredPose(node.target, sourcePath) };
    const { source, listener } = poses;
    const toListener = new Quaternion(...listener.orientation).invert();
    const position = new Vector3(...source.positionMetres).sub(new Vector3(...listener.positionMetres)).applyQuaternion(toListener);
    const axis = new Vector3(1, 0, 0).applyQuaternion(new Quaternion(...source.orientation)).applyQuaternion(toListener);
    return { ...base, authored: null, relative: {
      positionMetres: [position.x, position.y, position.z],
      distanceMetres: position.length(),
      // 0 straight ahead, positive to the right (clockwise seen from above)
      bearingRadians: Math.atan2(position.x, -position.z),
      axisRadians: Math.atan2(-axis.z, axis.x),
    } };
  });

  /** A Spatial insert's Width now: the playing graph's value (a wire may move it), else the authored one, else its default */
  private spatialWidth(node: SoundNode): number {
    const live = this.sceneSound?.live.get(node.address)?.values.width;
    const authored = node.module.values?.width;
    const width = live ?? (typeof authored === "number" ? authored : soundModuleSpec(node.module.module)?.interface.width?.default ?? 0);
    return Number.isFinite(width) ? Math.max(0, width) : 0;
  }

  /** The draft's place of a source on its target (the map's fallback without a live pose): read from the built objects */
  private authoredPose(target: string, path: readonly number[]): SpatialSourcePose["authored"] {
    const root = this.objectAt(target, "");
    const object = path.length ? this.objectAt(target, path.join(".")) : root;
    if (!root || !object) return null;
    const pose = worldPose(object);
    root.updateWorldMatrix(true, false);
    const position = root.worldToLocal(new Vector3(...pose.positionMetres));
    const rootOrientation = new Quaternion(), rootScale = new Vector3();
    root.matrixWorld.decompose(new Vector3(), rootOrientation, rootScale);
    const axis = new Vector3(1, 0, 0).applyQuaternion(new Quaternion(...pose.orientation)).applyQuaternion(rootOrientation.invert());
    return { positionTargetWidths: [position.x, position.y, position.z], axisRadians: Math.atan2(axis.y, axis.x),
      metresPerTargetWidth: Math.abs(rootScale.x) || 1 };
  }

  /** The renderer's distance model (#474: the map's rings and loss) – fixed constants, the same for every source */
  readonly spatialDistanceModel = () => CLAW_DISTANCE_MODEL;

  private readonly spatialControllers = new Map<string, ClawSpatialAudio>();
  private ownOutputMode: ClawOutputMode = "speakers";

  /**
   * The output setting every spatial source renders with: one for the experience – one listener, one output device
   * (#458 reconcile; #446 makes it editable on the Output face). A host's own setting (the Claw proof) wins.
   */
  readonly outputMode = (): ClawOutputMode => this.spatialAudio?.mode?.() ?? this.ownOutputMode;

  /** Set the experience's output mode (#446): every content renderer crossfades to it (the renderer's 50 ms switch) */
  setOutputMode(mode: ClawOutputMode): void {
    this.ownOutputMode = mode;
    const current = this.outputMode();
    for (const controller of this.spatialControllers.values()) controller.setMode(current);
  }
}
