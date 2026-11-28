import { installPlugin, uninstallPlugin } from "../../scene/plugins";
import { describe, expect, it, vi } from "vitest";
import type { SoundModuleData } from "@shared/types/sound";
import { controlMapping } from "../control-mapping";
import { applySound, inletValue, lfoWave } from "../sound";
import type { SpatialAudioTap } from "../spatial-audio";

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
  const panners: ReturnType<typeof panner>[] = [];
  function panner() { return { ...node(), pan: param() }; }
  const context = {
    state: "running", currentTime: 0, destination: node(), createGain: gain,
    createStereoPanner: () => { const output = panner(); panners.push(output); return output; },
    createAnalyser: () => ({ ...node(), getFloatTimeDomainData: (values: Float32Array) => values.fill(level) }),
    createDynamicsCompressor: () => ({ ...node(), threshold: param(), ratio: param(), knee: param() }),
    createBufferSource: () => { const voice = bufferSource(); voices.push(voice); return voice; },
  } as unknown as AudioContext;
  const sample = async () => ({ duration: 4, sampleRate: 24000, numberOfChannels: 1 }) as AudioBuffer;
  return { context, sample, voices, panners, signal: (value: number) => { level = value; } };
}

describe("sound graph", () => {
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


describe("sampler spatial routing", () => {
  const patch = {
    modules: {
      claw: { module: "sampler", values: { sample: "cue" } },
      duck: { module: "vca" },
    },
    links: [
      { from: { at: "claw", item: "out" }, to: { at: "duck", item: "in" } },
      { from: { at: "claw", item: "out" }, to: { at: "master", item: "in" } },
      { from: { at: "duck", item: "out" }, to: { at: "page", item: "in" } },
    ],
  };

  it("replaces the selected sampler's dry wires only and disposes its renderer at graph close", async () => {
    const audio = mockAudio();
    const output = audio.context.createGain();
    const dispose = vi.fn();
    const updatePoses = vi.fn();
    const createRenderer = vi.fn((context: AudioContext, tap: SpatialAudioTap) => {
      expect(context).toBe(audio.context);
      expect(tap.output).toMatchObject({ channelCount: 2, channelCountMode: "explicit", channelInterpretation: "discrete" });
      return { output, dispose, updatePoses };
    });
    const sample = async () => ({ ...await audio.sample(), numberOfChannels: 2 }) as AudioBuffer;
    const graph = applySound(patch, {
      ...audio, sample, page: true,
      spatialAudio: new Map([["claw", { createRenderer, readPoses: () => null }]]),
    });
    graph.fire("claw", "trigger");
    await sample(); // Let the pending decode and trigger run.
    expect(createRenderer).toHaveBeenCalledOnce();
    expect(updatePoses).toHaveBeenCalledOnce();
    expect(audio.voices).toHaveLength(1);
    expect(output.connect).toHaveBeenCalledTimes(2);
    expect(audio.panners[0].connect).not.toHaveBeenCalled();

    graph.dispose();
    expect(output.disconnect).toHaveBeenCalledTimes(2);
    expect(dispose).toHaveBeenCalledOnce();
    graph.tick(0.1);
    graph.dispose();
    expect(updatePoses).toHaveBeenCalledOnce();
    expect(dispose).toHaveBeenCalledOnce();
  });

  it("keeps the ordinary outlet wires and ignores an abandoned decode after teardown", async () => {
    const audio = mockAudio();
    const ordinary = applySound(patch, { ...audio, page: true });
    expect(audio.panners[0].connect).toHaveBeenCalledTimes(2);
    ordinary.dispose();

    const createRenderer = vi.fn();
    let resolve!: (buffer: AudioBuffer) => void;
    const pending = new Promise<AudioBuffer>(ready => { resolve = ready; });
    const spatial = applySound(patch, {
      ...audio, sample: () => pending, page: true,
      spatialAudio: new Map([["claw", { createRenderer, readPoses: () => null }]]),
    });
    spatial.fire("claw", "trigger");
    spatial.dispose();
    resolve(await audio.sample());
    await pending;
    expect(createRenderer).not.toHaveBeenCalled();
    expect(audio.voices).toHaveLength(0);
  });
});
