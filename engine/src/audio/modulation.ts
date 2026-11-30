/// <reference path="./worklet-url.d.ts" />
import processorUrl from "./modulation.worklet.js?worker&url";
import { randomLfoValue } from "./random-lfo";
import { plain } from "./plain";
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
  /** The oscillator's output carrying this route's phase shift (#444); 0, the unshifted outlet, by default. */
  output?: number;
}

/**
 * `shifts`: the Assign route phases (turns) this oscillator also renders, one output each after the unshifted one (#444).
 * Phase and fade advance per rendered frame and stop while held; `retrigger(frame)` resets the phase to the authored one
 * and restarts the fade on that exact frame, on both threads (#440).
 */
export function nativeLfo(context: AudioContext, settings: Values, live: SoundLive, shifts: readonly number[] = []) {
  if (!ready.has(context)) return;
  const state = () => ({
    rate: live.values.rate, phase: live.values.phase, amp: live.values.amp, fade: live.values.fade ?? 0,
    wave: settings.wave, invert: settings.invert === true, offset: live.values.offset,
  });
  let current = state();
  const origin = Math.round(context.currentTime * context.sampleRate);
  const seed = Math.floor(Math.random() * 0x100000000);
  let anchor = origin, cycles = 0, faded = 0, held = false;
  const retriggers: number[] = [];
  const frame = () => Math.round(context.currentTime * context.sampleRate);
  /** Apply the retriggers the clock has reached. */
  const settle = (at: number) => {
    while (retriggers.length && retriggers[0] <= at) {
      const r = retriggers.shift()!;
      if (r < anchor) continue;
      anchor = r; cycles = 0; faded = 0;
    }
  };
  const phaseAt = (at: number) => cycles + (held ? 0 : (at - anchor) * current.rate / context.sampleRate);
  const fadeAt = (at: number) => current.fade > 0 ? Math.min(1, (faded + (held ? 0 : at - anchor)) / (current.fade * context.sampleRate)) : 1;
  const reanchor = () => { const at = frame(); settle(at); cycles = phaseAt(at); faded += held ? 0 : at - anchor; anchor = at; };
  const clock = () => ({seed, anchor, cycles, held});
  const node = new AudioWorkletNode(context, "osct-sound-lfo", {
    numberOfInputs: 0, numberOfOutputs: 1 + shifts.length, outputChannelCount: [1, ...shifts.map(() => 1)],
    processorOptions: plain({...current, origin, clock:clock(), shifts}),
  });
  return {
    node, origin,
    /** The output rendering this phase shift */
    output: (turns: number) => turns ? 1 + shifts.indexOf(turns) : 0,
    randomValue() {
      if (current.wave !== "random") return;
      const at = frame();
      settle(at);
      const value = randomLfoValue(seed, phaseAt(at) + current.phase);
      return Math.max(-1, Math.min(1, value * current.amp * fadeAt(at) * (current.invert ? -1 : 1) + current.offset));
    },
    retrigger(at: number) {
      if (held) return;
      retriggers.push(at);
      retriggers.sort((a, b) => a - b);
      settle(frame());
      node.port.postMessage({ retrigger: at });
    },
    cancelRetrigger(at: number) {
      const index = retriggers.indexOf(at);
      if (index < 0) return;
      retriggers.splice(index, 1);
      node.port.postMessage({ cancelRetrigger: at });
    },
    tick() {
      const next = state();
      if (next.rate === current.rate && next.phase === current.phase && next.amp === current.amp && next.fade === current.fade &&
          next.wave === current.wave && next.invert === current.invert && next.offset === current.offset) return;
      reanchor();
      current = next;
      node.port.postMessage(plain({...next,clock:clock()}));
    },
    hold(next: boolean) { reanchor(); held = next; node.port.postMessage({held, clock:clock()}); },
    dispose() { node.disconnect(); node.port.close(); },
  };
}

/** The routes, target and base go to the worklet as plain copies: in the editor they come from the draft, whose objects
 * are `$state` proxies that cannot be cloned (DataCloneError, which took the whole scene graph down). */
export function nativeInlet(context: AudioContext, target: InterfaceItem, param: AudioParam, routes: NativeRoute[], base: number) {
  if (!ready.has(context) || routes.some(route => !route.node)) return;
  const node = new AudioWorkletNode(context, "osct-sound-inlet", {
    numberOfInputs: routes.length, outputChannelCount: [1],
    processorOptions: plain({ routes: routes.map(({link, source, bipolar}) => ({link, source, bipolar: bipolar === true})), target, base: Number(base) }),
  });
  routes.forEach((route, i) => route.node!.connect(node, route.output ?? 0, i));
  param.cancelScheduledValues(context.currentTime);
  param.value = 0;
  node.connect(param);
  let current = base;
  return {
    tune(value: number) { if (value !== current) { current = value; node.port.postMessage(Number(value)); } },
    dispose() {
      routes.forEach((route, i) => route.node!.disconnect(node, route.output ?? 0, i));
      node.disconnect();
      node.port.close();
    },
  };
}
