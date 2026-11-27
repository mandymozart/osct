import {
  SOUND_MODULES, resolveSoundPort, type InterfaceItem, type SoundData, type SoundEvent, type SoundModuleData, type SoundModuleSpec,
} from "@shared/types/sound";

import type { Runtime, Factory, Values, SoundLive, ScheduledBeat } from "./runtime";
import { builtins, masters } from "./modules";
import { controlMapping, modulatedValue } from "./control-mapping";
export { inletValue } from "./control-mapping";
import { nativeInlet, nativeLfo, type NativeRoute } from "./modulation";
import { smooth } from "./parameters";
export type { SoundLive } from "./runtime";
export { lfoWave } from "./modules";

export const pluginSoundFactories = new Map<string, { owner: string; spec: SoundModuleSpec; factory: Factory }>();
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

export type WireListener = (() => void) & { refresh?: () => void };

export interface SoundOptions {
  context: AudioContext;
  scheduleEvent?: (event: string, frame: number, payload: unknown, delivered: () => void) => ScheduledBeat;
  parameters?: ReadonlyMap<string, SoundParameterBinding>;
  nodes?: ReadonlyMap<string, SoundModuleData>;
  video?: (id: string) => HTMLVideoElement | undefined;
  sample: (url: string) => Promise<AudioBuffer>;
  listen?: (event: SoundEvent, fire: () => void, prepare?: Runtime["prepareTrigger"], sounded?: (frame: number) => void) => WireListener;
  page?: boolean;
}

export interface SoundInstance {
  readonly live: ReadonlyMap<string, SoundLive>;
  tick(dt: number): void;
  read(at: string, item: string, samples?: Float32Array<ArrayBuffer>): number | undefined;
  base(at: string, item: string): number | undefined;
  tune(at: string, values: Values, removed?: string[]): void;
  fire(at: string, item: string): void;
  hold(): void;
  resume(): void;
  mute(muted: boolean): void;
  dispose(): void;
}

export function applySound(sound: SoundData, options: SoundOptions): SoundInstance {
  const { context } = options;
  const modules = new Map<string, { spec: SoundModuleSpec; runtime: Runtime; settings: Values; live: SoundLive }>();
  const live = new Map<string, SoundLive>();
  const futureVoices = new Map<string, Set<() => void>>();
  const refreshAll = () => futureVoices.forEach(callbacks => callbacks.forEach(refresh => refresh()));
  const cleanup: (() => void)[] = [];
  const inlets = new Map<string, Map<string, { item: InterfaceItem; sum: number }>>();
  const oscillators = new Map<string, NonNullable<ReturnType<typeof nativeLfo>>>();
  const routes = new Map<string, { at: string; item: string; routes: NativeRoute[] }>();
  const updateNative: (() => void)[] = [];
  const controls: (() => void)[] = [];
  const meters = new Map<AudioNode, AnalyserNode>();
  const ownedOccurrences = new Set<() => void>();
  const cancelOwned = () => { for (const cancel of ownedOccurrences) cancel(); ownedOccurrences.clear(); };
  cleanup.push(cancelOwned);
  const scheduleEvent = options.scheduleEvent && ((event: string, frame: number, payload?: unknown) => {
    if (held || disposed) return;
    let delivered = false;
    let cancel: ScheduledBeat | undefined;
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
  const sessionOutput = context.createGain();
  cleanup.push(() => sessionOutput.disconnect());
  const hold = () => {
    if (held || disposed) return;
    held = true;
    oscillators.forEach(osc => osc.hold(true));
    cancelOwned();
    refreshAll();
    smooth(sessionOutput.gain, 0, context);
    for (const module of modules.values()) module.runtime.hold?.();
  };
  const resume = () => {
    if (!held || disposed) return;
    held = false;
    oscillators.forEach(osc => osc.hold(false));
    refreshAll();
    smooth(sessionOutput.gain, muted ? 0 : 1, context);
    for (const module of modules.values()) module.runtime.resume?.();
  };
  const fire = (at: string, item: string) => {
    if (disposed) return;
    if (at === "page" && item === "hold") { hold(); return; }
    if (at === "page" && item === "resume") { resume(); return; }
    const module = modules.get(at);
    if (held || module?.spec.interface[item]?.signal !== "event") return;
    module.live.fired[item] = context.currentTime;
    module.runtime.fire?.(item);
    if (item === "reverse") futureVoices.get(at)?.forEach(refresh => refresh());
  };
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    cleanup.reverse().forEach(release => release());
    modules.clear();
    live.clear();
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
        .map(([name, item]) => [name, settings[name] ?? item.default ?? 0])) as Record<string, number>;
      const state = { values, fired: {} };
      const runtime = factory({ context, id, scheduleEvent, src: module.src, settings, live: state, sample: options.sample, video: () => options.video?.(id) });
      cleanup.push(() => runtime.dispose());
      if (runtime.oscillatorOutlet) {
        const osc = nativeLfo(context, settings, state);
        if (osc) { oscillators.set(id, osc); cleanup.push(osc.dispose); }
      }
      modules.set(id, { spec, runtime, live: state, settings });
      live.set(id, state);
      inlets.set(id, new Map(Object.entries(spec.interface)
        .filter(([, item]) => item.signal === "control" && item.direction !== "out")
        .map(([name, item]) => [name, { item, sum: 0 }])));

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
      inlets.set(at,new Map(items.map(([name,item]) => [name,{item,sum:0}])));
    }
    sessionOutput.connect(modules.get("master")!.runtime.input!);
    if (!sound.links.some(link => "item" in link.from && link.from.at === "page" &&
      link.from.item === "out" && link.to.at === "master" && link.to.item === "in")) {
      modules.get("page")?.runtime.output?.connect(sessionOutput);
    }
    // A BufferSource offset and duration cannot be altered after start() has been scheduled.
    const wiredOffsets = new Set<string>();
    for (const link of sound.links) {
      const port = resolveSoundPort(link.to, sound.compounds);
      if (port && (port.item === "start" || port.item === "length") && "item" in link.from) wiredOffsets.add(port.at);
    }
    const occupied = new Set<string>();
    for (const link of sound.links) {
      const to = resolveSoundPort(link.to,sound.compounds);
      const from = "item" in link.from ? resolveSoundPort(link.from,sound.compounds) : link.from;
      if (!from || !to) continue;
      const target = modules.get(to.at);
      const inlet = target?.spec.interface[to.item];
      if (!target || !inlet || inlet.direction === "out") continue;
      const key = JSON.stringify([to.at, to.item]);
      if (inlet.accepts === "one" && occupied.has(key)) continue;
      if ("event" in from) {
        if (inlet.signal !== "event") continue;
        const liveOffset = wiredOffsets.has(to.at) && to.item === "trigger" && target.runtime.prepareTrigger;
        if (liveOffset) console.warn("[sound] Scheduled trigger at " + to.at + " uses ordinary delivery because wired start or length must be sampled at onset.");
        const prepare = !liveOffset && to.item === "trigger" && target.runtime.prepareTrigger
          ? (frame: number, payload?: unknown) => held || muted || disposed ? undefined : target.runtime.prepareTrigger!(frame, payload)
          : undefined;
        const stop = options.listen?.(from, () => fire(to.at, to.item), prepare, frame => { target.live.fired[to.item] = frame / context.sampleRate; });
        if (stop) cleanup.push(stop);
        if (stop?.refresh) {
          const callbacks = futureVoices.get(to.at) ?? new Set();
          callbacks.add(stop.refresh);
          futureVoices.set(to.at, callbacks);
        }
      } else {
        const source = modules.get(from.at);
        const outlet = source?.spec.interface[from.item];
        if (!source || outlet?.direction !== "out" || outlet.signal !== inlet.signal) continue;
        if (inlet.signal === "audio" && source.runtime.output && target.runtime.input) {
          source.runtime.output.connect(to.at === "master" ? sessionOutput : target.runtime.input);
        }
        if (inlet.signal === "control") {
          const group = routes.get(key) ?? { at: to.at, item: to.item, routes: [] };
          group.routes.push({ link, source: outlet, bipolar: source.spec === SOUND_MODULES.lfo || source.spec === SOUND_MODULES.stick,
            node: from.item === source.runtime.oscillatorOutlet ? oscillators.get(from.at)?.node : undefined });
          routes.set(key, group);
          const dest = inlets.get(to.at)!.get(to.item)!;
          const map = controlMapping(link, outlet, inlet, source.spec === SOUND_MODULES.lfo || source.spec === SOUND_MODULES.stick);
          const oscillator = from.item === source.runtime.oscillatorOutlet ? oscillators.get(from.at) : undefined;
          controls.push(() => { dest.sum += map(oscillator?.randomValue() ?? source.live.values[from.item]); });
        }
      }
      occupied.add(key);
    }
    for (const {at, item, routes: cables} of routes.values()) {
      if (cables.some(route => !route.node)) continue;
      const module = modules.get(at)!;
      const param = module.runtime.modulationParam?.(item);
      if (!param) continue;
      const target = module.spec.interface[item];
      const base = () => Number(module.settings[item] ?? target.default ?? 0);
      const inlet = nativeInlet(context, target, param, cables, base());
      if (inlet) { cleanup.push(inlet.dispose); updateNative.push(() => inlet.tune(base())); }
    }
  } catch (error) {
    dispose();
    throw error;
  }
  return {
    live, hold, resume, fire, dispose,
    read(at, item, samples) {
      const module = modules.get(at);
      if (!module) return;
      const spec = module.spec.interface[item];
      if (!spec) return module.runtime.read?.(item);
      if (spec.signal === "event") return module.live.fired[item] === undefined ? 0 :
        Math.max(0, 1 - (context.currentTime - module.live.fired[item]) * 5);
      if (item === module.runtime.oscillatorOutlet) {
        const random = oscillators.get(at)?.randomValue();
        if (random !== undefined) return random;
      }
      if (!samples || spec.signal !== "audio") return module.live.values[item];
      const node = spec.direction === "out" ? module.runtime.output : module.runtime.input;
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
      for (const key of removed ?? []) delete module.settings[key];
      Object.assign(module.settings, values);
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
      refreshAll();
      if (!held) smooth(sessionOutput.gain, muted ? 0 : 1, context);
    },
    tick(dt) {
      if (held || disposed || context.state !== "running") return;
      updateNative.forEach(update => update());
      // Snapshot every source before updating modules, including cyclic patches.
      for (const sampleWire of controls) sampleWire();
      for (const [at, module] of modules) {
        for (const [name, inlet] of inlets.get(at)!) {
          const base = module.settings[name];
          const fallback = inlet.item.defaultFrom
            ? module.live.values[inlet.item.defaultFrom] : inlet.item.default ?? 0;
          module.live.values[name] = modulatedValue(inlet.item, typeof base === "number" ? base : fallback, inlet.sum);
          if (inlet.item.integer) module.live.values[name] = Math.round(module.live.values[name]);
          inlet.sum = 0;
          if (at === "master" && name === "gain") {
            const gain = options.page ? sessionOutput.gain : masters.get(context)?.gain.gain;
            if (gain) smooth(gain, options.page && muted ? 0 : module.live.values[name], context);
          }
        }
        module.runtime.tick?.(dt);
        const oscillator = oscillators.get(at);
        oscillator?.tick();
        const random = oscillator?.randomValue();
        if (random !== undefined && module.runtime.oscillatorOutlet) module.live.values[module.runtime.oscillatorOutlet] = random;
      }
    },
  };
}
