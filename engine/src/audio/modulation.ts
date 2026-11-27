/// <reference types="vite/client" />
import processorUrl from "./modulation.worklet.js?worker&url";
import type { InterfaceItem, SoundLink } from "@shared/types/sound";
import type { SoundLive, Values } from "./runtime";

const ready = new WeakSet<AudioContext>();
const loading = new WeakMap<AudioContext, Promise<void>>();

export function enableModulation(context: AudioContext) {
  if (!context.audioWorklet) return;
  let pending = loading.get(context);
  if (!pending) {
    pending = context.audioWorklet.addModule(processorUrl).then(() => { ready.add(context); })
      .catch(error => { console.warn("[sound] Audio-rate modulation unavailable", error); });
    loading.set(context, pending);
  }
  return pending;
}

export interface NativeRoute {
  link: SoundLink;
  source: InterfaceItem;
  bipolar: boolean;
  node?: AudioWorkletNode;
}

export function nativeLfo(context: AudioContext, settings: Values, live: SoundLive) {
  if (!ready.has(context)) return;
  const state = () => ({
    rate: live.values.rate, phase: live.values.phase, amp: live.values.amp,
    wave: settings.wave, invert: settings.invert === true, offset: live.values.offset,
  });
  let current = state();
  const origin = Math.round(context.currentTime * context.sampleRate);
  const node = new AudioWorkletNode(context, "osct-sound-lfo", {
    numberOfInputs: 0, outputChannelCount: [1], processorOptions: {...current, origin},
  });
  return {
    node, origin,
    tick() {
      const next = state();
      if (next.rate === current.rate && next.phase === current.phase && next.amp === current.amp &&
          next.wave === current.wave && next.invert === current.invert && next.offset === current.offset) return;
      current = next;
      node.port.postMessage(next);
    },
    hold: (held: boolean) => node.port.postMessage({held}),
    dispose() { node.disconnect(); node.port.close(); },
  };
}

export function nativeInlet(context: AudioContext, target: InterfaceItem, param: AudioParam, routes: NativeRoute[], base: number) {
  if (!ready.has(context) || routes.some(route => !route.node)) return;
  const node = new AudioWorkletNode(context, "osct-sound-inlet", {
    numberOfInputs: routes.length, outputChannelCount: [1],
    processorOptions: { routes: routes.map(({link, source, bipolar}) => ({link, source, bipolar})), target, base },
  });
  routes.forEach((route, i) => route.node!.connect(node, 0, i));
  param.cancelScheduledValues(context.currentTime);
  param.value = 0;
  node.connect(param);
  let current = base;
  return {
    tune(value: number) { if (value !== current) { current = value; node.port.postMessage(value); } },
    dispose() {
      routes.forEach(route => route.node!.disconnect(node));
      node.disconnect();
      node.port.close();
    },
  };
}
