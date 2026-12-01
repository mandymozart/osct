import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SoundData, SoundEvent, SoundModuleSpec } from "@shared/types/sound";
import type { Factory } from "../runtime";
import { applySound, pluginSoundFactories } from "../sound";
import { SoundTransport, type PreparedSound, type ScheduledSubscription } from "../transport";

// #472: an instrument's public trigger fans out to its trigger targets in donor onset order.
const log: string[] = [];
let declineVoice = false;
let throwVoice = false;
const declined = new Set<string>();

function mockContext() {
  const param = () => ({ value: 0, setValueAtTime: vi.fn(), setTargetAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), cancelScheduledValues: vi.fn() });
  const node = () => ({ connect: vi.fn(), disconnect: vi.fn() });
  const clock = { time: 0 };
  const context = {
    state: "running", sampleRate: 48000, get currentTime() { return clock.time; }, destination: node(),
    createGain: () => ({ ...node(), gain: param() }),
    createDynamicsCompressor: () => ({ ...node(), threshold: param(), ratio: param(), knee: param(), attack: param(), release: param() }),
  } as unknown as AudioContext;
  return { context, clock };
}

const specs: Record<string, SoundModuleSpec> = {
  testVoice: { description: "voice", interface: { trigger: { signal: "event" }, tone: { signal: "control", min: 0, max: 1, default: .1 } } },
  testFilter: { description: "filter", interface: { trigger: { signal: "event" }, cut: { signal: "control", min: 0, max: 1, default: .5 } } },
  testLfo: { description: "lfo", interface: {
    trigger: { signal: "event" }, retrig: { signal: "control", min: 0, max: 1, default: 1, integer: true },
    out: { signal: "control", direction: "out", min: -1, max: 1 },
  } },
};
const handle = (name: string, extra: Partial<PreparedSound> = {}): PreparedSound => ({
  ...extra, cancel: (frame: number) => { log.push(`cancel ${name} @${frame}`); },
});
const factories: Record<string, Factory> = {
  testVoice: ({ id, live }) => ({
    fire: () => { log.push(`fire ${id} tone=${live.values.tone.toFixed(2)}`); },
    prepareTrigger: frame => {
      log.push(`prepare ${id} @${frame} tone=${live.values.tone.toFixed(2)}`);
      if (throwVoice) throw new Error("voice failed to prepare");
      return declineVoice || declined.has(id) ? undefined : handle(id, { active: false });
    },
    dispose() {},
  }),
  testFilter: ({ id }) => ({
    fire: () => { log.push(`fire ${id}`); },
    prepareTrigger: frame => { log.push(`prepare ${id} @${frame}`); return handle(id); },
    dispose() {},
  }),
  testLfo: ({ id, live }) => ({
    fire: () => {
      log.push(`fire ${id}`);
      if (live.values.retrig > .5) live.values.out = 0;
    },
    prepareTrigger: frame => {
      log.push(`prepare ${id} @${frame}`);
      return live.values.retrig > .5 ? handle(id, { projected: { out: 0 } }) : undefined;
    },
    tick: () => { live.values.out = .8; },
    dispose() {},
  }),
};

function placement(sound: SoundData, at: string, retrig = 1) {
  for (const [id, module] of [["voice", "testVoice"], ["filter", "testFilter"], ["lfo", "testLfo"]]) {
    sound.modules[`${at}~${id}`] = { module, values: id === "lfo" ? { retrig } : {} };
  }
  sound.compounds![at] = {
    members: [`${at}~voice`, `${at}~filter`, `${at}~lfo`],
    interface: { trigger: { at: `${at}~voice`, item: "trigger" }, lfoRetrig: { at: `${at}~lfo`, item: "retrig" } },
    instrument: {
      id: "test", revision: 1, name: "Test", output: "trigger", controls: {},
      triggerTargets: { trigger: [{ at: `${at}~filter`, item: "trigger" }, { at: `${at}~lfo`, item: "trigger" }] },
    },
  };
  sound.links.push({ from: { at: `${at}~lfo`, item: "out" }, to: { at: `${at}~voice`, item: "tone" } });
  return sound;
}

/** The scene owner's wiring of predictable events (#450), as SceneSound builds it. */
function owner(sound: SoundData, retrig = 1) {
  const { context, clock } = mockContext();
  const listeners = new Map<ScheduledSubscription, () => void>();
  const transport = new SoundTransport(context, (_, covered, eligible) => {
    for (const [receipt, fire] of listeners) if (!covered.has(receipt) && eligible.has(receipt)) fire();
  });
  const listen = (source: SoundEvent, fire: () => void, prepare?: (frame: number, payload?: unknown) => PreparedSound | undefined, sounded?: (frame: number) => void) => {
    const receipt: ScheduledSubscription = { sounded, matches: o => o.event === source.event, prepare: prepare && (o => prepare(o.frame, o.payload)) };
    listeners.set(receipt, fire);
    const remove = transport.subscribe(receipt);
    return Object.assign(() => { remove(); listeners.delete(receipt); }, { renderedFrame: () => transport.renderedFrame(receipt) });
  };
  sound.links.push({ from: { event: "beat" }, to: { at: "a", item: "trigger" } });
  const instance = applySound(placement(placement(sound, "a", retrig), "b"), { context, listen, sample: () => Promise.reject(new Error("none")) });
  const at = (frame: number) => { clock.time = frame / 48000; transport.refill(); };
  return { instance, transport, at };
}

describe("instrument trigger targets", () => {
  beforeEach(() => {
    log.length = 0;
    declineVoice = false;
    throwVoice = false;
    declined.clear();
    for (const [type, factory] of Object.entries(factories)) pluginSoundFactories.set(type, { owner: "test", spec: specs[type], factory });
  });
  afterEach(() => { for (const type of Object.keys(factories)) pluginSoundFactories.delete(type); });

  it("fires the LFO reset, then evaluates modulation, then the filter envelope and the voice; a sibling is untouched", () => {
    const { instance } = owner({ modules: {}, compounds: {}, links: [] });
    instance.tick(.01);
    instance.tick(.01);
    expect(instance.read("a~voice", "tone")).toBeCloseTo(.9);
    instance.fire("a", "trigger");
    expect(log).toEqual(["fire a~lfo", "fire a~filter", "fire a~voice tone=0.10"]);
    expect(Object.keys(instance.live.get("b~voice")!.fired)).toEqual([]);
    expect(instance.onset("a~filter", "trigger")).toBe(0);
    log.length = 0;
    // A leaf address stays a leaf.
    instance.fire("a~voice", "trigger");
    expect(log).toEqual(["fire a~voice tone=0.10"]);
    instance.dispose();
  });

  it("keeps the LFO free-running with retrigger off", () => {
    const { instance } = owner({ modules: {}, compounds: {}, links: [] }, 0);
    instance.tick(.01);
    instance.tick(.01);
    instance.fire("a", "trigger");
    expect(log).toEqual(["fire a~lfo", "fire a~filter", "fire a~voice tone=0.90"]);
    instance.dispose();
  });

  it("prepares every target for the occurrence frame in onset order, with modulation in the reset phase", () => {
    const { instance, transport, at } = owner({ modules: {}, compounds: {}, links: [] });
    instance.tick(.01);
    instance.tick(.01);
    at(4864);
    transport.enqueue({ ordinal: 1, event: "beat", frame: 12000 });
    expect(log).toEqual(["prepare a~lfo @12000", "prepare a~filter @12000", "prepare a~voice @12000 tone=0.10"]);
    // The projection leaves the live state as it was until the onset.
    expect(instance.read("a~voice", "tone")).toBeCloseTo(.9);
    log.length = 0;
    at(12288);
    expect(log).toEqual([]);
    expect(instance.onset("a~lfo", "trigger")).toBe(12000 / 48000);
    expect(instance.onset("a~filter", "trigger")).toBe(12000 / 48000);
    expect(instance.onset("b~voice", "trigger")).toBeUndefined();
    instance.dispose();
    transport.dispose();
  });

  it("fires none of the targets of a cancelled or declined occurrence", () => {
    const { instance, transport, at } = owner({ modules: {}, compounds: {}, links: [] });
    instance.tick(.01);
    instance.tick(.01);
    at(4864);
    transport.enqueue({ ordinal: 1, event: "beat", frame: 12000 });
    log.length = 0;
    transport.cancel(1, 6000);
    expect(log).toEqual(["cancel a~lfo @6000", "cancel a~filter @6000", "cancel a~voice @6000"]);
    log.length = 0;
    at(12288);
    expect(log).toEqual([]);
    expect(instance.onset("a~filter", "trigger")).toBeUndefined();

    declineVoice = true;
    transport.enqueue({ ordinal: 2, event: "beat", frame: 20000 });
    expect(log).toEqual(["prepare a~lfo @20000", "prepare a~filter @20000", "prepare a~voice @20000 tone=0.10", "cancel a~lfo @20000", "cancel a~filter @20000"]);
    instance.dispose();
    transport.dispose();
  });

  it("prepares both placements of one beat for one frame, or neither when one placement's voice declines (#475)", () => {
    const { instance, transport, at } = owner({ modules: {}, compounds: {}, links: [{ from: { event: "beat" }, to: { at: "b", item: "trigger" } }] });
    at(4864);
    log.length = 0;
    transport.enqueue({ ordinal: 1, event: "beat", frame: 12000 });
    expect(log.filter(line => line.startsWith("prepare")).map(line => line.split(" tone")[0])).toEqual([
      "prepare b~lfo @12000", "prepare b~filter @12000", "prepare b~voice @12000", "prepare a~lfo @12000", "prepare a~filter @12000", "prepare a~voice @12000"]);
    at(12288);
    expect([instance.onset("a~voice", "trigger"), instance.onset("b~voice", "trigger")]).toEqual([.25, .25]);

    log.length = 0;
    declined.add("a~voice");
    transport.enqueue({ ordinal: 2, event: "beat", frame: 20000 });
    // b's whole fan-out is taken back with a's decline, before the onset
    expect(log.filter(line => line.startsWith("cancel b~"))).toEqual(["cancel b~lfo @12288", "cancel b~filter @12288", "cancel b~voice @12288"]);
    at(20000 - 256);
    at(20288);
    expect([instance.onset("a~voice", "trigger"), instance.onset("b~voice", "trigger")]).toEqual([.25, .25]);
    expect(log.some(line => line.startsWith("fire"))).toBe(false);
    instance.dispose();
    transport.dispose();
  });

  it("plays a placed instrument by address through its public trigger with its trigger targets; it declares no stop (#475)", () => {
    const { instance, transport } = owner({ modules: {}, compounds: {}, links: [] });
    instance.direct("a", "play", "scene:a");
    expect(log.map(line => line.split(" tone")[0])).toEqual(["fire a~lfo", "fire a~filter", "fire a~voice"]);
    expect(() => instance.direct("a", "stop", "scene:a")).toThrow(/no declared stop inlet/);
    instance.dispose();
    transport.dispose();
  });

  it("takes back the earlier targets' prepared handles when a later target's prepare throws (#472)", () => {
    const { instance, transport, at } = owner({ modules: {}, compounds: {}, links: [] });
    instance.tick(.01);
    instance.tick(.01);
    at(4864);
    log.length = 0;
    throwVoice = true;
    try { transport.enqueue({ ordinal: 1, event: "beat", frame: 12000 }); } catch { /* the transport's own handling */ }
    expect(log.slice(0, 5)).toEqual(["prepare a~lfo @12000", "prepare a~filter @12000", "prepare a~voice @12000 tone=0.10",
      "cancel a~lfo @12000", "cancel a~filter @12000"]);
    // The projected phase is left behind too
    expect(instance.read("a~voice", "tone")).toBeCloseTo(.9);
    instance.dispose();
    transport.dispose();
  });
});
