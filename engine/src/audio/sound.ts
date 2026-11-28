import {
  SOUND_MODULES, resolveSoundPort, type InterfaceItem, type SoundData, type SoundEvent, type SoundModuleData, type SoundModuleSpec,
} from "@shared/types/sound";

import type { Runtime, Factory, Values, SoundLive } from "./runtime";
import { builtins, masters } from "./modules";
import { controlMapping, modulatedValue } from "./control-mapping";
import { resolveSoundPreset } from "@shared/types/resolve-sound-preset";
import { PRESET_INLET, soundPresetKey } from "@shared/types/sound-presets";
import type { SoundPresetDocument, SoundPresetRef } from "@shared/types/sound-presets";
export { inletValue } from "./control-mapping";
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

export interface SoundOptions {
  context: AudioContext;
  parameters?: ReadonlyMap<string, SoundParameterBinding>;
  nodes?: ReadonlyMap<string, SoundModuleData>;
  video?: (id: string) => HTMLVideoElement | undefined;
  sample: (url: string) => Promise<AudioBuffer>;
  listen?: (event: SoundEvent, fire: () => void) => () => void;
  page?: boolean;
  presets?: readonly SoundPresetDocument[];
  presetDiagnostic?: (message: string) => void;
}

export interface SoundInstance {
  readonly live: ReadonlyMap<string, SoundLive>;
  readonly activePresets: ReadonlyMap<string, SoundPresetRef | null>;
  tick(dt: number): void;
  read(at: string, item: string, samples?: Float32Array<ArrayBuffer>): number | undefined;
  base(at: string, item: string): number | undefined;
  tune(at: string, values: Values, removed?: string[]): void;
  recallPreset(at: string, pin: SoundPresetRef | null): void;
  syncPresets(sound: SoundData, documents?: readonly SoundPresetDocument[]): void;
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
  const cleanup: (() => void)[] = [];
  const inlets = new Map<string, Map<string, { item: InterfaceItem; sum: number; previous?: number }>>();
  const controls: (() => void)[] = [];
  const selectors: (() => void)[] = [];
  const activePresets = new Map<string, SoundPresetRef | null>();
  let presetSound = sound;
  let presetDocuments = options.presets ?? [];
  const meters = new Map<AudioNode, AnalyserNode>();
  let held = false;
  let muted = false;
  let disposed = false;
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
      const live = modulatedValue(inlet.item, value, inlet.previous ?? 0);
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
  const hold = () => {
    if (held || disposed) return;
    held = true;
    smooth(sessionOutput.gain, 0, context);
    for (const module of modules.values()) module.runtime.hold?.();
  };
  const resume = () => {
    if (!held || disposed) return;
    held = false;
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
  };
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    cleanup.reverse().forEach(release => release());
    modules.clear();
    live.clear();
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
        .map(([name, item]) => [name, settings[name] ?? item.default ?? 0])) as Record<string, number>;
      const state = { values, fired: {} };
      const runtime = factory({ context, id, src: module.src, settings, live: state, sample: options.sample, video: () => options.video?.(id) });
      cleanup.push(() => runtime.dispose());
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
    const occupied = new Set<string>();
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
        const stop = options.listen?.(from, () => fire(to.at, to.item));
        if (stop) cleanup.push(stop);
      } else {
        const source = modules.get(from.at);
        const outlet = source?.spec.interface[from.item];
        if (!source || outlet?.direction !== "out" || outlet.signal !== inlet.signal) continue;
        if (inlet.signal === "audio" && source.runtime.output && target.runtime.input) {
          source.runtime.output.connect(to.at === "master" ? sessionOutput : target.runtime.input);
        }
        if (inlet.signal === "control") {
          const dest = inlets.get(to.at)!.get(to.item)!;
          const map = controlMapping(link, outlet, inlet, source.spec === SOUND_MODULES.lfo || source.spec === SOUND_MODULES.stick);
          controls.push(() => { dest.sum += map(source.live.values[from.item]); });
        }
      }
      occupied.add(key);
    }
    for (const [at, group] of Object.entries(sound.compounds ?? {})) {
      if (group.instrument) tryRecall(at, group.instrument.preset ?? null);
    }
  } catch (error) {
    dispose();
    throw error;
  }
  return {
    live, activePresets, hold, resume, fire, dispose, recallPreset,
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
      if (spec.signal === "event") return module.live.fired[item] === undefined ? 0 :
        Math.max(0, 1 - (context.currentTime - module.live.fired[item]) * 5);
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
    },
    mute(next) {
      if (disposed || next === muted) return;
      muted = next;
      if (!held) smooth(sessionOutput.gain, muted ? 0 : 1, context);
    },
    tick(dt) {
      if (held || disposed || context.state !== "running") return;
      // Snapshot every source before updating modules, including cyclic patches.
      for (const sampleWire of controls) sampleWire();
      for (const select of selectors) select();
      for (const [at, module] of modules) {
        for (const [name, inlet] of inlets.get(at)!) {
          const base = module.settings[name];
          const fallback = inlet.item.defaultFrom
            ? module.live.values[inlet.item.defaultFrom] : inlet.item.default ?? 0;
          module.live.values[name] = modulatedValue(inlet.item, typeof base === "number" ? base : fallback, inlet.sum);
          if (inlet.item.integer) module.live.values[name] = Math.round(module.live.values[name]);
          inlet.previous = inlet.sum;
          inlet.sum = 0;
          if (at === "master" && name === "gain") {
            const gain = options.page ? sessionOutput.gain : masters.get(context)?.gain.gain;
            if (gain) smooth(gain, options.page && muted ? 0 : module.live.values[name], context);
          }
        }
        module.runtime.tick?.(dt);
      }
    },
  };
}
