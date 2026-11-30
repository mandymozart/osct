import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enableModulation, nativeInlet, nativeLfo, type NativeRoute } from "../modulation";
import { plain } from "../plain";
import type { InterfaceItem, SoundLink } from "@shared/types/sound";

/** The editor's draft objects are Svelte `$state` proxies (plain objects and arrays only, as Svelte proxies them); a Proxy
 * is what structuredClone refuses (DataCloneError). */
const proxied = <T extends object>(value: T): T => new Proxy(value, {
  get: (target, key) => {
    const item = Reflect.get(target, key);
    return item !== null && typeof item === "object" && (Array.isArray(item) || Object.getPrototypeOf(item) === Object.prototype) ? proxied(item) : item;
  },
});

/** A fake AudioWorkletNode that clones its options and every port message the way the browser does. */
const constructed: { name: string; options: AudioWorkletNodeOptions }[] = [];
const messages: unknown[] = [];
class CloningNode {
  readonly port = { postMessage: (data: unknown) => { messages.push(structuredClone(data)); }, close: vi.fn() };
  constructor(_context: unknown, name: string, options: AudioWorkletNodeOptions) {
    constructed.push({ name, options: structuredClone(options) });
  }
  connect = vi.fn();
  disconnect = vi.fn();
}

function audioContext() {
  return { currentTime: 1, sampleRate: 48000, audioWorklet: { addModule: vi.fn(async () => {}) } } as unknown as AudioContext;
}

describe("worklet data stays plain (DataCloneError in the editor)", () => {
  beforeEach(() => { constructed.length = 0; messages.length = 0; vi.stubGlobal("AudioWorkletNode", CloningNode); });
  afterEach(() => vi.unstubAllGlobals());

  it("a proxy really cannot be cloned – the fake reproduces the browser's error", () => {
    expect(() => structuredClone({ from: proxied({ at: "wob", item: "out" }) })).toThrow();
  });

  it("builds the inlet worklet from a proxied link, source and target and keeps every field", async () => {
    const context = audioContext();
    await enableModulation(context);
    const link: SoundLink = proxied({ from: { at: "wob", item: "out" }, to: { at: "tone", item: "fine" }, depth: .5, range: [-2, 2] } as SoundLink);
    const source: InterfaceItem = proxied({ id: "out", signal: "control", min: -1, max: 1 } as unknown as InterfaceItem);
    const target: InterfaceItem = proxied({ id: "fine", signal: "control", min: -100, max: 100 } as unknown as InterfaceItem);
    const lfo = { connect: vi.fn(), disconnect: vi.fn() } as unknown as AudioWorkletNode;
    const routes: NativeRoute[] = [{ link, source, bipolar: true, node: lfo }];
    const param = { value: 3, cancelScheduledValues: vi.fn() } as unknown as AudioParam;
    const inlet = nativeInlet(context, target, param, routes, 3);
    expect(inlet).toBeDefined();
    const options = constructed.find(node => node.name === "osct-sound-inlet")!.options.processorOptions;
    expect(options).toEqual({
      routes: [{ link: { from: { at: "wob", item: "out" }, to: { at: "tone", item: "fine" }, depth: .5, range: [-2, 2] },
        source: { id: "out", signal: "control", min: -1, max: 1 }, bipolar: true }],
      target: { id: "fine", signal: "control", min: -100, max: 100 }, base: 3,
    });
    inlet!.tune(4);
    expect(messages).toEqual([4]);
    inlet!.dispose();
  });

  it("builds the LFO worklet and posts its edits from proxied values and shifts", async () => {
    const context = audioContext();
    await enableModulation(context);
    const values = proxied({ rate: 2, phase: 0, amp: 1, fade: 0, offset: 0 });
    const live = { values } as unknown as Parameters<typeof nativeLfo>[2];
    const osc = nativeLfo(context, proxied({ wave: "sine" }), live, proxied([.25]));
    expect(osc).toBeDefined();
    expect(constructed.find(node => node.name === "osct-sound-lfo")!.options.processorOptions).toMatchObject({ rate: 2, wave: "sine", shifts: [.25] });
    values.rate = 3;
    osc!.tick();
    osc!.retrigger(48000);
    osc!.hold(true);
    expect(messages).toHaveLength(3);
    expect(messages[0]).toMatchObject({ rate: 3 });
    osc!.dispose();
  });
});

describe("plain", () => {
  it("copies objects and arrays, keeps numbers and typed arrays, drops functions", () => {
    const samples = new Float32Array([1, 2]);
    const copy = plain(proxied({ a: [1, { b: Infinity }], n: NaN, u: undefined, f: () => 1, samples }));
    expect(copy).toEqual({ a: [1, { b: Infinity }], n: NaN, u: undefined, samples });
    expect("f" in copy).toBe(false);
    expect(() => structuredClone(copy)).not.toThrow();
  });
});
