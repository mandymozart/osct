import { applySound } from "@engine/audio/sound";
import { installPlugin, uninstallPlugin } from "@engine/scene/plugins";
import { instrumentProblems } from "@shared/api/instruments";
import { resolveSoundPort, soundProblems, type SoundData } from "@shared/types/sound";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { instrumentPorts, placeInstrument, prepareInstrument, setInstrumentValue } from "../instruments";
import { compoundView } from "../sound-compound";
import { project } from "../project";

const node = () => ({ connect: vi.fn(), disconnect: vi.fn() });
const parameter = () => ({ value: 0, setValueAtTime: vi.fn(), setTargetAtTime: vi.fn() });
const context = { currentTime: 1, destination: node(), createGain: () => ({ ...node(), gain: parameter() }),
  createDynamicsCompressor: () => ({ ...node(), threshold: parameter(), ratio: parameter(), knee: parameter() }) } as unknown as AudioContext;
const sources = new Map<string, { output: ReturnType<typeof node>; fire: ReturnType<typeof vi.fn> }>();
const sinks = new Map<string, ReturnType<typeof node>>();
const instrument = { id: "213f4106-7626-4b1e-9475-9356c94b6c07", version: 1 };
const graph = (): SoundData => ({
  modules: { voice: { module: "instrumentTestVoice", values: { synth: 2 } }, modulator: { module: "macro" } },
  compounds: {
    inner: { members: ["voice"], interface: { sound: { at: "voice", item: "out" },
      synth: { at: "voice", item: "synth" }, trigger: { at: "voice", item: "trigger" }, level: { at: "voice", item: "level" } } },
    weave: { members: ["inner", "modulator"], interface: { sound: { at: "inner", item: "sound" },
      synth: { at: "inner", item: "synth" }, trigger: { at: "inner", item: "trigger" }, level: { at: "inner", item: "level" } } },
  },
  links: [
    { from: { at: "modulator", item: "out" }, to: { at: "inner", item: "level" }, depth: .4, range: [0, .3], curve: "ease-in" },
    { from: { event: "fire" }, to: { at: "weave", item: "trigger" } },
    { from: { at: "weave", item: "sound" }, to: { at: "master", item: "in" } },
  ],
});

beforeEach(() => {
  sources.clear();
  sinks.clear();
  installPlugin("instrumentTest", { register(api) {
    api.registerSoundModule("instrumentTestVoice", { description: "Test voice", interface: {
      trigger: { signal: "event" }, out: { signal: "audio", direction: "out" },
      synth: { signal: "control", min: 0, max: 5, default: 0, integer: true }, level: { signal: "control", min: 0, max: 1, default: .7 },
    } }, ({ id }) => {
      const output = node();
      const fire = vi.fn();
      sources.set(id, { output, fire });
      return { output: output as unknown as AudioNode, fire, dispose() {} };
    });
    api.registerSoundModule("instrumentTestSink", { description: "Test route", interface: { in: { signal: "audio" } } }, ({ id }) => {
      const input = node();
      sinks.set(id, input);
      return { input: input as unknown as AudioNode, dispose() {} };
    });
  } });
});
afterEach(() => uninstallPlugin("instrumentTest"));

describe("Library instruments", () => {
  it("extracts nested ports and modulation and keeps the surrounding scene wires on the original placement", () => {
    const original = graph();
    const { definition, fold } = prepareInstrument(original, "weave", "Folded voice", "sound", { synth: "Voice type" });
    const reopened = JSON.parse(JSON.stringify(definition));
    expect(instrumentProblems(reopened)).toEqual([]);
    expect(definition.controls.synth).toMatchObject({ label: "Voice type", spec: { signal: "control", min: 0, max: 5, default: 2, integer: true } });
    expect(definition.graph.links).toHaveLength(1);
    expect(definition.graph.links[0]).toMatchObject({ curve: "ease-in", depth: .4, range: [0, .3] });
    expect(definition.graph.compounds?.root.interface.sound.at).toMatch(/^group-/);
    expect(definition.graph.modules).not.toHaveProperty("voice");
    const folded = fold(instrument);
    expect(folded.links).toEqual(original.links);
    expect(folded.compounds?.weave.instrument).toMatchObject({ id: instrument.id, revision: 1, controls: { synth: { label: "Voice type", default: 2 } } });
    expect(resolveSoundPort({ at: "weave", item: "trigger" }, folded.compounds)).toEqual({ at: "voice", item: "trigger" });
  });

  it("round-trips two placements with independent controls, trigger delivery and runtime output routes", () => {
    const { definition } = prepareInstrument(graph(), "weave", "Folded voice", "sound", { synth: "Voice type" });
    const renamed = { ...definition, controls: { synth: { ...definition.controls.synth, label: "Synth mode" } } };
    const a = placeInstrument({ modules: {}, links: [] }, instrument, definition);
    const b = placeInstrument(a.sound, { ...instrument, version: 2 }, renamed);
    const changed = setInstrumentValue(b.sound, a.at, "synth", 5)!;
    const sound: SoundData = JSON.parse(JSON.stringify(changed));
    for (const [address, route] of [[a.at, "a"], [b.at, "b"]]) {
      sound.modules[route] = { module: "instrumentTestSink" };
      sound.links.push({ from: { at: address, item: "sound" }, to: { at: route, item: "in" } },
        { from: { event: route }, to: { at: address, item: "trigger" } });
    }
    expect(soundProblems(sound, "logic.sound")).toEqual([]);
    expect(sound.compounds?.[a.at].instrument).toMatchObject({ id: instrument.id, revision: 1, values: { synth: 5 } });
    expect(sound.compounds?.[b.at].instrument).toMatchObject({ id: instrument.id, revision: 2 });
    expect(sound.compounds?.[b.at].instrument?.values).toBeUndefined();
    const view = compoundView(project({ scenes: [], sound }, { level: "experience" }), sound);
    expect(view.nodes.find(node => node.soundAddress === b.at)?.ports).toContainEqual(expect.objectContaining({ id: "sound:synth", label: "Synth mode" }));
    expect(instrumentPorts(setInstrumentValue(sound, a.at, "synth", null)!, a.at).find(port => port.id === "synth")?.value).toBe(2);
    const callbacks = new Map<string, () => void>();
    const runtime = applySound(sound, { context, sample: vi.fn(), listen(event, fire) { callbacks.set(event.event, fire); return () => callbacks.delete(event.event); } });
    try {
      const leafA = resolveSoundPort({ at: a.at, item: "synth" }, sound.compounds)!.at;
      const leafB = resolveSoundPort({ at: b.at, item: "synth" }, sound.compounds)!.at;
      expect(leafA).not.toBe(leafB);
      expect(runtime.base(leafA, "synth")).toBe(5);
      expect(runtime.base(leafB, "synth")).toBe(2);
      expect(sources.get(leafA)?.output.connect).toHaveBeenCalledExactlyOnceWith(sinks.get("a"));
      expect(sources.get(leafB)?.output.connect).toHaveBeenCalledExactlyOnceWith(sinks.get("b"));
      callbacks.get("a")!();
      expect(sources.get(leafA)?.fire).toHaveBeenCalledExactlyOnceWith("trigger", expect.any(Function));
      expect(sources.get(leafB)?.fire).not.toHaveBeenCalled();
      callbacks.get("b")!();
      expect(sources.get(leafB)?.fire).toHaveBeenCalledExactlyOnceWith("trigger", expect.any(Function));
    } finally { runtime.dispose(); }
  });

  it("carries trigger targets into each placement and fires them from the public trigger only (#472)", () => {
    const voice = (synth: number) => ({ module: "instrumentTestVoice", values: { synth } });
    const definition = { name: "Pair", root: "root", output: "sound", controls: {},
      graph: { modules: { lead: voice(1), echo: voice(2) }, links: [],
        compounds: { root: { members: ["lead", "echo"], interface: { sound: { at: "lead", item: "out" }, trigger: { at: "lead", item: "trigger" } } } } },
      triggerTargets: { trigger: [{ at: "echo", item: "trigger" }] } };
    expect(instrumentProblems(definition)).toEqual([]);
    expect(instrumentProblems({ ...definition, triggerTargets: { trigger: [{ at: "lead", item: "trigger" }] } })).toHaveLength(1);
    expect(instrumentProblems({ ...definition, triggerTargets: { trigger: [{ at: "echo", item: "out" }] } })).toHaveLength(1);
    expect(instrumentProblems({ ...definition, triggerTargets: { sound: [{ at: "echo", item: "trigger" }] } })).toHaveLength(1);
    const a = placeInstrument({ modules: {}, links: [] }, instrument, definition);
    const b = placeInstrument(a.sound, instrument, definition);
    const sound: SoundData = JSON.parse(JSON.stringify(b.sound));
    expect(sound.compounds?.[a.at].instrument?.triggerTargets).toEqual({ trigger: [{ at: `${a.at}~echo`, item: "trigger" }] });
    expect(soundProblems(sound, "logic.sound")).toEqual([]);
    const foreign = JSON.parse(JSON.stringify(sound)) as SoundData;
    foreign.compounds![a.at].instrument!.triggerTargets = { trigger: [{ at: `${b.at}~echo`, item: "trigger" }] };
    expect(soundProblems(foreign, "logic.sound")).toHaveLength(1);
    const runtime = applySound(sound, { context, sample: vi.fn() });
    try {
      runtime.fire(a.at, "trigger");
      expect(sources.get(`${a.at}~echo`)?.fire).toHaveBeenCalledExactlyOnceWith("trigger", expect.any(Function));
      expect(sources.get(`${a.at}~lead`)?.fire).toHaveBeenCalledExactlyOnceWith("trigger", expect.any(Function));
      expect(sources.get(`${b.at}~lead`)?.fire).not.toHaveBeenCalled();
      expect(sources.get(`${b.at}~echo`)?.fire).not.toHaveBeenCalled();
    } finally { runtime.dispose(); }
  });

  it("rejects ambiguous output, dependent nodes, recursive members and duplicate control targets before folding", () => {
    const original = graph();
    expect(() => prepareInstrument(original, "weave", "Voice", "", {})).toThrow("one public audio output");
    original.compounds!.weave.members.push("sculpture");
    expect(() => prepareInstrument(original, "weave", "Voice", "sound", {})).toThrow("compounds.weave.members[2]: sculpture depends on a scene node");
    original.compounds!.weave.members.pop();
    original.compounds!.inner.members.push("weave");
    expect(() => prepareInstrument(original, "weave", "Voice", "sound", {})).toThrow("recursive or duplicate member weave");
    original.compounds!.inner.members.pop();
    original.compounds!.weave.interface.same = original.compounds!.weave.interface.synth;
    expect(() => prepareInstrument(original, "weave", "Voice", "sound", { synth: "A", same: "B" })).toThrow("controls.same.target");
    original.compounds!.inner.interface.synth.item = "missing";
    expect(() => prepareInstrument(original, "weave", "Voice", "sound", {})).toThrow("compounds.weave.interface.synth");
  });
});
