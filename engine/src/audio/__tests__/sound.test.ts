import { installPlugin, uninstallPlugin } from "../../scene/plugins";
import { describe, expect, it, vi } from "vitest";
import type { SoundData, SoundModuleData } from "@shared/types/sound";
import type { LibraryDocumentRef, SoundPresetDocument, SoundPresetRef } from "@shared/types/sound-presets";
import { rulesData, readRules } from "@shared/types/behaviour";
import { selectSoundPreset } from "@shared/types/resolve-sound-preset";
import { applyLogic, runRuleByHand } from "../../scene/behaviour";
import { runtimeApi } from "../../scene/plugin-runtime";
import { controlMapping } from "../control-mapping";
import { applySound, inletValue, lfoWave } from "../sound";

function mockAudio() {
  let level = 0;
  const param = () => ({
    value: 0,
    setValueAtTime: vi.fn(),
    setTargetAtTime: vi.fn(),
  });
  const node = () => ({ connect: vi.fn(), disconnect: vi.fn() });
  const gain = () => ({ ...node(), gain: param() });
  const voices: ReturnType<typeof bufferSource>[] = [];
  function bufferSource() {
    return { ...node(), playbackRate: param(), start: vi.fn(), stop: vi.fn(), buffer: null, onended: null };
  }
  const context = {
    state: "running", currentTime: 0, destination: node(), createGain: gain,
    createStereoPanner: () => ({ ...node(), pan: param() }),
    createAnalyser: () => ({ ...node(), getFloatTimeDomainData: (values: Float32Array) => values.fill(level) }),
    createDynamicsCompressor: () => ({ ...node(), threshold: param(), ratio: param(), knee: param() }),
    createBufferSource: () => { const voice = bufferSource(); voices.push(voice); return voice; },
  } as unknown as AudioContext;
  const sample = async () => ({ duration: 4, sampleRate: 24000 }) as AudioBuffer;
  return { context, sample, voices, signal: (value: number) => { level = value; } };
}

describe("sound graph", () => {
  it("recalls sparse presets by picker, control slot and rule with one placement's isolated own values", () => {
    const instrument = { kind: "project", id: "sampler" } as const;
    const doc = (id: string, values: Record<string, number>, target: LibraryDocumentRef = instrument): SoundPresetDocument =>
      ({ ref: { kind: "project", id }, version: 1, definition: { name: id, instrument: target, values } });
    const a = doc("A", { pitch: 12, pan: .6 });
    const b = doc("B", { length: .3 });
    const foreign = doc("Foreign", { pitch: 24 }, { kind: "project", id: "different" });
    const missing = { ref: { kind: "project", id: "A" }, version: 2 } as const;
    const pin = ({ ref, version }: SoundPresetRef): SoundPresetRef => ({ ref, version });
    const group = (at: string, pitch: number) => ({
      members: [at], interface: {
        out: { at, item: "out" }, pitch: { at, item: "pitch" }, pan: { at, item: "pan" }, length: { at, item: "length" },
      },
      instrument: { id: instrument.id, revision: 1, name: "Sampler", output: "out",
        controls: { pitch: { label: "Pitch", default: -8 }, pan: { label: "Pan", default: 0 }, length: { label: "Length", default: .7 } },
        values: { pitch }, presetChoices: [pin(a), pin(b), pin(foreign), pin(missing)], },
    });
    const data: SoundData = {
      modules: {
        first: { module: "sampler", values: { pitch: 3, pan: 0, length: .7 } },
        second: { module: "sampler", values: { pitch: 17, pan: 0, length: .7 } },
        choose: { module: "macro" },
      },
      compounds: { instrumentOne: group("first", 3), instrumentTwo: group("second", 17) },
      presets: [a, b, foreign],
      links: [{ from: { at: "choose", item: "out" }, to: { at: "instrumentOne", item: "@preset" }, range: [0, 4] }],
    };
    const chosen = [a, b, a, null].reduce<SoundData>((sound, next, index) => {
      const result = selectSoundPreset(sound, "instrumentOne", next && pin(next)).sound;
      expect(result.modules.first.values).toEqual([
        { pitch: 12, pan: .6, length: .7 }, { pitch: -8, pan: 0, length: .3 },
        { pitch: 12, pan: .6, length: .7 }, { pitch: 3, pan: 0, length: .7 },
      ][index]);
      expect(result.compounds?.instrumentOne.instrument?.values).toEqual({ pitch: 3 });
      expect(result.modules.second).toBe(data.modules.second);
      return result;
    }, data);
    const drift = doc("Saved before the edit", { pitch: 42, removedControl: .3, length: .4 });
    const afterEdit = selectSoundPreset({ ...data, presets: [drift] }, "instrumentOne", pin(drift));
    expect(afterEdit.sound.modules.first.values).toEqual({ pitch: -8, pan: 0, length: .4 });
    expect(afterEdit.diagnostics.join(" ")).toMatch(/obsolete control removedControl.*incompatible value for Pitch \(pitch\)/);
    const errors: string[] = [];
    const sound = applySound(JSON.parse(JSON.stringify(chosen)), { ...mockAudio(), presetDiagnostic: message => errors.push(message) });
    const read = () => ["pitch", "pan", "length"].map(item => sound.read("first", item));
    const rules = readRules(rulesData([a, b, a, foreign, missing, null].map(next => ({
      on: "selectSoundPreset", when: null, do: [
        { action: "@preset", at: "instrumentOne", preset: next && pin(next) },
        { action: "emit", event: "selectedSoundPreset" },
      ],
    }))));
    const logic = applyLogic(rules, { home: "experience", node: () => ({ missing: "unused" }), recallPreset: sound.recallPreset });
    const heard: Array<Array<number | undefined>> = [];
    const stop = runtimeApi("test").events.on("selectedSoundPreset", () => heard.push(read()));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      for (const [slot, expected] of [[.25, [12, .6, .7]], [.5, [-8, 0, .3]], [.25, [12, .6, .7]],
        [.75, [12, .6, .7]], [1, [12, .6, .7]], [0, [3, 0, .7]]] as const) {
        sound.tune("choose", { value: slot });
        sound.tick(.01);
        sound.tick(.01);
        expect(read()).toEqual(expected);
        expect(sound.read("second", "pitch")).toBe(17);
      }
      expect(errors.join(" ")).toMatch(/different instrument.*missing preset/);
      for (let i = 0; i < rules.length; i++) runRuleByHand({ home: "experience" }, i);
      expect(heard).toEqual([[12, .6, .7], [-8, 0, .3], [12, .6, .7], [3, 0, .7]]);
      expect(sound.read("second", "pitch")).toBe(17);
    } finally {
      error.mockRestore();
      stop();
      logic.dispose();
      sound.dispose();
    }
  });
  it("runs the installed book's oscillator and removes its factory on uninstall", () => {
    const render = () => {
      const graph = applySound({ modules: { osc: { module: "portableOsc" } }, links: [] }, mockAudio());
      graph.tick(.1);
      const value = graph.live.get("osc")?.values.out;
      graph.dispose();
      return value;
    };
    const install = (owner: string, output: number) => installPlugin(owner, { register(api) {
      api.registerSoundModule("portableOsc", {
        description: "Test oscillator", interface: { out: { signal: "control", direction: "out" } },
      }, ({ live }) => ({ tick() { live.values.out = output; }, dispose() {} }));
    } });
    try {
      install("testOsc", -.875);
      expect(render()).toBe(-.875);
      expect(() => install("otherSource", .4)).toThrow("already registered");
      expect(render()).toBe(-.875);
      install("testOsc", .3125);
      expect(render()).toBe(.3125);
    } finally {
      uninstallPlugin("testOsc");
    }
    expect(render()).toBeUndefined();
  });

  it("reads optional display telemetry without adding a sound port or replacing ordinary controls", () => {
    installPlugin("readDisplay", { register(api) {
      api.registerSoundModule("displayTest", {
        description: "Read-only display", interface: { gain: { signal: "control", default: .75 } },
      }, () => ({ read: name => name === "cursor" || name === "gain" ? .25 : undefined, dispose() {} }));
    } });
    const graph = applySound({ modules: { example: { module: "displayTest" } }, links: [] }, mockAudio());
    try {
      expect(graph.read("example", "cursor")).toBe(.25);
      expect(graph.read("example", "gain")).toBe(.75);
      expect(graph.read("example", "missing")).toBeUndefined();
      expect(graph.live.get("example")?.values).not.toHaveProperty("cursor");
    } finally {
      graph.dispose();
      uninstallPlugin("readDisplay");
    }
  });

  it.each(["graph", "placed"])("reads modulated Stick coordinates for a %s module, including a held zero", kind => {
    const placed = kind === "placed";
    const at = placed ? "target/0" : "joystick";
    const stick: SoundModuleData = { module: "stick", values: { x: .5, y: -.25 } };
    const graph = applySound({
      modules: { lfo: { module: "lfo", values: { amp: 0, offset: -.5 } }, ...(!placed ? { [at]: stick } : {}) },
      links: [{ from: { at: "lfo", item: "out" }, to: { at, item: "x" }, depth: 1 }],
    }, { ...mockAudio(), page: placed, nodes: placed ? new Map([[at, stick]]) : undefined });
    try {
      graph.tick(.01);
      graph.tick(.01);
      expect(graph.read(at, "x")).toBe(0);
      expect(graph.read(at, "y")).toBe(-.25);
      expect(graph.base(at, "x")).toBe(.5);

      graph.hold();
      graph.tune("lfo", { offset: .25 });
      graph.tick(.01);
      expect(graph.read(at, "x")).toBe(0);
      graph.resume();
      graph.tick(.01);
      graph.tick(.01);
      expect(graph.read(at, "x")).toBe(.75);
      expect(graph.read(at, "outX")).toBe(.75);
    } finally { graph.dispose(); }
    expect(graph.read(at, "x")).toBeUndefined();
  });

  it("sums, clamps and limits one-input controls", () => {
    expect(inletValue({ signal: "control", min: -1, max: 1 }, .5, [.2, .4])).toBe(1);
    expect(inletValue({ signal: "control", accepts: "one" }, .4, [.1, .3])).toBe(.5);
    expect(lfoWave("sine", .25, 0)).toBe(1);
    expect(lfoWave("square", .75, 0)).toBe(-1);
    expect(lfoWave("saw", .25, 0)).toBe(-.5);
    expect(lfoWave("random", 0, .12)).toBe(.12);
  });

  it("reads a waveform and peak from an audio port on demand", () => {
    const audio = mockAudio();
    const graph = applySound({modules:{amp:{module:"vca"}},links:[]}, audio);
    const frame = new Float32Array(256);
    audio.signal(-0.75);
    expect(graph.read("amp", "out", frame)).toBe(0.75);
    expect(frame[32]).toBe(-0.75);
    graph.dispose();
  });

  it("ducks a sampler and releases it when the voice quiets", () => {
    const audio = mockAudio();
    const sound = applySound({
      modules: { voice: { module: "follower" }, duck: { module: "vca" } },
      links: [{ from: { at: "voice", item: "out" }, to: { at: "duck", item: "gain" }, depth: -.8 }],
    }, audio);
    audio.signal(.25);
    for (let i = 0; i < 20; i++) sound.tick(.01);
    expect(sound.live.get("duck")?.values.gain).toBeCloseTo(.2);
    audio.signal(0);
    for (let i = 0; i < 50; i++) sound.tick(.01);
    expect(sound.live.get("duck")?.values.gain).toBeGreaterThan(.95);
    sound.dispose();
    expect(sound.live.size).toBe(0);
  });

  it.each([
    ["linear", .2], ["ease-in", .04], ["ease-out", .36],
  ] as const)("preserves zero and the positive LFO half-cycle at sampler Start with %s", (curve, expected) => {
    const graph = applySound({
      modules: { lfo: { module: "lfo", values: { amp: 0, offset: 0 } }, claw: { module: "sampler" } },
      links: [{ from: { at: "lfo", item: "out" }, to: { at: "claw", item: "start" }, depth: 1, curve }],
    }, mockAudio());
    try {
      for (const [source, start] of [[0, 0], [.2, expected], [-.2, 0]]) {
        graph.tune("lfo", { offset: source });
        graph.tick(.01);
        graph.tick(.01);
        expect(graph.read("claw", "start")).toBeCloseTo(start);
      }
    } finally { graph.dispose(); }
  });
  it("eases either polarity around rest and keeps an explicit range anchored at its endpoints", () => {
    const source = { signal: "control", min: -2, max: 1 } as const;
    const target = { signal: "control", min: 0, max: 1 } as const;
    const wire = { from: { at: "cross", item: "out" }, to: { at: "claw", item: "start" }, curve: "ease-in" } as const;
    const signed = controlMapping(wire, source, target, false);
    expect([signed(-2), signed(-1), signed(0), signed(.5), signed(1)]).toEqual([-2, -.5, 0, .25, 1]);
    const ranged = controlMapping({ ...wire, range: [1, 0], depth: .5 }, source, target, false);
    expect([ranged(-2), ranged(-.5), ranged(1)]).toEqual([.5, .375, 0]);
  });
  it("resumes following frequency when the editor removes the rate override", () => {
    const graph = applySound({ modules: { oscillator: { module: "lfo", values: { freq: 2, rate: 3 } } }, links: [] }, mockAudio());
    try {
      graph.tick(.01);
      expect(graph.read("oscillator", "rate")).toBe(3);
      graph.tune("oscillator", { freq: 2 }, ["rate"]);
      graph.tick(.01);
      expect(graph.read("oscillator", "rate")).toBe(2);
      graph.tune("oscillator", { freq: 1 });
      graph.tick(.01);
      expect(graph.read("oscillator", "rate")).toBe(1);
    } finally { graph.dispose(); }
  });

  it("maps one macro through a compound to a gain and a numeric plugin hook", () => {
    const audio = mockAudio(), update = vi.fn();
    const graph = applySound({
      modules:{dial:{module:"macro",values:{value:.5}},duck:{module:"vca",values:{gain:0}}},
      compounds:{mix:{members:["dial"],interface:{level:{at:"dial",item:"out"}}}},
      links:[
        {from:{at:"mix",item:"level"},to:{at:"duck",item:"gain"},range:[0,1],curve:"ease-in"},
        {from:{at:"mix",item:"level"},to:{at:"target@params",item:"spin.speed"},range:[0,100]},
      ],
    },{...audio,parameters:new Map([["target@params",{items:{"spin.speed":{signal:"control",min:0,max:100,default:0}, independent:{signal:"control",default:3,min:0,max:8}},update}]])});
    graph.tick(.01); graph.tick(.01);
    expect(graph.live.get("duck")?.values.gain).toBe(.25);
    expect(update).toHaveBeenLastCalledWith({"spin.speed":50});
    graph.dispose();
  });

  it("uses frequency as the base of an unpatched rate inlet", () => {
    const graph = applySound({modules:{osc:{module:"lfo",values:{freq:2}}},links:[]},mockAudio());
    graph.tick(.125);
    expect(graph.live.get("osc")?.values.out).toBeCloseTo(.6);
    expect(graph.live.get("osc")?.values.rate).toBe(2);
    graph.dispose();
  });

  it("holds phase and resumes the sample at its previous playhead", async () => {
    const audio = mockAudio();
    const sound = applySound({
      modules: { cross: { module: "lfo" }, claw: { module: "sampler", values: { sample: "/tide.wav" } } },
      links: [],
    }, { ...audio, page: true });
    await Promise.resolve();
    sound.fire("claw", "trigger");
    sound.tick(.25);
    const before = sound.live.get("cross")?.values.out;
    sound.hold();
    sound.tick(.25);
    sound.fire("claw", "trigger");
    expect(sound.live.get("cross")?.values.out).toBe(before);
    expect(audio.voices).toHaveLength(1);
    sound.resume();
    expect(audio.voices[1].start.mock.calls[0].slice(0, 2)).toEqual([0, .25]);
    sound.tick(.25);
    expect(sound.live.get("cross")?.values.out).not.toBe(before);
    sound.dispose();
    expect(audio.voices[1].stop).toHaveBeenCalled();
  });
});
