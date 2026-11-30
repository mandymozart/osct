import { mediaLevelProblems, type MediaLevelData } from "./media-levels";
import { vibrationPattern } from "./vibration-pattern";
import type { NodeTypeSpec } from "./node-types";
import { isObject } from "../guards/primitives";
import { instrumentPresetProblems, isLibraryDocumentRef, isSoundPresetRef, PRESET_INLET, soundPresetKey } from "./sound-presets";
import type { LibraryDocumentRef, SoundPresetDocument, SoundPresetRef } from "./sound-presets";
import { PLUGIN_ID_PATTERN } from "./plugins";

export type SoundSignal = "control" | "audio" | "event";
export interface InterfaceItem {
  signal: SoundSignal;
  direction?: "in" | "out";
  min?: number;
  max?: number;
  default?: number;
  unit?: string;
  integer?: boolean;
  /** Another inlet supplies the default until this inlet is set or wired. */
  defaultFrom?: string;
  accepts?: "one" | "many";
  /** How a link without a range moves this control (#472). `linear` (the default) adds depth × signal × the range;
   * `octaves` multiplies the value by 2^(depth × signal × log2(max / min) / 2), so a full-depth bipolar signal spans
   * the whole range from its geometric middle. Needs `min` > 0. Links with a range stay in the control's units. */
  modulation?: "linear" | "octaves";
}
export const FACE_CONTROLS = ["none", "knob", "scrub", "button", "pills", "toggle", "wave", "scope", "level", "steps"] as const;
export type FaceControl = typeof FACE_CONTROLS[number];
export interface FaceItem { control: FaceControl; port: boolean; order: number; section?: string }
export type FacePatch = Record<string, Partial<FaceItem>>;
export function defaultFace(item: InterfaceItem, order: number, _kind: "node" | "inspector" = "node"): FaceItem {
  const control = item.direction === "out" ? (item.signal === "control" ? "scope" : "level") :
    item.signal === "control" ? "knob" : item.signal === "event" ? "button" : "none";
  return { control, port: true, order };
}

/** A read-only editor view over the registered audio source. Bindings name the module's control inlets.
 * start is normalized, length/attack/release are seconds, and pitch is in semitones.
 * playhead and reverse name runtime readings: file position (0..1, absent while idle) and direction (0/1). */
export interface SampleWaveformDisplay {
  kind: "sampleWaveform";
  source: "src";
  start?: string;
  length?: string;
  attack?: string;
  release?: string;
  pitch?: string;
  playhead?: string;
  reverse?: string;
}

export interface SoundModuleSpec extends Pick<NodeTypeSpec, "src"> {
  description: string;
  label?: string;
  displays?: Record<string, SampleWaveformDisplay>;
  fields?: Record<string, { kind: "audio" | "toggle" | "choice" | "vibrationPattern"; label: string; options?: string[] } | { kind: "number"; label: string; min: number; max: number; default: number }>;
  interface: Record<string, InterfaceItem>;
  /**
   * Optional (schema 7.0, #478): the module renders its audio inlet `in` spatially at the scene node it is placed on – the
   * host hands its factory `spatial` (the engine's renderer and the node's pose) and a sampler wired straight into `in`
   * gives it its channel-preserving tap. The Mix and the map treat its address as a spatial source. Needs an audio `in`.
   */
  spatial?: true;
  /**
   * The public event inlets a rule or a plugin's `sound.play` / `sound.stop` fire directly (#438): an address names the
   * module, never a port. Without it the module cannot be played or stopped by address.
   * @since 4.6
   */
  transport?: Partial<Record<"play" | "stop", string>>;
}
export interface SoundPore {
  item: string;
  meshes?: string[];
  point?: [number, number, number];
  normal?: [number, number, number];
  radius?: number;
  gesture?: "press" | "turn" | "slide" | "pull" | "tilt";
  yItem?: string;
  spring?: boolean;
  clip?: string;
  range?: [number,number];
}
/** The video a follower listens to: a video node of a target in a scene (#442) */
export interface VideoPlacement {
  scene: string;
  target: string;
  nodeId: string;
}
/** Provider ownership is independent of the registration name and the executable revision. */
export type SoundProviderRef =
  | { kind: "factory"; bundle: "osct"; item: string }
  | { kind: "project"; id: string };

export function isSoundProviderRef(value: unknown): value is SoundProviderRef {
  if (!isObject(value)) return false;
  if (value.kind === "factory") {
    return Object.keys(value).length === 3 && value.bundle === "osct" &&
      typeof value.item === "string" && PLUGIN_ID_PATTERN.test(value.item);
  }
  return value.kind === "project" && Object.keys(value).length === 2 &&
    typeof value.id === "string" && PLUGIN_ID_PATTERN.test(value.id);
}

export interface SoundModuleData {
  /**
   * A `bus` module's stable identity (schema 6.18, #435, reserved with #387): written once when the bus is made, kept when
   * the module's key (its name) changes, never reused. The host addresses the bus by it (`soundBusIdentities`); a bus
   * without one is addressed by its key, as before.
   */
  id?: string;
  levels?: MediaLevelData[];
  videoPlacement?: VideoPlacement;
  src?: string;
  module: string;
  providerRef?: SoundProviderRef;
  values?: Record<string, number | string | boolean>;
}
export interface SoundComponentData extends SoundModuleData {
  type: "sound";
  body?: { pores: SoundPore[] };
  /**
   * Optional (schema 7.0, #439): `"found"` – this placement's play inlet replaces the experience's find cue for the target it
   * is placed on (`shared/types/find-cue.ts`). One per target; the module needs a play inlet (a sampler's `trigger`).
   */
  replaces?: "found";
}
export interface SoundPort { at: string; item: string }
export interface SoundEvent { event: string; at?: string }
export interface SoundLink {
  from: SoundPort | SoundEvent;
  to: SoundPort;
  /** Signed, −1 … 1 (default 1). */
  depth?: number;
  /** Destination units at the low and high ends of the source control. Not on an Assign route. */
  range?: [number, number];
  /** Not on an Assign route. */
  curve?: "linear" | "ease-in" | "ease-out";
  /**
   * An Assign route (schema 7.0, #444/#445): its immutable ID, unique within the graph (`ASSIGN_ROUTE_PATTERN`). Edits,
   * selection and deletion address a route by it. An Assign route goes from a control outlet to a control inlet, has no
   * `range` or `curve`, and one (resolved source outlet, resolved destination inlet) pair has at most one Assign route; an
   * ordinary link between the same ports stays a separate link. Contribution = depth × source sample at the route's
   * phase + offset, in the inlet's units (`modulatedValue`).
   */
  assign?: string;
  /** Assign only: turns added to the source's phase, 0 … 1 (default 0). Non-zero only from a built-in sine, square or saw LFO. */
  phase?: number;
  /** Assign only: normalised signed offset added after depth, −1 … 1 (default 0). */
  offset?: number;
}

/** An Assign route's ID (#444): letters, digits, `_` and `-`, 1 … 64 characters. */
export const ASSIGN_ROUTE_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** Does this source outlet have a phase an Assign route can shift? The built-in LFO's sine, square and saw do; a random
 * (sample-and-hold) LFO, an envelope, a follower and a plugin's outlet only give their current value (#444). */
export function assignPhaseSupported(module: SoundModuleData | undefined, item: string): boolean {
  return !!module && module.module === "lfo" && !module.providerRef && item === "out" && module.values?.wave !== "random";
}
/** A compound owns existing modules (including model components) and exposes their ports by name. */
export interface SoundCompound {
  members: string[];
  interface: Record<string, SoundPort>;
  instrument?: SoundInstrumentBinding;
}

/** The Library identity and display names for a materialized placement. Its address is the compound key. */
export interface SoundInstrumentBinding {
  id: string;
  revision: number;
  sha256?: string;
  name: string;
  output: string;
  controls: Record<string, { label: string; default: number }>;
  values?: Record<string, number>;
  /** Older placements use their project asset ID as the reference. A factory original's `id` is `factory:<bundle>:<item>` (#459). */
  ref?: LibraryDocumentRef;
  preset?: SoundPresetRef;
  /** Slot 0 is own values. Array entries are slots 1 onward; null keeps a retired slot reserved. */
  presetChoices?: Array<SoundPresetRef | null>;
  /** Further event inlets inside the placement that a public event inlet also fires, by public item (#472).
   * The ports name the placement's own modules. The engine fires modulation sources first, then re-evaluates the
   * placement's modulation, then the other targets and last the inlet the public item resolves to. */
  triggerTargets?: Record<string, SoundPort[]>;
}

export const instrumentReference = (binding: SoundInstrumentBinding): LibraryDocumentRef =>
  binding.ref ?? { kind: "project", id: binding.id };

export const presetInlet: InterfaceItem = { signal: "control", direction: "in", integer: true, accepts: "one" };

export function resolveSoundPort(port: SoundPort, compounds?: Record<string, SoundCompound>): SoundPort | undefined {
  const visited = new Set<string>();
  while (compounds && Object.prototype.hasOwnProperty.call(compounds, port.at)) {
    if (visited.has(port.at)) return;
    visited.add(port.at);
    const group = compounds[port.at];
    const next = group.interface[port.item];
    if (!next || !group.members.includes(next.at)) return;
    port = next;
  }
  return port;
}

export interface SoundData {
  compounds?: Record<string, SoundCompound>;
  modules: Record<string, SoundModuleData>;
  links: SoundLink[];
  /** Pinned preset projections required by this graph's local authoring and playback paths. */
  presets?: SoundPresetDocument[];
}

/** The four reader feedback cues; `ui.<cue>` is the experience graph's unqualified source for each (#428, #439) */
export const FEEDBACK_CUES = ["tick", "tap", "found", "unlock"] as const;
/** One authored haptic replacement of a cue: the haptic placement and its parsed pattern (null = invalid, never vibrates) */
export interface HapticRoute { at: string; pattern: number[] | null }
export interface HapticRoutes {
  /** By reserved source (`ui.tap` …): the single authored haptic that replaces the cue's stock vibration */
  routes: Map<string, HapticRoute>;
  /** Sources with two or more haptic wires (after compound aliases): refused on write and publish, silent on a reader */
  ambiguous: Set<string>;
}

/** Whether a link's resolved destination is a haptic placement's trigger (the reader's FeedbackService owns it, not audio) */
export function hapticDestination(sound: Pick<SoundData, "modules" | "compounds">, to: SoundPort): string | undefined {
  const port = resolveSoundPort(to, sound.compounds);
  const module = port && Object.prototype.hasOwnProperty.call(sound.modules, port.at) ? sound.modules[port.at] : undefined;
  return module?.module === "haptic" && port!.item === "trigger" ? port!.at : undefined;
}

/**
 * The graph's authored haptic replacements of the reserved `ui.*` cues (#443), compiled once from its data: each
 * unqualified `ui.<cue>` wire into a haptic placement's trigger. The pattern is parsed here, at load – never at dispatch.
 */
export function hapticRoutes(sound: SoundData | undefined): HapticRoutes {
  const routes = new Map<string, HapticRoute>(), ambiguous = new Set<string>();
  if (!sound || !isObject(sound.modules) || !Array.isArray(sound.links)) return { routes, ambiguous };
  for (const link of sound.links) {
    if (!isObject(link) || !isObject(link.from) || !("event" in link.from) || link.from.at !== undefined) continue;
    const source = link.from.event;
    if (typeof source !== "string" || !FEEDBACK_CUES.some(cue => source === `ui.${cue}`) || !isObject(link.to) || !text(link.to.at) || !text(link.to.item)) continue;
    const at = hapticDestination(sound, { at: link.to.at, item: link.to.item });
    if (at === undefined) continue;
    if (routes.has(source)) ambiguous.add(source);
    const values = sound.modules[at].values;
    routes.set(source, { at, pattern: vibrationPattern(isObject(values) ? values : {}) });
  }
  for (const source of ambiguous) routes.delete(source);
  return { routes, ambiguous };
}

const control = (min: number, max: number, fallback: number, unit?: string): InterfaceItem =>
  ({ signal: "control", min, max, default: fallback, unit });
const event: InterfaceItem = { signal: "event" };
const input: InterfaceItem = { signal: "audio" };
const output: InterfaceItem = { signal: "audio", direction: "out" };
const numberOutput: InterfaceItem = { signal: "control", direction: "out" };

export const SOUND_MODULES: Readonly<Record<string, SoundModuleSpec>> = {
  macro: { description: "One control for several destinations", interface: { value: control(0, 1, 0), out: numberOutput } },
  stick: { description: "Two-axis control", interface: { x: control(-1, 1, 0), y: control(-1, 1, 0), outX: numberOutput, outY: numberOutput } },
  lfo: { fields: { wave: { kind: "choice", label: "Wave", options: ["sine", "square", "saw", "random"] }, invert: { kind: "toggle", label: "Invert" } }, description: "Low-frequency oscillator", interface: {
    fade: control(0, 60, 0, "s"), retrigger: event,
    freq: control(.05, 4, .6, "Hz"), amp: control(0, 1, .6), phase: control(0, 1, 0),
    offset: control(-1, 1, 0), rate: { ...control(.05, 4, .6, "Hz"), defaultFrom: "freq" }, out: { ...numberOutput, min: -1, max: 1 },
  } },
  // stop and loop (schema 7.0, #438): stop ends the sampler's voices and the plays still waiting for their decode; with
  // loop on, a trigger repeats start … start + length until a stop (one loop at a time, ending with its release).
  // Rules and plugins address it directly: play fires trigger, stop fires stop (`transport`).
  sampler: { fields: { sample: { kind: "audio", label: "Sample" }, loop: { kind: "toggle", label: "Loop" } }, description: "Plays a sample on each trigger", interface: {
    pitch: control(-24, 24, 0, "st"), start: control(0, 1, 0), length: control(.05, 4, 1.8, "s"),
    pan: control(-1, 1, 0), volume: control(0, 1, .7), attack: control(.002, 1, .01, "s"),
    release: control(.01, 2, .15, "s"), trigger: event, reverse: event, stop: event, out: output,
  }, transport: { play: "trigger", stop: "stop" } },
  // The oscillator and the envelope (schema 7.0, #440): built in, so every experience can play them without a plugin.
  // osc: monophonic; frequency = pitch × 2^((semi × 100 + fine) / 1200); length runs from onset to the automatic gate-off,
  // stop releases at once; a retrigger retires the previous voice with a 2 ms taper. Pulse is a 50 % square, noise white.
  osc: { fields: { wave: { kind: "choice", label: "Wave", options: ["sine", "triangle", "saw", "pulse", "noise"] } }, description: "Monophonic oscillator with a timed gate", interface: {
    trigger: event, stop: event, pitch: { ...control(1, 20000, 440, "Hz"), modulation: "octaves" }, semi: control(-48, 48, 0, "st"),
    fine: control(-100, 100, 0, "cents"), length: control(.002, 60, .5, "s"), attack: control(0, 10, .01, "s"),
    release: control(0, 10, .1, "s"), out: output,
  } },
  // env: gate-driven ADSR; `value` (control) and `signal` (audio-rate DC, for a VCA's cv) render the same trajectory.
  env: { fields: { curve: { kind: "choice", label: "Curve", options: ["linear", "curved"] } }, description: "Gate-driven attack, decay, sustain and release", interface: {
    gateOn: event, gateOff: event, attack: control(0, 60, .01, "s"), decay: control(0, 60, .1, "s"), sustain: control(0, 1, .7),
    release: control(0, 60, .15, "s"), value: { ...numberOutput, min: 0, max: 1 }, signal: output,
  } },
  video: { description: "Audio from a video node", interface: { out: output } },
  follower: { description: "Follows incoming audio or a selected video placement", fields: { mode: { kind: "choice", label: "Mode", options: ["level", "play-state"] } }, interface: {
    in: input, attack: control(.002, 1, .02, "s"), release: control(.01, 2, .15, "s"), out: numberOutput,
  } },
  vca: { description: "Controls the gain of incoming audio", interface: {
    in: input, gain: control(0, 1, 1), cv: { ...input, accepts: "one" }, amount: control(0, 1, 1), out: output,
  } },
  // Mute, Solo and pan (schema 7.0, #435): authored values of the graph the preview and the reader play – the Mix's M and S
  // buttons and its balance bar
  bus: { fields: { mute: { kind: "toggle", label: "Mute" }, solo: { kind: "toggle", label: "Solo" } }, description: "Mixes incoming audio and holds playback", interface: {
    in: input, gain: control(0, 1, 1), pan: control(-1, 1, 0), hold: event, resume: event, out: output,
  } },
  // The Output (#446): `in` is the direct path (what is wired straight into Master, the legacy `master.in`); `ceiling` is
  // the shared output limiter's ceiling in dBFS (#442, schema 7.0 – the engine read it before it could be authored).
  // The Output face's named bus inlets are a projection keyed by each bus's `id` (`editor/src/lib/logic/output.ts`):
  // a bus still routes to `master.in`, so nothing about them is stored here.
  master: { description: "Experience output with limiting", interface: {
    in: input, gain: control(0, 1, 1), ceiling: control(-24, 0, -1, "dB"),
  } },
  // The haptic (schema 7.0, #443): vibrates the device once per trigger, never sounds. `pattern` is canonical comma-separated
  // milliseconds, on/off/on … (`shared/types/vibration-pattern.ts`); omitted = "10". A wire from an unqualified `ui.<cue>`
  // source is the reader's FeedbackService's own (`hapticRoutes`): it replaces that cue's stock vibration, with sound off too.
  haptic: { fields: { pattern: { kind: "vibrationPattern", label: "Pattern" } }, description: "Vibrates the device on each trigger", interface: {
    trigger: event,
  } },
};

export const pluginSoundSpecs = new Map<string, SoundModuleSpec>();
export function soundSpecProblems(type: string, spec: unknown): string[] {
  if (type === "constructor" || !/^[a-z][a-zA-Z0-9]*$/.test(type) || Object.prototype.hasOwnProperty.call(SOUND_MODULES, type)) return [`Invalid or reserved sound type "${type}"`];
  if (!isObject(spec) || typeof spec.description !== "string" || !isObject(spec.interface)) return ["Expected a description and interface"];
  for (const [name, port] of Object.entries(spec.interface)) {
    if (["constructor", "prototype", "__proto__"].includes(name)) return [`Invalid sound port "${name}"`];
    if (!isObject(port) || !["control","event","audio"].includes(String(port.signal)) ||
      (port.direction !== undefined && !["in","out"].includes(String(port.direction)))) return [`Invalid sound port "${name}"`];
  }
  for (const [name, port] of Object.entries(spec.interface as Record<string, InterfaceItem>)) {
    if ([port.min, port.max, port.default].some(v => v !== undefined && !Number.isFinite(v)) ||
        (port.min ?? -Infinity) > (port.max ?? Infinity) ||
        (port.default !== undefined && (port.default < (port.min ?? -Infinity) || port.default > (port.max ?? Infinity)))) return [`Invalid bounds for "${name}"`];
    if (port.modulation !== undefined && (!["linear", "octaves"].includes(String(port.modulation)) || (port.modulation === "octaves"
        && (port.signal !== "control" || port.direction === "out" || !((port.min ?? 0) > 0) || !((port.max ?? 1) > (port.min ?? 0)))))) {
      return [`Invalid modulation for "${name}"`];
    }
    if (port.defaultFrom !== undefined) {
      const base = spec.interface[port.defaultFrom];
      if (!isObject(base) || base.signal !== "control" || base.direction === "out" || port.defaultFrom === name) return [`Invalid default inlet for "${name}"`];
    }
  }
  if (spec.src !== undefined && spec.src !== "audio") return ["A sound module source must take audio"];
  if (spec.spatial !== undefined && (spec.spatial !== true || !isObject(spec.interface.in) || spec.interface.in.signal !== "audio" ||
    spec.interface.in.direction === "out")) return ["A spatial sound module needs an audio inlet \"in\""];
  if (spec.transport !== undefined && (!isObject(spec.transport) || Object.entries(spec.transport).some(([op, item]) =>
    (op !== "play" && op !== "stop") || typeof item !== "string" || !Object.prototype.hasOwnProperty.call(spec.interface, item) ||
    (spec.interface as Record<string, InterfaceItem>)[item].signal !== "event" || (spec.interface as Record<string, InterfaceItem>)[item].direction === "out"))) {
    return ["A sound module's transport names its event inlets for play and stop"];
  }
  if (spec.fields !== undefined && (!isObject(spec.fields) || Object.entries(spec.fields).some(([key, field]) =>
    !isObject(field) || typeof field.label !== "string" || !["audio","toggle","choice","number","vibrationPattern"].includes(String(field.kind)) ||
    (field.kind === "number" && (!finite(field.min) || !finite(field.max) || !finite(field.default) || field.min >= field.max || field.default < field.min || field.default > field.max)) ||
    (field.kind === "vibrationPattern" && (key !== "pattern" || !field.label || Object.keys(field).some(k => k !== "label" && k !== "kind"))) ||
    (field.kind === "choice" && (!Array.isArray(field.options) || !field.options.length || !field.options.every(v => typeof v === "string")))))) return ["Invalid sound fields"];
  if (spec.displays !== undefined) {
    if (!isObject(spec.displays)) return ["Invalid sound displays"];
    const inlets = spec.interface;
    for (const [id, display] of Object.entries(spec.displays)) {
      if (!/^[a-z][a-zA-Z0-9]*$/.test(id) || id in inlets) return [`Invalid sound display name "${id}"`];
      if (!isObject(display) || display.kind !== "sampleWaveform" || display.source !== "src" || spec.src !== "audio")
        return [`Sound display "${id}" needs a registered audio source`];
      for (const key of ["start", "length", "attack", "release", "pitch"]) {
        const name = display[key];
        if (name === undefined) continue;
        const port = typeof name === "string" && Object.prototype.hasOwnProperty.call(inlets, name) ? inlets[name] : undefined;
        if (!isObject(port) || port.signal !== "control" || port.direction === "out")
          return [`Sound display "${id}.${key}" needs a control inlet`];
      }
      for (const key of ["playhead", "reverse"]) {
        const name = display[key];
        if (name !== undefined && (typeof name !== "string" || !/^[a-z][a-zA-Z0-9]*$/.test(name) || name in inlets))
          return [`Invalid runtime reading for "${id}.${key}"`];
      }
    }
  }
  return [];
}
// A book is validated synchronously before its executable plugins load.
let validatingSpecs: ReadonlyMap<string, SoundModuleSpec> | undefined;
let pendingSoundTypes: readonly string[] = [];
export function withSoundSpecs<T>(specs: ReadonlyMap<string, SoundModuleSpec>, pending: readonly string[], check: () => T): T {
  const previousPending = pendingSoundTypes;
  pendingSoundTypes = pending;
  const previous = validatingSpecs;
  validatingSpecs = specs;
  try { return check(); } finally { validatingSpecs = previous; pendingSoundTypes = previousPending; }
}
export const soundModuleSpec = (type: string): SoundModuleSpec | undefined =>
  Object.prototype.hasOwnProperty.call(SOUND_MODULES, type) ? SOUND_MODULES[type] : (validatingSpecs ?? pluginSoundSpecs).get(type);
const text = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const vector = (value: unknown): boolean => Array.isArray(value) && value.length === 3 && value.every(finite);
const itemSpec = (spec: SoundModuleSpec | undefined, item: string): InterfaceItem | undefined =>
  spec && Object.prototype.hasOwnProperty.call(spec.interface, item) ? spec.interface[item] : undefined;

/** A bus id: a letter, then up to 63 letters, digits, `_` or `-` (`newBusId` writes `bus-` and 12 random characters). */
export const BUS_ID_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
/** A fresh bus identity: never derived from the module's name, so a namesake gets its own. */
export function newBusId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return "bus-" + Array.from(bytes, byte => "abcdefghijklmnopqrstuvwxyz0123456789"[byte % 36]).join("");
}

/** The authored identities of a graph's buses by module key (`SoundOptions.busIdentities`); a bus without an id is left out. */
export function soundBusIdentities(sound: SoundData | undefined): Map<string, string> {
  const identities = new Map<string, string>();
  for (const [key, module] of Object.entries(sound?.modules ?? {})) {
    if (module.module === "bus" && typeof module.id === "string" && BUS_ID_PATTERN.test(module.id)) identities.set(key, module.id);
  }
  return identities;
}

export function soundModuleProblems(value: unknown, at: string, meshes?: ReadonlySet<string>): string[] {
  if (!isObject(value) || !text(value.module)) return [`${at}.module: expected a module type`];
  const problems: string[] = [];
  if (value.id !== undefined && (value.module !== "bus" || typeof value.id !== "string" || !BUS_ID_PATTERN.test(value.id))) {
    problems.push(`${at}.id: expected a bus identity (a bus module only)`);
  }
  if (value.providerRef !== undefined && !isSoundProviderRef(value.providerRef)) {
    problems.push(`${at}.providerRef: expected a factory item or project plugin identity`);
  }
  const spec = soundModuleSpec(value.module);
  if (!spec) {
    if (!pendingSoundTypes.includes(value.module)) problems.push(`${at}.module: unknown sound module "${value.module}"`);
    return problems;
  }
  if (value.levels !== undefined) {
    const canonical = spec.src === "audio" && text(value.src);
    const legacy = spec.fields?.sample?.kind === "audio" && isObject(value.values) && text(value.values.sample);
    if (!canonical && !legacy) problems.push(`${at}.levels: expected a declared audio source and fallback src`);
    problems.push(...mediaLevelProblems(value.levels, "audio").map(problem => `${at}.levels${problem}`));
  }
  if (value.src !== undefined && (spec.src !== "audio" || !text(value.src))) problems.push(`${at}.src: expected an audio file URL`);
  if (value.values !== undefined) {
    if (!isObject(value.values)) problems.push(`${at}.values: expected an object`);
    else for (const [name, setting] of Object.entries(value.values)) {
      const item = itemSpec(spec, name);
      // Saved samplers from before src was declared kept the file in values.sample.
      if (spec.src === "audio" && name === "sample" && text(setting)) continue;
      const field = spec.fields?.[name];
      if (field?.kind === "vibrationPattern") {
        if (!vibrationPattern({pattern:setting})) problems.push(`${at}.values.${name}: invalid vibration pattern`);
        continue;
      }
      if (field?.kind === "audio" && text(setting)) continue;
      if (field?.kind === "choice" && typeof setting === "string" && field.options?.includes(setting)) continue;
      if (field?.kind === "number" && finite(setting) && setting >= field.min && setting <= field.max) continue;
      if (field?.kind === "toggle" && typeof setting === "boolean") continue;
      if (item?.signal !== "control" || item.direction === "out") problems.push(`${at}.values.${name}: unknown setting`);
      else if (!finite(setting) || setting < item.min! || setting > item.max!) {
        problems.push(`${at}.values.${name}: expected a number from ${item.min} to ${item.max}`);
      }
    }
  }
  if (value.replaces !== undefined) {
    // Whether it can play, and one per target, is the target's check (`shared/types/find-cue.ts`): a reader only reports it
    if (value.type !== "sound" || value.replaces !== "found") problems.push(`${at}.replaces: expected "found" on a node's sound component`);
  }
  if (value.body === undefined) return problems;
  if (value.type !== "sound" || !isObject(value.body) || !Array.isArray(value.body.pores)) {
    return [...problems, `${at}.body: expected node sound component pores`];
  }
  value.body.pores.forEach((pore: unknown, index: number) => {
    const path = `${at}.body.pores[${index}]`;
    if (!isObject(pore) || !text(pore.item) || !itemSpec(spec, pore.item)) {
      problems.push(`${path}.item: expected a module interface item`);
      return;
    }
    const controlItem = itemSpec(spec, pore.item);
    if (pore.gesture !== undefined) {
      if (!["press", "turn", "slide", "pull", "tilt"].includes(String(pore.gesture))) problems.push(`${path}.gesture: unknown gesture`);
      else if (pore.gesture === "press" ? controlItem?.signal !== "event" : controlItem?.signal !== "control" || controlItem.direction === "out") {
        problems.push(`${path}.gesture: gesture does not match the interface item`);
      }
      if (pore.gesture === "tilt" && (!text(pore.yItem) || pore.yItem === pore.item || itemSpec(spec, pore.yItem)?.signal !== "control" || itemSpec(spec, pore.yItem)?.direction === "out")) problems.push(`${path}.yItem: tilt needs a second control input`);
    }
    if (pore.range !== undefined && (!Array.isArray(pore.range) || pore.range.length !== 2 || !pore.range.every(finite) || pore.range[0] >= pore.range[1])) problems.push(`${path}.range: expected increasing limits`);
    if (pore.spring !== undefined && typeof pore.spring !== "boolean") problems.push(`${path}.spring: expected a boolean`);
    if (pore.clip !== undefined && !text(pore.clip)) problems.push(`${path}.clip: expected a clip name`);
    if (pore.meshes !== undefined) {
      if (!Array.isArray(pore.meshes) || !pore.meshes.length || !pore.meshes.every(text)) {
        problems.push(`${path}.meshes: expected a list of mesh names`);
      } else if (meshes) {
        for (const name of new Set<string>(pore.meshes)) if (!meshes.has(name)) {
          problems.push(`${path}.meshes: unknown mesh "${name}"`);
        }
      }
    }
    if ((pore.meshes === undefined || pore.point !== undefined) && !vector(pore.point)) problems.push(`${path}.point: expected a 3D point`);
    if (pore.normal !== undefined && !vector(pore.normal)) problems.push(`${path}.normal: expected a 3D vector`);
    if ((pore.meshes === undefined || pore.radius !== undefined) && (!finite(pore.radius) || pore.radius <= 0)) {
      problems.push(`${path}.radius: expected a positive radius`);
    }
  });
  return problems;
}

export interface SoundNodes {
  parameters?: ReadonlyMap<string,Record<string,InterfaceItem>>;
  modules: ReadonlyMap<string, string>;
  addresses: ReadonlySet<string>;
}

export function soundProblems(value: unknown, at: string, nodes?: SoundNodes): string[] {
  if (!isObject(value)) return [`${at}: expected { modules, links }`];
  const problems: string[] = [];
  const modules = new Map(nodes?.modules);
  modules.set("master", "master");
  modules.set("page", "bus");
  const busIds = new Set<string>();
  if (!isObject(value.modules)) problems.push(`${at}.modules: expected an object`);
  else for (const [id, module] of Object.entries(value.modules)) {
    const path = `${at}.modules.${id}`;
    // The graph's own Master (#446): the reserved `master` address may hold the `master` module itself – its gain and the
    // output limiter's ceiling; any other module there is refused
    const ownMaster = id === "master" && isObject(module) && module.module === "master";
    if (!id || (modules.has(id) && !ownMaster) || nodes?.addresses.has(id)) problems.push(`${path}: duplicate or reserved module address`);
    else if (isObject(module) && text(module.module)) modules.set(id, module.module);
    if (isObject(module) && typeof module.id === "string") {
      if (busIds.has(module.id)) problems.push(`${path}.id: another bus of this graph has the identity "${module.id}"`);
      busIds.add(module.id);
    }
    problems.push(...soundModuleProblems(module, path));
  }
  if (!Array.isArray(value.links)) return [...problems, `${at}.links: expected a list`];
  if (value.presets !== undefined) {
    const seen = new Set<string>();
    if (!Array.isArray(value.presets)) problems.push(`${at}.presets: expected pinned preset documents`);
    else value.presets.forEach((entry, index) => {
      const path = `${at}.presets[${index}]`;
      if (!isObject(entry) || !isSoundPresetRef(entry)) problems.push(`${path}: expected a preset identity and revision`);
      else {
        const key = soundPresetKey(entry);
        if (seen.has(key)) problems.push(`${path}: duplicate preset ${key}`);
        seen.add(key);
        problems.push(...instrumentPresetProblems(entry.definition, `${path}.definition`));
      }
    });
  }
  const incoming = new Set<string>();
  const routeIds = new Set<string>(), routePairs = new Set<string>();
  let compounds: SoundData["compounds"];
  if (value.compounds !== undefined) {
    compounds = {};
    const owned = new Set<string>();
    if (!isObject(value.compounds)) problems.push(`${at}.compounds: expected named modules`);
    else for (const [id, group] of Object.entries(value.compounds)) {
      if (!id || modules.has(id) || !isObject(group) || !Array.isArray(group.members) || !group.members.length ||
        !group.members.every(text) || !isObject(group.interface)) { problems.push(`${at}.compounds.${id}: invalid compound`); continue; }
      for (const child of group.members) {
        if (owned.has(child) || child === id || ["master","page"].includes(child) || (nodes && !modules.has(child) && !Object.prototype.hasOwnProperty.call(value.compounds, child))) problems.push(`${at}.compounds.${id}: invalid or repeated member "${child}"`);
        owned.add(child);
      }
      const bindings: Record<string,SoundPort> = Object.create(null);
      for (const [item, port] of Object.entries(group.interface)) {
        if (!item || !isObject(port) || !text(port.item) || !text(port.at) || !group.members.includes(port.at)) problems.push(`${at}.compounds.${id}.${item}: expected member port`);
        else bindings[item] = { at:port.at, item:port.item };
      }
      if (group.instrument !== undefined) {
        const binding = group.instrument;
        const where = `${at}.compounds.${id}.instrument`;
        if (!isObject(binding) || !text(binding.id) || !Number.isSafeInteger(binding.revision) || Number(binding.revision) < 1
          || !text(binding.name) || !text(binding.output) || !bindings[binding.output] || !isObject(binding.controls)) {
          problems.push(`${where}: expected Library identity, revision, output and controls`);
        } else {
          if (binding.sha256 !== undefined && (typeof binding.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(binding.sha256))) {
            problems.push(`${where}.sha256: expected a definition digest`);
          }
          const factoryRef = isObject(binding.ref) && binding.ref.kind === "factory" ? binding.ref : null;
          if (factoryRef && (!isSoundProviderRef(factoryRef) || factoryRef.kind !== "factory" ||
              binding.id !== `factory:${factoryRef.bundle}:${factoryRef.item}` || !binding.sha256)) {
            problems.push(`${where}.ref: expected the pinned factory document identity`);
          }
          for (const [key, control] of Object.entries(binding.controls)) {
            if (!bindings[key] || !isObject(control) || !text(control.label) || !finite(control.default)) {
              problems.push(`${where}.controls.${key}: expected an existing public port, label and numeric default`);
            }
          }
          if (binding.values !== undefined) {
            if (!isObject(binding.values)) problems.push(`${where}.values: expected control values`);
            else for (const [key, setting] of Object.entries(binding.values)) {
              if (!Object.prototype.hasOwnProperty.call(binding.controls, key) || !finite(setting)) problems.push(`${where}.values.${key}: expected a number for a public control`);
            }
          }
          if (binding.ref !== undefined && !isLibraryDocumentRef(binding.ref)) problems.push(`${where}.ref: expected a Library instrument reference`);
          if (binding.preset !== undefined && !isSoundPresetRef(binding.preset)) problems.push(`${where}.preset: expected a preset reference and revision`);
          if (binding.presetChoices !== undefined && (!Array.isArray(binding.presetChoices) ||
            !binding.presetChoices.every(pin => pin === null || isSoundPresetRef(pin)))) {
            problems.push(`${where}.presetChoices: expected numbered preset slots`);
          }
          if (binding.triggerTargets !== undefined) {
            if (!isObject(binding.triggerTargets)) problems.push(`${where}.triggerTargets: expected event targets by public inlet`);
            else for (const [key, ports] of Object.entries(binding.triggerTargets)) {
              if (!bindings[key] || !Array.isArray(ports) || !ports.length || !ports.every(port => isObject(port) && text(port.at) && text(port.item))) {
                problems.push(`${where}.triggerTargets.${key}: expected internal event inlets for a public port`);
              }
            }
          }
        }
      }
      Object.defineProperty(compounds,id,{value:{members:group.members,interface:bindings,instrument:group.instrument},enumerable:true});
    }
    for (const [id, group] of Object.entries(compounds)) {
      const ancestors = new Set([id]);
      const visit = (child: string): boolean => {
        if (!Object.prototype.hasOwnProperty.call(compounds!,child)) return true;
        if (ancestors.has(child)) return false;
        ancestors.add(child);
        const ok = compounds![child].members.every(visit);
        ancestors.delete(child);
        return ok;
      };
      if (!group.members.every(visit)) problems.push(`${at}.compounds.${id}: cyclic ownership`);
      for (const [name, port] of Object.entries(group.interface)) {
        const dest = resolveSoundPort(port,compounds);
        const spec = dest && soundModuleSpec(modules.get(dest.at) ?? "");
        if (!dest || (modules.has(dest.at) && (spec ? !spec.interface[dest.item] : !pendingSoundTypes.includes(modules.get(dest.at)!)))) problems.push(`${at}.compounds.${id}.interface.${name}: invalid interface item`);
      }
      if (isObject(group.instrument?.triggerTargets)) {
        const inside = new Set<string>();
        const collect = (child: string) => {
          if (inside.has(child)) return;
          inside.add(child);
          if (Object.prototype.hasOwnProperty.call(compounds!, child)) compounds![child].members.forEach(collect);
        };
        group.members.forEach(collect);
        for (const [name, ports] of Object.entries(group.instrument.triggerTargets)) {
          if (!Array.isArray(ports)) continue;
          const primary = resolveSoundPort({ at: id, item: name }, compounds);
          const seen = new Set<string>(primary ? [JSON.stringify([primary.at, primary.item])] : []);
          ports.forEach((port, index) => {
            if (!isObject(port) || !text(port.at) || !text(port.item)) return;
            const key = JSON.stringify([port.at, port.item]);
            const spec = soundModuleSpec(modules.get(port.at) ?? "");
            const item = spec?.interface[port.item];
            if (!inside.has(port.at) || Object.prototype.hasOwnProperty.call(compounds!, port.at) || seen.has(key)
              || (modules.has(port.at) && spec && (item?.signal !== "event" || item.direction === "out"))) {
              problems.push(`${at}.compounds.${id}.instrument.triggerTargets.${name}[${index}]: expected another event inlet of the placement`);
            }
            seen.add(key);
          });
        }
      }
    }
  }
  const resolve = (end: unknown, path: string, direction: "in" | "out"): InterfaceItem | undefined => {
    if (!isObject(end) || !text(end.at) || !text(end.item)) {
      problems.push(`${path}: expected { at, item }`);
      return;
    }
    if (direction === "in" && end.item === PRESET_INLET && compounds && Object.prototype.hasOwnProperty.call(compounds, end.at) && compounds[end.at].instrument) return presetInlet;
    const flat = resolveSoundPort({at:end.at,item:end.item},compounds);
    if (!flat) { problems.push(`${path}: invalid compound port`); return; }
    const params = nodes?.parameters?.get(flat.at);
    if (params) {
      if (direction === "in" && params[flat.item]) return params[flat.item];
      problems.push(`${path}.item: unknown plugin parameter "${flat.item}"`); return;
    }
    const type = modules.get(flat.at);
    if (!type) {
      if (nodes) problems.push(`${path}.at: unknown sound module "${end.at}"`);
      return;
    }
    const spec = soundModuleSpec(type);
    if (!spec) return;
    const item = itemSpec(spec, flat.item);
    if (!item || (item.direction ?? "in") !== direction) problems.push(`${path}.item: unknown ${direction} item "${end.item}"`);
    else return item;
  };
  value.links.forEach((link, index) => {
    const path = `${at}.links[${index}]`;
    if (!isObject(link)) {
      problems.push(`${path}: expected { from, to, depth? }`);
      return;
    }
    let source: InterfaceItem | undefined;
    if (isObject(link.from) && "event" in link.from) {
      if (!text(link.from.event)) problems.push(`${path}.from.event: expected an event name`);
      else source = event;
      if (link.from.at !== undefined && (!text(link.from.at) || (nodes && !nodes.addresses.has(link.from.at)))) {
        problems.push(`${path}.from.at: unknown event node`);
      }
    } else source = resolve(link.from, `${path}.from`, "out");
    const target = resolve(link.to, `${path}.to`, "in");
    if (source && target && source.signal !== target.signal) problems.push(`${path}: signals must match`);
    if (link.depth !== undefined && (!finite(link.depth) || Math.abs(link.depth) > 1 || (target && target.signal !== "control"))) {
      problems.push(`${path}.depth: expected control depth from -1 to 1`);
    }
    if (link.range !== undefined && (!Array.isArray(link.range) || link.range.length !== 2 || !link.range.every(finite) || (target && target.signal !== "control"))) problems.push(`${path}.range: expected two finite control values`);
    if (link.curve !== undefined && (!["linear", "ease-in", "ease-out"].includes(String(link.curve)) || (target && target.signal !== "control"))) problems.push(`${path}.curve: unknown control curve`);
    if (link.assign !== undefined) {
      if (typeof link.assign !== "string" || !ASSIGN_ROUTE_PATTERN.test(link.assign)) problems.push(`${path}.assign: expected a route ID`);
      else if (routeIds.has(link.assign)) problems.push(`${path}.assign: another Assign route has the ID "${link.assign}"`);
      else routeIds.add(link.assign);
      if (!isObject(link.from) || "event" in link.from || (source && source.signal !== "control") || (target && target.signal !== "control")) {
        problems.push(`${path}.assign: an Assign route goes from a control outlet to a control inlet`);
      }
      if (link.range !== undefined || link.curve !== undefined) problems.push(`${path}.assign: an Assign route has no range or curve`);
      const from = isObject(link.from) && text(link.from.at) && text(link.from.item) ? resolveSoundPort({at:link.from.at,item:link.from.item},compounds) : undefined;
      const to = isObject(link.to) && text(link.to.at) && text(link.to.item) ? resolveSoundPort({at:link.to.at,item:link.to.item},compounds) : undefined;
      if (from && to) {
        const pair = JSON.stringify([from.at, from.item, to.at, to.item]);
        if (routePairs.has(pair)) problems.push(`${path}.assign: another Assign route joins the same outlet and inlet`);
        routePairs.add(pair);
        const own = isObject(value.modules) && isObject(value.modules[from.at]) ? value.modules[from.at] as SoundModuleData : undefined;
        if (link.phase !== undefined && link.phase !== 0 && finite(link.phase) &&
          !assignPhaseSupported(own ?? (modules.get(from.at) ? { module: modules.get(from.at)! } : undefined), from.item)) {
          problems.push(`${path}.phase: only a sine, square or saw LFO has a phase to shift`);
        }
      }
    }
    if (link.phase !== undefined && (link.assign === undefined || !finite(link.phase) || link.phase < 0 || link.phase > 1)) problems.push(`${path}.phase: expected an Assign route's phase from 0 to 1`);
    if (link.offset !== undefined && (link.assign === undefined || !finite(link.offset) || Math.abs(link.offset) > 1)) problems.push(`${path}.offset: expected an Assign route's offset from -1 to 1`);
    if (target?.accepts === "one" && isObject(link.to)) {
      const key = JSON.stringify([link.to.at, link.to.item]);
      if (incoming.has(key)) problems.push(`${path}.to: item accepts one link`);
      incoming.add(key);
    }
  });
  // One authored haptic per feedback cue (#443): two wires (or two placements) for one `ui.<cue>` are ambiguous
  if (isObject(value.modules)) {
    for (const source of hapticRoutes({ modules: value.modules as SoundData["modules"], links: value.links as SoundLink[], compounds }).ambiguous) {
      problems.push(`${at}.links: ${source} has more than one haptic wire – one replaces the cue's vibration`);
    }
  }
  return problems;
}
