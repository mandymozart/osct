import {
  SOUND_MODULES, resolveSoundPort, type InterfaceItem, type SoundData, type SoundEvent, type SoundModuleData, type SoundModuleSpec,
  type SoundPort,
} from "@shared/types/sound";

import type { ImpulseAsset } from "./impulse-loader";
import type { ISpatialAudioRenderer, SpatialAudioHost, SpatialAudioRoute, SpatialAudioTap } from "./spatial-audio";
import { instrumentTransport, transportInlet, type Operation, type TransportDeclaration } from "./direct-transport";
import type { Runtime, Factory, Values, SoundLive, ScheduledBeat } from "./runtime";
import { builtins } from "./modules";
import { masterOutputNode, type MasterLimiterFactory } from "./master-output";
import type { BusChannel, BusSendTap } from "./bus-channel";
import { busAddress, resolveBusEligibility, type BusAddress, type BusRoute, type BusScope } from "./bus-routing";
import { observeStereoPeaks, type PeakMeter } from "./peak-meter";
import { controlMapping, modulatedValue, octaveLink, routePhase } from "./control-mapping";
import { resolveSoundPreset } from "@shared/types/resolve-sound-preset";
import { PRESET_INLET, soundPresetKey } from "@shared/types/sound-presets";
import type { SoundPresetDocument, SoundPresetRef } from "@shared/types/sound-presets";
export { inletValue } from "./control-mapping";
import { nativeInlet, nativeLfo, type NativeRoute } from "./modulation";
import { smooth } from "./parameters";
import type { PreparedSound } from "./transport";
export type { SoundLive } from "./runtime";
export { lfoWave } from "./modules";

import { pluginSoundFactories } from "./plugin-sound-registry";
export { pluginSoundFactories } from "./plugin-sound-registry";
const registry = new Map<string, { spec: SoundModuleSpec; factory: Factory }>();

export const registerSoundModule = (type: string, spec: SoundModuleSpec, factory: Factory) => {
  if (registry.has(type)) throw new Error(`Duplicate sound module: ${type}`);
  registry.set(type, { spec, factory });
};

for (const [type, factory] of Object.entries(builtins)) {
  registerSoundModule(type, SOUND_MODULES[type], factory);
}

export interface SoundParameterBinding {
  items: Record<string, InterfaceItem>;
  update(values: Record<string, number>): void;
}

export interface SoundBusSend extends BusRoute {
  readonly tap: BusSendTap;
  readonly amount: number;
}
export type WireListener = (() => void) & { refresh?: () => void; renderedFrame?: () => number | undefined };
type OwnedScheduledBeat = ScheduledBeat & { retire(): void };

export interface SoundOptions {
  context: AudioContext;
  scheduleEvent?: (event: string, frame: number, payload: unknown, settled: () => void) => OwnedScheduledBeat;
  parameters?: ReadonlyMap<string, SoundParameterBinding>;
  nodes?: ReadonlyMap<string, SoundModuleData>;
  selectedVideo?: (placement: NonNullable<SoundModuleData["videoPlacement"]>) => HTMLVideoElement | undefined;
  video?: (id: string) => HTMLVideoElement | undefined;
  selectSample?: (src: string, levels: SoundModuleData["levels"]) => string;
  impulsePins?: ReadonlyMap<string, ImpulseAsset>;
  loadImpulse?: (asset: ImpulseAsset, length: number) => Promise<AudioBuffer>;
  sample: (url: string) => Promise<AudioBuffer>;
  /** `to` is the wire's resolved event inlet (after every compound alias): the owner may skip a delivery that duplicates its own (#439) */
  listen?: (event: SoundEvent, fire: () => void, prepare?: Runtime["prepareTrigger"], sounded?: (frame: number) => void, to?: SoundPort) => WireListener;
  page?: boolean;
  /** A host's opt-in (the Claw proof): selects the pre-pan renderer return for the listed samplers' authored audio wires. */
  spatialAudio?: ReadonlyMap<string, SpatialAudioRoute>;
  /**
   * The spatial host for a module placed on a scene node whose spec declares `spatial` (#478): handed to its factory as
   * `spatial`. Undefined for any other address.
   */
  spatialHost?: (at: string) => SpatialAudioHost | undefined;
  busScope?: BusScope;
  /** Immutable bus identities indexed by the graph's local module keys. */
  busIdentities?: ReadonlyMap<string, string>;
  busSends?: readonly SoundBusSend[];
  masterLimiter?: MasterLimiterFactory;
  compoundTransport?: ReadonlyMap<string, TransportDeclaration>;
  presets?: readonly SoundPresetDocument[];
  presetDiagnostic?: (message: string) => void;
}

export interface SoundInstance {
  readonly live: ReadonlyMap<string, SoundLive>;
  busAddress(at: string): BusAddress | undefined;
  busEligible(address: BusAddress): boolean | undefined;
  observeBusPeaks(address: BusAddress, windowFrames: number): Promise<PeakMeter | undefined>;
  observeOutputPeaks(windowFrames: number): Promise<PeakMeter | undefined>;
  readonly unresolvedBusSends: readonly SoundBusSend[];
  readonly activePresets: ReadonlyMap<string, SoundPresetRef | null>;
  tick(dt: number): void;
  onset(at: string, item: string): number | undefined;
  read(at: string, item: string, samples?: Float32Array<ArrayBuffer>): number | undefined;
  base(at: string, item: string): number | undefined;
  tune(at: string, values: Values, removed?: string[]): void;
  recallPreset(at: string, pin: SoundPresetRef | null): void;
  syncPresets(sound: SoundData, documents?: readonly SoundPresetDocument[]): void;
  fire(at: string, item: string): void;
  /** `authority`: the caller's and the target's identities, checked again by a play that waits for its decode (#438) */
  direct(at: string, op: Operation, address: string, authority?: () => boolean): void;
  hold(): void;
  resume(): void;
  mute(muted: boolean): void;
  dispose(): void;
}

export function applySound(sound: SoundData, options: SoundOptions): SoundInstance {
  const { context } = options;
  const modules = new Map<string, { spec: SoundModuleSpec; runtime: Runtime; settings: Values; live: SoundLive }>();
  const live = new Map<string, SoundLive>();
  const channels = new Map<BusAddress, { channel: BusChannel; settings: Values }>();
  const busScope = options.busScope ?? { experienceId: "" };
  const addresses = new Map<string, BusAddress | symbol>();
  const routes: BusRoute<BusAddress | symbol>[] = [];
  const unresolvedBusSends: SoundBusSend[] = [];
  let eligibility: ReadonlyMap<BusAddress | symbol, boolean> = new Map();
  // A placement's own modules (an instrument compound's members, #430): its buses have no strip – they follow the
  // placement's path to the strips it feeds (#435)
  const placed = new Set<string>();
  const collect = (members: readonly string[]) => {
    for (const member of members) {
      if (placed.has(member)) continue;
      placed.add(member);
      const nested = sound.compounds?.[member];
      if (nested) collect(nested.members);
    }
  };
  for (const group of Object.values(sound.compounds ?? {})) if (group.instrument) collect(group.members);
  function updateBusEligibility(immediate = false): void {
    const nodes = Array.from(addresses, ([id, address]) => {
      const settings = typeof address === "string" ? channels.get(address)?.settings : undefined;
      return { address, solo: settings?.solo === true, mute: settings?.mute === true, inner: typeof address !== "string" || placed.has(id) };
    });
    eligibility = resolveBusEligibility(nodes, routes);
    for (const [address, { channel }] of channels) channel.setEligible(eligibility.get(address) === true, immediate);
  }
  const onsetReaders = new Map<string, Map<string, Array<() => number | undefined>>>();
  const futureVoices = new Map<string, Set<() => void>>();
  const refreshAll = () => futureVoices.forEach(callbacks => callbacks.forEach(refresh => refresh()));
  const cleanup: (() => void)[] = [];
  /** Linear sums in units of the control's scale, and octave sums for unranged links into octave controls. */
  const inlets = new Map<string, Map<string, { item: InterfaceItem; sum: number; octaves: number; previous?: number; previousOctaves?: number }>>();
  const oscillators = new Map<string, NonNullable<ReturnType<typeof nativeLfo>>>();
  /** Per source module, the distinct Assign route phases its oscillator renders as extra outputs (#444) */
  const routeShifts = new Map<string, number[]>();
  for (const link of sound.links) {
    const turns = routePhase(link);
    const from = turns && "item" in link.from ? resolveSoundPort(link.from, sound.compounds) : undefined;
    if (!from) continue;
    const shifts = routeShifts.get(from.at) ?? [];
    if (!shifts.includes(turns)) shifts.push(turns);
    routeShifts.set(from.at, shifts);
  }
  const nativeRoutes = new Map<string, { at: string; item: string; routes: NativeRoute[] }>();
  const updateNative: (() => void)[] = [];
  /** Each control wire adds its mapped source into its destination's inlet sum; `value` replaces the source reading. */
  const controls: Array<{ from: string; item: string; to: string; sample(value?: number): void }> = [];
  const selectors: (() => void)[] = [];
  const activePresets = new Map<string, SoundPresetRef | null>();
  let presetSound = sound;
  let presetDocuments = options.presets ?? [];
  const meters = new Map<AudioNode, AnalyserNode>();
  const spatialUpdates = new Map<string, () => void>();
  const meterLifetime = new AbortController();
  const ownedOccurrences = new Set<OwnedScheduledBeat>();
  const retireOwned = () => { for (const beat of ownedOccurrences) beat.retire(); };
  const onset = (at: string, item: string) => {
    let latest = live.get(at)?.fired[item];
    for (const read of onsetReaders.get(at)?.get(item) ?? []) {
      const frame = read();
      if (frame === undefined) continue;
      const time = frame / context.sampleRate;
      if (latest === undefined || time > latest) latest = time;
    }
    return latest;
  };
  const scheduleEvent = options.scheduleEvent && ((event: string, frame: number, payload?: unknown) => {
    if (held || disposed) return;
    let delivered = false;
    let cancel: OwnedScheduledBeat | undefined;
    cancel = options.scheduleEvent!(event, frame, payload, () => {
      delivered = true;
      if (cancel) ownedOccurrences.delete(cancel);
    });
    const beat = cancel;
    if (!delivered) ownedOccurrences.add(beat);
    return beat;
  });
  let held = false;
  let muted = false;
  let disposed = false;
  /** Raised by a hold, a mute and the disposal: a delivery admitted before it never starts a late voice (#438) */
  let epoch = 0;
  const liveness = (authority?: () => boolean) => {
    const admitted = epoch;
    return () => !disposed && admitted === epoch && (!authority || authority());
  };
  const recallPreset = (at: string, pin: SoundPresetRef | null) => {
    if (disposed) return;
    const docs = [...presetDocuments, ...presetSound.presets ?? []];
    const { settings, diagnostics } = resolveSoundPreset(presetSound, at, pin, docs);
    const targets = settings.map(({ port, value }) => {
      const module = modules.get(port.at);
      const inlet = inlets.get(port.at)?.get(port.item);
      if (!module || !inlet) throw new Error(`${at}: unavailable sound control ${port.at}.${port.item}.`);
      return { module, inlet, item: port.item, value };
    });
    for (const { module, inlet, item, value } of targets) {
      module.settings[item] = value;
      const live = modulatedValue(inlet.item, value, inlet.previous ?? 0, inlet.previousOctaves ?? 0);
      module.live.values[item] = inlet.item.integer ? Math.round(live) : live;
    }
    activePresets.set(at, pin);
    for (const problem of diagnostics) options.presetDiagnostic?.(problem);
  };
  const tryRecall = (at: string, pin: SoundPresetRef | null) => {
    try { recallPreset(at, pin); }
    catch (error) { options.presetDiagnostic?.(error instanceof Error ? error.message : String(error)); }
  };
  const sessionOutput = context.createGain();
  cleanup.push(() => sessionOutput.disconnect());
  const sceneLevel = options.page ? context.createGain() : undefined;
  if (sceneLevel) cleanup.push(() => sceneLevel.disconnect());
  const hold = () => {
    if (held || disposed) return;
    held = true;
    epoch++;
    oscillators.forEach(osc => osc.hold(true));
    retireOwned();
    refreshAll();
    smooth(sessionOutput.gain, 0, context);
    for (const module of modules.values()) module.runtime.hold?.();
    for (const update of spatialUpdates.values()) update();
  };
  const resume = () => {
    if (!held || disposed) return;
    held = false;
    oscillators.forEach(osc => osc.hold(false));
    refreshAll();
    smooth(sessionOutput.gain, muted ? 0 : 1, context);
    for (const update of spatialUpdates.values()) update();
    for (const module of modules.values()) module.runtime.resume?.();
  };
  const dispatchEvent = (at: string, item: string, whileHeld = false, authority?: () => boolean) => {
    if (disposed) return;
    if (at === "page" && item === "hold") { hold(); return; }
    if (at === "page" && item === "resume") { resume(); return; }
    const module = modules.get(at);
    if ((held && !whileHeld) || module?.spec.interface[item]?.signal !== "event") return;
    module.live.fired[item] = context.currentTime;
    spatialUpdates.get(at)?.();
    if (item === "retrigger") oscillators.get(at)?.retrigger(Math.round(context.currentTime * context.sampleRate));
    module.runtime.fire?.(item, liveness(authority));
    if (item === "reverse") futureVoices.get(at)?.forEach(refresh => refresh());
  };
  /** Apply the inlet sums sampled since the last settle to a module's live values. */
  const settle = (at: string) => {
    const module = modules.get(at);
    if (!module) return;
    for (const [name, inlet] of inlets.get(at) ?? []) {
      const base = module.settings[name];
      const fallback = inlet.item.defaultFrom
        ? module.live.values[inlet.item.defaultFrom] : inlet.item.default ?? 0;
      module.live.values[name] = modulatedValue(inlet.item, typeof base === "number" ? base : fallback, inlet.sum, inlet.octaves);
      if (inlet.item.integer) module.live.values[name] = Math.round(module.live.values[name]);
      inlet.previous = inlet.sum;
      inlet.previousOctaves = inlet.octaves;
      inlet.sum = 0;
      inlet.octaves = 0;
      if (sceneLevel && at === "master" && name === "gain") smooth(sceneLevel.gain, module.live.values[name], context);
    }
  };
  /** Re-evaluate the wires into these modules now, with projected source readings where given. */
  const evaluate = (members: ReadonlySet<string>, projected?: ReadonlyMap<string, Readonly<Record<string, number>>>) => {
    for (const wire of controls) if (members.has(wire.to)) wire.sample(projected?.get(wire.from)?.[wire.item]);
    for (const at of members) settle(at);
  };
  type Leaf = { at: string; item: string; runtime: Runtime };
  type Fanout = { sources: Leaf[]; rest: Leaf[]; primary: Leaf; members: ReadonlySet<string> };
  /** The leaves a public event inlet fires in donor onset order (#472): modulation sources (an LFO reset), the
   * placement's modulation evaluated in that phase, the other targets (a filter envelope), and the resolved inlet. */
  const fanout = (port: SoundPort): Fanout | undefined => {
    const leaf = (at: string, item: string): Leaf | undefined => {
      const module = modules.get(at), spec = module?.spec.interface[item];
      return module && spec?.signal === "event" && spec.direction !== "out" ? { at, item, runtime: module.runtime } : undefined;
    };
    const end = resolveSoundPort(port, sound.compounds);
    const primary = end && leaf(end.at, end.item);
    if (!primary) return;
    const group = sound.compounds && Object.prototype.hasOwnProperty.call(sound.compounds, port.at) ? sound.compounds[port.at] : undefined;
    const listed = group?.instrument?.triggerTargets?.[port.item] ?? [];
    const leaves = listed.flatMap(target => {
      const found = leaf(target.at, target.item);
      return found && !(found.at === primary.at && found.item === primary.item) ? [found] : [];
    });
    const members = new Set<string>();
    const collect = (id: string) => {
      if (members.has(id)) return;
      members.add(id);
      sound.compounds?.[id]?.members.forEach(collect);
    };
    if (leaves.length) collect(port.at);
    const source = (target: Leaf) => Object.values(modules.get(target.at)!.spec.interface)
      .some(item => item.signal === "control" && item.direction === "out");
    return { sources: leaves.filter(source), rest: leaves.filter(target => !source(target)), primary, members };
  };
  const fireFan = (plan: Fanout, whileHeld = false, authority?: () => boolean) => {
    for (const leaf of plan.sources) dispatchEvent(leaf.at, leaf.item, whileHeld, authority);
    if (plan.sources.length && !disposed && (!held || whileHeld)) evaluate(plan.members);
    for (const leaf of [...plan.rest, plan.primary]) dispatchEvent(leaf.at, leaf.item, whileHeld, authority);
  };
  /** Can this leaf prepare a scheduled edge (#450's `trigger`, #440's other timed inlets)? */
  const preparable = (leaf: Leaf) => leaf.item === "trigger" ? !!leaf.runtime.prepareTrigger : !!leaf.runtime.prepareEvent;
  /** The leaf's own handle; a retrigger also resets the host's audio-rate oscillator on the same frame (#440). */
  const prepareLeaf = (leaf: Leaf, frame: number, payload?: unknown): PreparedSound | undefined => {
    if (leaf.item === "trigger") return leaf.runtime.prepareTrigger!(frame, payload);
    const handle = leaf.runtime.prepareEvent!(leaf.item, frame, payload);
    const native = leaf.item === "retrigger" && handle ? oscillators.get(leaf.at) : undefined;
    if (!native || !handle) return handle;
    native.retrigger(frame);
    return { ...handle, get active() { return handle.active; }, cancel(effectiveFrame) {
      handle.cancel(effectiveFrame);
      if (effectiveFrame <= frame) native.cancelRetrigger(frame);
    } };
  };
  /** One prepared handle per occurrence for the whole fan-out. A declined resolved inlet prepares none of it. */
  const prepareFan = (plan: Fanout, frame: number, payload?: unknown): PreparedSound | undefined => {
    if (held || disposed) return;
    const handles: PreparedSound[] = [];
    const projected = new Map<string, Readonly<Record<string, number>>>();
    const snapshot = () => [...plan.members].map(at => ({
      values: modules.get(at) && { ...modules.get(at)!.live.values }, at,
      previous: [...inlets.get(at)?.values() ?? []].map(inlet => [inlet, inlet.previous, inlet.previousOctaves] as const),
    }));
    let saved: ReturnType<typeof snapshot> = [];
    let primary: PreparedSound | undefined;
    try {
      for (const leaf of plan.sources) {
        const handle = prepareLeaf(leaf, frame, payload);
        if (!handle) continue;
        handles.push(handle);
        if (handle.projected) projected.set(leaf.at, handle.projected);
      }
      // Sample the other targets and the voice from the projected phase, then leave the live state as it was.
      saved = projected.size ? snapshot() : [];
      if (projected.size) evaluate(plan.members, projected);
      for (const leaf of plan.rest) {
        const handle = prepareLeaf(leaf, frame, payload);
        if (handle) handles.push(handle);
      }
      primary = prepareLeaf(plan.primary, frame, payload);
    } catch (error) {
      // A leaf that throws prepares none of the occurrence: the handles the earlier leaves gave are taken back (#472)
      for (const handle of handles) handle.cancel(frame);
      throw error;
    } finally {
      for (const { at, values, previous } of saved) {
        if (values) Object.assign(modules.get(at)!.live.values, values);
        for (const [inlet, value, octaves] of previous) { inlet.previous = value; inlet.previousOctaves = octaves; }
      }
    }
    if (!primary) {
      for (const handle of handles) handle.cancel(frame);
      return;
    }
    if (!handles.length) return primary;
    handles.push(primary);
    return {
      get active() { return handles.some(handle => handle.active); },
      cancel(effectiveFrame) { for (const handle of handles) handle.cancel(effectiveFrame); },
    };
  };
  /** `at` may name a placement: its public event inlet fires the whole fan-out. */
  const fire = (at: string, item: string) => {
    const plan = sound.compounds && Object.prototype.hasOwnProperty.call(sound.compounds, at) ? fanout({ at, item }) : undefined;
    if (plan) fireFan(plan);
    else dispatchEvent(at, item);
  };
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    epoch++;
    retireOwned();
    onsetReaders.clear();
    meterLifetime.abort();
    cleanup.reverse().forEach(release => release());
    spatialUpdates.clear();
    modules.clear();
    live.clear();
    channels.clear();
    addresses.clear();
    activePresets.clear();
  };
  try {
    const data = new Map([...Object.entries(sound.modules), ...options.nodes ?? []]);
    if (!data.has("master")) data.set("master", { module: "master" });
    if (options.page) data.set("page", { module: "bus" });
    for (const [id, module] of data) {
      const registration = pluginSoundFactories.get(module.module) ?? registry.get(module.module);
      if (!registration) continue;
      const { spec, factory } = registration;
      const settings = { ...module.values };
      const values = Object.fromEntries(Object.entries(spec.interface)
        .filter(([, item]) => item.signal === "control")
        // An inlet whose default comes from another (an LFO's rate from freq) starts from it, so an audio-rate renderer
        // built before the first tick runs at the authored rate (#440)
        .map(([name, item]) => [name, settings[name] ?? (item.defaultFrom ? settings[item.defaultFrom] ?? spec.interface[item.defaultFrom]?.default : undefined) ?? item.default ?? 0])) as Record<string, number>;
      const state = { values, fired: {} };
      const pin = module.src && options.impulsePins?.get(module.src);
      const load = options.loadImpulse;
      const impulse = pin && load ? (length: number) => load(pin, length) : undefined;
      const file = module.src ?? settings.sample;
      const sampleSource = module.levels?.length && typeof file === "string"
        ? () => options.selectSample?.(file, module.levels) ?? file : undefined;
      // Older providers ask for their authored URL. Resolve their request with the same quality policy.
      const sample = (url: string) => options.sample(url === file && sampleSource ? sampleSource() : url);
      const spatial = spec.spatial === true && options.nodes?.has(id) ? options.spatialHost?.(id) : undefined;
      const factoryOptions = { context, id, scheduleEvent, src: module.src, sampleSource, settings, live: state, sample, impulse,
        selectedVideo: () => module.videoPlacement && options.selectedVideo?.(module.videoPlacement), video: () => options.video?.(id),
        ...(spatial && { spatial }) };
      const channel = factory === builtins.bus ? builtins.bus(factoryOptions) : undefined;
      const runtime = channel ?? (factory === builtins.master ? builtins.master(factoryOptions, {
        scene: !!sceneLevel, experience: !!options.busScope && options.busScope.sceneId === undefined, limiter: options.masterLimiter,
      }) : factory(factoryOptions));
      if (sceneLevel && id === "master") sceneLevel.gain.value = state.values.gain ?? 1;
      cleanup.push(() => runtime.dispose());
      if (channel) {
        const address = busAddress(busScope, options.busIdentities?.get(id) ?? id);
        if (channels.has(address)) throw new Error(`Duplicate sound bus address: ${address}`);
        channels.set(address, { channel, settings });
        addresses.set(id, address);
      } else {
        addresses.set(id, Symbol(id));
      }
      if (runtime.oscillatorOutlet) {
        const osc = nativeLfo(context, settings, state, routeShifts.get(id));
        if (osc) { oscillators.set(id, osc); cleanup.push(osc.dispose); }
      }
      modules.set(id, { spec, runtime, live: state, settings });
      live.set(id, state);
      inlets.set(id, new Map(Object.entries(spec.interface)
        .filter(([, item]) => item.signal === "control" && item.direction !== "out")
        .map(([name, item]) => [name, { item, sum: 0, octaves: 0 }])));

    }
    const wired = new Map<string, Set<string>>();
    for (const link of sound.links) {
      const port = resolveSoundPort(link.to, sound.compounds);
      if (!port || !options.parameters?.has(port.at)) continue;
      const items = wired.get(port.at) ?? new Set<string>();
      items.add(port.item);
      wired.set(port.at, items);
    }
    for (const [at, binding] of options.parameters ?? []) {
      if (modules.has(at)) continue;
      const items = Object.entries(binding.items).filter(([name]) => wired.get(at)?.has(name));
      if (!items.length) continue;
      const spec = { description: "Plugin parameters", interface: Object.fromEntries(items) };
      const state: SoundLive = {values:{},fired:{}};
      const runtime: Runtime = {tick:() => binding.update(state.values),dispose() {}};
      modules.set(at,{spec,settings:{},live:state,runtime});
      live.set(at,state);
      inlets.set(at,new Map(items.map(([name,item]) => [name,{item,sum:0,octaves:0}])));
    }
    const finalInput = modules.get("master")!.runtime.input!;
    sessionOutput.connect(sceneLevel ?? finalInput);
    sceneLevel?.connect(finalInput);
    if (!sound.links.some(link => "item" in link.from && link.from.at === "page" &&
      link.from.item === "out" && link.to.at === "master" && link.to.item === "in")) {
      const pageOut = modules.get("page")?.runtime.output;
      if (pageOut) {
        pageOut.connect(sessionOutput);
        routes.push({ from: addresses.get("page")!, to: addresses.get("master")! });
      }
    }
    // A BufferSource offset and duration cannot be altered after start() has been scheduled.
    const wiredOffsets = new Set<string>();
    for (const link of sound.links) {
      const port = resolveSoundPort(link.to, sound.compounds);
      if (port && (port.item === "start" || port.item === "length") && "item" in link.from) wiredOffsets.add(port.at);
    }
    const occupied = new Set<string>();
    const spatialDestinations = new Map<string, Set<AudioNode>>();
    /** Per sampler, the spatial modules it is wired straight into (#478): each takes the sampler's tap, not its output */
    const tapConsumers = new Map<string, Set<(tap: SpatialAudioTap) => void>>();
    for (const link of sound.links) {
      const from = "item" in link.from ? resolveSoundPort(link.from,sound.compounds) : link.from;
      if (link.to.item === PRESET_INLET && sound.compounds?.[link.to.at]?.instrument) {
        if (!from || "event" in from || occupied.has(link.to.at)) continue;
        const source = modules.get(from.at);
        const outlet = source?.spec.interface[from.item];
        if (!source || outlet?.signal !== "control" || outlet.direction !== "out") continue;
        occupied.add(link.to.at);
        const map = controlMapping(link, outlet, { signal: "control", min: 0, max: 1 }, false);
        let last: number | undefined;
        selectors.push(() => {
          const slot = Math.round(map(source.live.values[from.item]));
          if (slot === last) return;
          last = slot;
          const at = link.to.at;
          const pin = slot === 0 ? null : presetSound.compounds?.[at]?.instrument?.presetChoices?.[slot - 1];
          if (pin === undefined || (slot !== 0 && pin === null)) {
            options.presetDiagnostic?.(`${at}: no preset in slot ${slot}.`);
            return;
          }
          tryRecall(at, pin);
        });
        continue;
      }
      const to = resolveSoundPort(link.to,sound.compounds);
      if (!from || !to) continue;
      const target = modules.get(to.at);
      const inlet = target?.spec.interface[to.item];
      if (!target || !inlet || inlet.direction === "out") continue;
      const key = JSON.stringify([to.at, to.item]);
      if (inlet.accepts === "one" && occupied.has(key)) continue;
      if ("event" in from) {
        if (inlet.signal !== "event") continue;
        const plan = fanout(link.to)!;
        const leaves = [...plan.sources, ...plan.rest, plan.primary];
        const liveOffset = wiredOffsets.has(to.at) && to.item === "trigger" && target.runtime.prepareTrigger;
        if (liveOffset) console.warn("[sound] Scheduled trigger at " + to.at + " uses ordinary delivery because wired start or length must be sampled at onset.");
        // Every leaf of a fan-out prepares its own onset, or the occurrence takes ordinary delivery.
        const prepare = !liveOffset && leaves.every(preparable)
          ? (frame: number, payload?: unknown) => prepareFan(plan, frame, payload)
          : undefined;
        const stop = options.listen?.(from, () => fireFan(plan), prepare, frame => {
          const time = frame / context.sampleRate;
          for (const leaf of leaves) {
            const state = modules.get(leaf.at)!.live;
            if (time > (state.fired[leaf.item] ?? -Infinity)) state.fired[leaf.item] = time;
          }
        }, to);
        const rendered = stop?.renderedFrame;
        if (rendered) for (const leaf of leaves) {
          const items = onsetReaders.get(leaf.at) ?? new Map<string, Array<() => number | undefined>>();
          const readers = items.get(leaf.item) ?? [];
          readers.push(rendered);
          items.set(leaf.item, readers);
          onsetReaders.set(leaf.at, items);
        }
        if (stop) cleanup.push(stop);
        const refresh = stop?.refresh;
        if (refresh) for (const leaf of leaves) {
          const callbacks = futureVoices.get(leaf.at) ?? new Set();
          callbacks.add(refresh);
          futureVoices.set(leaf.at, callbacks);
        }
      } else {
        const source = modules.get(from.at);
        const outlet = source?.spec.interface[from.item];
        if (!source || outlet?.direction !== "out" || outlet.signal !== inlet.signal) continue;
        if (inlet.signal === "audio" && source.runtime.output) {
          const destination = to.at === "master" ? sessionOutput :
            target.runtime.connectInput ? target.runtime.connectInput(to.item) : target.runtime.input;
          if (!destination) continue;
          if (source.runtime.onSpatialTap && options.spatialAudio?.has(from.at)) {
            const destinations = spatialDestinations.get(from.at) ?? new Set<AudioNode>();
            destinations.add(destination);
            spatialDestinations.set(from.at, destinations);
          } else if (source.runtime.onSpatialTap && target.runtime.connectSpatialTap && destination === target.runtime.input) {
            const consumers = tapConsumers.get(from.at) ?? new Set<(tap: SpatialAudioTap) => void>();
            consumers.add(target.runtime.connectSpatialTap);
            tapConsumers.set(from.at, consumers);
          } else {
            source.runtime.output.connect(destination);
          }
          routes.push({ from: addresses.get(from.at)!, to: addresses.get(to.at)! });
        }
        if (inlet.signal === "control") {
          const group = nativeRoutes.get(key) ?? { at: to.at, item: to.item, routes: [] };
          const turns = routePhase(link);
          const native = from.item === source.runtime.oscillatorOutlet ? oscillators.get(from.at) : undefined;
          group.routes.push({ link, source: outlet, bipolar: source.spec === SOUND_MODULES.lfo || source.spec === SOUND_MODULES.stick,
            node: native?.node, output: native?.output(turns) });
          nativeRoutes.set(key, group);
          const dest = inlets.get(to.at)!.get(to.item)!;
          const map = controlMapping(link, outlet, inlet, source.spec === SOUND_MODULES.lfo || source.spec === SOUND_MODULES.stick);
          const oscillator = from.item === source.runtime.oscillatorOutlet ? oscillators.get(from.at) : undefined;
          const octaves = octaveLink(link, inlet);
          // A phase-shifted Assign route samples its own point of the oscillator; a random wave its current value (#444)
          const shifted = turns && from.item === source.runtime.oscillatorOutlet ? source.runtime.shifted : undefined;
          controls.push({ from: from.at, item: from.item, to: to.at, sample: value => {
            const mapped = map(shifted ? shifted(turns) : value ?? oscillator?.randomValue() ??
              source.runtime.controlValue?.(from.item, Math.round(context.currentTime * context.sampleRate)) ?? source.live.values[from.item]);
            if (octaves) dest.octaves += mapped; else dest.sum += mapped;
          } });
        }
      }
      occupied.add(key);
    }
    const tapListeners = new Map<string, ((tap: SpatialAudioTap) => void)[]>();
    for (const [at, consumers] of tapConsumers) tapListeners.set(at, [tap => { for (const consume of consumers) consume(tap); }]);
    for (const [at, destinations] of spatialDestinations) {
      const route = options.spatialAudio!.get(at)!;
      let renderer: ISpatialAudioRenderer | undefined;
      const connected: AudioNode[] = [];
      const release = () => {
        const active = renderer;
        if (!active) return;
        renderer = undefined;
        spatialUpdates.delete(at);
        try {
          for (const destination of connected) active.output.disconnect(destination);
        } finally {
          active.dispose();
        }
      };
      cleanup.push(release);
      const source = modules.get(at)!.runtime;
      const listeners = tapListeners.get(at) ?? [];
      tapListeners.set(at, listeners);
      listeners.push(tap => {
        if (disposed || renderer) return;
        const active = route.createRenderer(context, tap, source.output!);
        renderer = active;
        const update = () => active.updatePoses(route.readPoses());
        try {
          update();
          for (const destination of destinations) {
            active.output.connect(destination);
            connected.push(destination);
          }
          spatialUpdates.set(at, update);
        } catch (error) {
          release();
          throw error;
        }
      });
    }
    // One tap request per sampler: its host route (the Claw proof) and every spatial module it feeds share it
    for (const [at, listeners] of tapListeners) {
      modules.get(at)!.runtime.onSpatialTap!(tap => {
        if (disposed) return;
        for (const listen of listeners) listen(tap);
      });
    }
    for (const send of options.busSends ?? []) {
      const source = channels.get(send.from)?.channel;
      const target = channels.get(send.to)?.channel;
      if (!source || !target) {
        unresolvedBusSends.push(send);
        continue;
      }
      cleanup.push(source.connectSend(send.tap, target.input, send.amount));
      if (send.amount > 0) routes.push(send);
    }
    updateBusEligibility(true);
    for (const {at, item, routes: cables} of nativeRoutes.values()) {
      if (cables.some(route => !route.node)) continue;
      const module = modules.get(at)!;
      const param = module.runtime.modulationParam?.(item);
      if (!param) continue;
      const target = module.spec.interface[item];
      const base = () => Number(module.settings[item] ?? target.default ?? 0);
      const inlet = nativeInlet(context, target, param, cables, base());
      if (inlet) { cleanup.push(inlet.dispose); updateNative.push(() => inlet.tune(base())); }
    }
    for (const [at, group] of Object.entries(sound.compounds ?? {})) {
      if (group.instrument) tryRecall(at, group.instrument.preset ?? null);
    }
  } catch (error) {
    dispose();
    throw error;
  }
  return {
    live, activePresets, hold, resume, fire, dispose, onset, recallPreset,
    unresolvedBusSends,
    busAddress(at) {
      const address = addresses.get(at);
      return typeof address === "string" ? address : undefined;
    },
    busEligible: address => channels.has(address) ? eligibility.get(address) : undefined,
    async observeBusPeaks(address, windowFrames) {
      const source = channels.get(address)?.channel.output;
      if (source) return observeStereoPeaks(source, windowFrames, meterLifetime.signal);
    },
    async observeOutputPeaks(windowFrames) {
      const source = masterOutputNode(context);
      if (source) return observeStereoPeaks(source, windowFrames, meterLifetime.signal);
    },
    direct(at, op, address, authority) {
      if (disposed) throw new Error(`${op} ${address}: graph retired`);
      const port = transportInlet({
        provider: id => modules.get(id)?.spec, compounds: sound.compounds, compoundTransport: options.compoundTransport,
      }, at, op, address);
      if (!modules.get(port.at)?.runtime.fire) throw new Error(`${op} ${address}: ${port.at} has no runtime event handler`);
      if (op === "play" && (held || muted || context.state !== "running")) throw new Error(`${op} ${address}: audio unavailable`);
      if (options.nodes?.has(port.at) && Object.prototype.hasOwnProperty.call(sound.modules, port.at))
        throw new Error(`${op} ${address}: ambiguous module and placement at ${port.at}`);
      const declared = sound.compounds && Object.prototype.hasOwnProperty.call(sound.compounds, at)
        ? (options.compoundTransport ?? instrumentTransport(sound.compounds)).get(at)?.[op] : undefined;
      const plan = declared ? fanout({ at, item: declared }) : undefined;
      // The authority rides with the resolved leaf into its pending play: the sampler checks it again after its decode
      if (plan) fireFan(plan, op === "stop", authority);
      else dispatchEvent(port.at, port.item, op === "stop", authority);
    },
    syncPresets(next, documents = []) {
      const previous = presetSound;
      presetSound = next;
      presetDocuments = documents;
      for (const [at, group] of Object.entries(next.compounds ?? {})) {
        const binding = group.instrument;
        if (!binding) continue;
        const old = previous.compounds?.[at]?.instrument;
        const before = old?.preset ? soundPresetKey(old.preset) : null;
        const after = binding.preset ? soundPresetKey(binding.preset) : null;
        if (before !== after || old?.revision !== binding.revision) tryRecall(at, binding.preset ?? null);
      }
    },
    read(at, item, samples) {
      const module = modules.get(at);
      if (!module) return;
      const spec = module.spec.interface[item];
      if (!spec) return module.runtime.read?.(item);
      if (spec.signal === "event") {
        const time = onset(at, item);
        return time === undefined ? 0 : Math.max(0, 1 - (context.currentTime - time) * 5);
      }
      if (item === module.runtime.oscillatorOutlet) {
        const random = oscillators.get(at)?.randomValue();
        if (random !== undefined) return random;
      }
      if (!samples || spec.signal !== "audio") {
        return module.runtime.controlValue?.(item, Math.round(context.currentTime * context.sampleRate)) ?? module.live.values[item];
      }
      const node = spec.direction === "out" ? module.runtime.output : module.runtime.inputs?.[item] ?? module.runtime.input;
      if (!node) return;
      let meter = meters.get(node);
      if (!meter) {
        meter = context.createAnalyser();
        meter.fftSize = 256;
        node.connect(meter);
        meters.set(node, meter);
        const tap = meter;
        cleanup.push(() => { node.disconnect(tap); tap.disconnect(); });
      }
      meter.getFloatTimeDomainData(samples);
      let peak = 0;
      for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
      return peak;
    },
    base(at, item) {
      const module = modules.get(at);
      const value = module?.settings[item] ?? module?.spec.interface[item]?.default;
      return typeof value === "number" ? value : undefined;
    },
    tune(at, values, removed) {
      const module = modules.get(at);
      if (!module) return;
      const { mute, solo } = module.settings;
      for (const key of removed ?? []) delete module.settings[key];
      Object.assign(module.settings, values);
      if (module.spec === SOUND_MODULES.bus && (mute !== module.settings.mute || solo !== module.settings.solo)) {
        updateBusEligibility();
      }
      for (const [name, inlet] of inlets.get(at) ?? []) {
        if (!(name in values) && !removed?.includes(name)) continue;
        const value = module.settings[name] ?? inlet.item.default;
        if (typeof value === "number") module.live.values[name] = modulatedValue(inlet.item, value, 0);
      }
      oscillators.get(at)?.tick();
      futureVoices.get(at)?.forEach(refresh => refresh());
    },
    mute(next) {
      if (disposed || next === muted) return;
      muted = next;
      if (muted) epoch++;
      if (!held) smooth(sessionOutput.gain, muted ? 0 : 1, context);
    },
    tick(dt) {
      if (disposed || context.state !== "running") return;
      for (const update of spatialUpdates.values()) update();
      if (held) return;
      updateNative.forEach(update => update());
      // Snapshot every source before updating modules, including cyclic patches.
      for (const wire of controls) wire.sample();
      for (const select of selectors) select();
      for (const [at, module] of modules) {
        settle(at);
        module.runtime.tick?.(dt);
        const oscillator = oscillators.get(at);
        oscillator?.tick();
        const random = oscillator?.randomValue();
        if (random !== undefined && module.runtime.oscillatorOutlet) module.live.values[module.runtime.oscillatorOutlet] = random;
      }
    },
  };
}
