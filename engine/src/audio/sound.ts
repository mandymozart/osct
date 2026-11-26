import {
  SOUND_MODULES, type InterfaceItem, type SoundData, type SoundEvent, type SoundModuleData, type SoundModuleSpec,
} from "@shared/types/sound";

type Values = NonNullable<SoundModuleData["values"]>;
export interface SoundLive {
  values: Record<string, number>;
  fired: Record<string, number>;
}

interface Runtime {
  input?: AudioNode;
  output?: AudioNode;
  tick?(dt: number): void;
  fire?(item: string): void;
  hold?(): void;
  resume?(): void;
  dispose(): void;
}

interface ModuleOptions {
  context: AudioContext;
  id: string;
  settings: Values;
  live: SoundLive;
  video?: () => HTMLVideoElement | undefined;
  sample: (url: string) => Promise<AudioBuffer>;
}
type Factory = (options: ModuleOptions) => Runtime;
const registry = new Map<string, { spec: SoundModuleSpec; factory: Factory }>();

export const registerSoundModule = (type: string, spec: SoundModuleSpec, factory: Factory) => {
  if (registry.has(type)) throw new Error(`Duplicate sound module: ${type}`);
  registry.set(type, { spec, factory });
};

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const smooth = (param: AudioParam, value: number, context: AudioContext) =>
  param.setTargetAtTime(value, context.currentTime, .02);

export function inletValue(item: InterfaceItem, base: number, signals: readonly number[]): number {
  const min = item.min ?? 0;
  const max = item.max ?? 1;
  const inputs = item.accepts === "one" ? signals.slice(0, 1) : signals;
  const scale = min < 0 && max > 0 ? Math.max(-min, max) : max - min;
  return clamp(base + inputs.reduce((sum, value) => sum + value, 0) * scale, min, max);
}

export function lfoWave(shape: unknown, phase: number, random: number): number {
  const cycle = ((phase % 1) + 1) % 1;
  switch (shape) {
    case "square": return cycle < .5 ? 1 : -1;
    case "saw": return cycle * 2 - 1;
    case "random": return random;
    default: return Math.sin(cycle * Math.PI * 2);
  }
}

const lfo: Factory = ({ settings, live }) => {
  let phase = 0;
  let random = Math.random() * 2 - 1;
  let cycle = 0;
  return {
    tick(dt) {
      const values = live.values;
      phase += (values.freq + values.rate - SOUND_MODULES.lfo.interface.rate.default!) * dt;
      const current = phase + values.phase;
      if (Math.floor(current) !== cycle) {
        cycle = Math.floor(current);
        random = Math.random() * 2 - 1;
      }
      const polarity = settings.invert === true ? -1 : 1;
      values.out = clamp(lfoWave(settings.wave, current, random) * values.amp * polarity + values.offset, -1, 1);
    },
    dispose() {},
  };
};

const gain: Factory = ({ context, live }) => {
  const node = context.createGain();
  node.gain.value = live.values.gain;
  return {
    input: node, output: node,
    tick: () => smooth(node.gain, live.values.gain, context),
    dispose: () => node.disconnect(),
  };
};

const follower: Factory = ({ context, live }) => {
  const analyser = context.createAnalyser();
  analyser.fftSize = 1024;
  const buffer = new Float32Array(analyser.fftSize);
  return {
    input: analyser,
    tick(dt) {
      analyser.getFloatTimeDomainData(buffer);
      const rms = Math.sqrt(buffer.reduce((sum, sample) => sum + sample * sample, 0) / buffer.length);
      const level = clamp(rms * 4, 0, 1);
      const time = level > live.values.out ? live.values.attack : live.values.release;
      live.values.out += (level - live.values.out) * (1 - Math.exp(-dt / time));
    },
    dispose: () => analyser.disconnect(),
  };
};

const mediaSources = new WeakMap<HTMLVideoElement, { source: MediaElementAudioSourceNode; fallback: GainNode }>();
const video: Factory = ({ context, video }) => {
  const output = context.createGain();
  let element: HTMLVideoElement | undefined;
  const detach = () => {
    const binding = element && mediaSources.get(element);
    if (!binding) return;
    binding.source.disconnect(output);
    binding.fallback.gain.value = 1;
  };
  return {
    output,
    tick() {
      if (context.state !== "running") return;
      const next = video?.();
      if (element === next) return;
      detach();
      element = undefined;
      if (!next) return;
      let binding = mediaSources.get(next);
      if (!binding) {
        const source = context.createMediaElementSource(next);
        const fallback = context.createGain();
        source.connect(fallback);
        fallback.connect(context.destination);
        binding = { source, fallback };
        mediaSources.set(next, binding);
      }
      binding.fallback.gain.value = 0;
      binding.source.connect(output);
      element = next;
    },
    dispose() { detach(); output.disconnect(); },
  };
};

interface Voice {
  buffer: AudioBuffer;
  start: number;
  duration: number;
  position: number;
  node?: AudioBufferSourceNode;
  gain?: GainNode;
}

const sampler: Factory = ({ context, settings, live, sample }) => {
  const output = context.createStereoPanner();
  const voices = new Set<Voice>();
  let buffer: AudioBuffer | undefined;
  let reversed: AudioBuffer | undefined;
  let reverse = false;
  let held = false;
  let disposed = false;
  let triggerPending = false;
  const tails = new Map<AudioBufferSourceNode, GainNode>();
  if (typeof settings.sample === "string") {
    void sample(settings.sample).then(decoded => {
      if (disposed) return;
      buffer = decoded;
      if (triggerPending && !held) {
        triggerPending = false;
        trigger();
      }
    }).catch(error => console.warn("[sound] sample", error));
  }
  const stop = (voice: Voice) => {
    if (!voice.node) return;
    voice.node.onended = null;
    voice.node.stop();
    voice.node.disconnect();
    voice.gain?.disconnect();
    voice.node = undefined;
    voice.gain = undefined;
  };
  const playbackRate = () => Math.pow(2, live.values.pitch / 12);
  const play = (voice: Voice) => {
    const node = context.createBufferSource();
    const gain = context.createGain();
    voice.node = node;
    voice.gain = gain;
    node.buffer = voice.buffer;
    node.playbackRate.value = playbackRate();
    node.connect(gain);
    gain.connect(output);
    node.onended = () => {
      node.disconnect();
      gain.disconnect();
      voices.delete(voice);
    };
    const now = context.currentTime;
    gain.gain.setValueAtTime(0, now);
    gain.gain.setTargetAtTime(live.values.volume, now, live.values.attack / 3);
    node.start(now, voice.start + voice.position, voice.duration - voice.position);
  };
  const trigger = () => {
    if (held || context.state !== "running") return;
    if (!buffer) {
      triggerPending = true;
      return;
    }
    if (reverse && !reversed) {
      reversed = context.createBuffer(buffer.numberOfChannels, buffer.length, buffer.sampleRate);
      for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
        reversed.getChannelData(channel).set(buffer.getChannelData(channel).slice().reverse());
      }
    }
    const source = reverse ? reversed! : buffer;
    const start = Math.min(source.duration - 1 / source.sampleRate, source.duration * live.values.start);
    const duration = Math.min(source.duration - start, live.values.length + live.values.release * playbackRate());
    const voice = { buffer: source, start, duration, position: 0 };
    voices.add(voice);
    play(voice);
  };
  return {
    output,
    fire(item) {
      if (item === "reverse") reverse = !reverse;
      if (item === "trigger") trigger();
    },
    tick(dt) {
      smooth(output.pan, live.values.pan, context);
      const rate = playbackRate();
      for (const voice of voices) {
        voice.position = Math.min(voice.duration, voice.position + dt * rate);
        if (voice.node) smooth(voice.node.playbackRate, rate, context);
        const remaining = (voice.duration - voice.position) / rate;
        if (remaining <= live.values.release && voice.gain) {
          voice.gain.gain.setTargetAtTime(0, context.currentTime, Math.max(.002, live.values.release / 5));
        }
      }
    },
    hold() {
      held = true;
      triggerPending = false;
      for (const voice of voices) {
        const node = voice.node;
        const gain = voice.gain;
        if (!node || !gain) continue;
        voice.node = undefined;
        voice.gain = undefined;
        gain.gain.setTargetAtTime(0, context.currentTime, .012);
        tails.set(node, gain);
        node.onended = () => { node.disconnect(); gain.disconnect(); tails.delete(node); };
        node.stop(context.currentTime + .06);
      }
    },
    resume() {
      held = false;
      for (const voice of voices) {
        if (voice.position < voice.duration) play(voice);
        else voices.delete(voice);
      }
    },
    dispose() {
      disposed = true;
      voices.forEach(stop);
      voices.clear();
      for (const [node, gain] of tails) {
        node.onended = null;
        node.stop();
        node.disconnect();
        gain.disconnect();
      }
      tails.clear();
      output.disconnect();
    },
  };
};

const masters = new WeakMap<AudioContext, { gain: GainNode; limiter: DynamicsCompressorNode; users: number }>();
const master: Factory = ({ context }) => {
  let bus = masters.get(context);
  if (!bus) {
    const gain = context.createGain();
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -1;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    gain.connect(limiter);
    limiter.connect(context.destination);
    bus = { gain, limiter, users: 0 };
    masters.set(context, bus);
  }
  const shared = bus;
  shared.users++;
  return {
    input: shared.gain,

    dispose() {
      if (--shared.users) return;
      shared.gain.disconnect();
      shared.limiter.disconnect();
      masters.delete(context);
    },
  };
};

for (const [type, factory] of Object.entries({ lfo, sampler, video, follower, vca: gain, bus: gain, master })) {
  registerSoundModule(type, SOUND_MODULES[type], factory);
}

export interface SoundOptions {
  context: AudioContext;
  nodes?: ReadonlyMap<string, SoundModuleData>;
  video?: (id: string) => HTMLVideoElement | undefined;
  sample: (url: string) => Promise<AudioBuffer>;
  listen?: (event: SoundEvent, fire: () => void) => () => void;
  page?: boolean;
}

export interface SoundInstance {
  readonly live: ReadonlyMap<string, SoundLive>;
  tick(dt: number): void;
  tune(at: string, values: Values): void;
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
  const controls: { from: SoundLive; item: string; to: string; inlet: string; depth: number }[] = [];
  let held = false;
  let muted = false;
  let disposed = false;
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
  };
  try {
    const data = new Map([...Object.entries(sound.modules), ...options.nodes ?? []]);
    if (!data.has("master")) data.set("master", { module: "master" });
    if (options.page) data.set("page", { module: "bus" });
    for (const [id, module] of data) {
      const registration = registry.get(module.module);
      if (!registration) continue;
      const { spec, factory } = registration;
      const settings = { ...module.values };
      const values = Object.fromEntries(Object.entries(spec.interface)
        .filter(([, item]) => item.signal === "control")
        .map(([name, item]) => [name, settings[name] ?? item.default ?? 0])) as Record<string, number>;
      const state = { values, fired: {} };
      const runtime = factory({ context, id, settings, live: state, sample: options.sample, video: () => options.video?.(id) });
      cleanup.push(() => runtime.dispose());
      modules.set(id, { spec, runtime, live: state, settings });
      live.set(id, state);
    }
    sessionOutput.connect(modules.get("master")!.runtime.input!);
    if (!sound.links.some(link => "item" in link.from && link.from.at === "page" &&
      link.from.item === "out" && link.to.at === "master" && link.to.item === "in")) {
      modules.get("page")?.runtime.output?.connect(sessionOutput);
    }
    const occupied = new Set<string>();
    for (const { from, to, depth } of sound.links) {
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
          controls.push({ from: source.live, item: from.item, to: to.at, inlet: to.item, depth: depth ?? 1 });
        }
      }
      occupied.add(key);
    }
  } catch (error) {
    dispose();
    throw error;
  }
  return {
    live, hold, resume, fire, dispose,
    tune(at, values) {
      const module = modules.get(at);
      if (module) Object.assign(module.settings, values);
    },
    mute(next) {
      if (disposed || next === muted) return;
      muted = next;
      if (!held) smooth(sessionOutput.gain, muted ? 0 : 1, context);
    },
    tick(dt) {
      if (held || disposed || context.state !== "running") return;
      const previous = new Map<string, number[]>();
      for (const wire of controls) {
        const key = JSON.stringify([wire.to, wire.inlet]);
        const inputs = previous.get(key) ?? [];
        inputs.push(wire.from.values[wire.item] * wire.depth);
        previous.set(key, inputs);
      }
      for (const [at, module] of modules) {
        for (const [name, item] of Object.entries(module.spec.interface)) {
          if (item.signal !== "control" || item.direction === "out") continue;
          const base = module.settings[name];
          const signals = previous.get(JSON.stringify([at, name])) ?? [];
          module.live.values[name] = inletValue(item, typeof base === "number" ? base : item.default ?? 0, signals);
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
