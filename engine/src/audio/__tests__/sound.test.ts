import { Group } from "three";
import { applyLogic } from "../../scene/behaviour";
import { runtimeApi } from "../../scene/plugin-runtime";
import { applyComponents, installPlugin, uninstallPlugin } from "../../scene/plugins";
import { describe, expect, it, vi } from "vitest";
import { controlMapping } from "../control-mapping";
import { ReaderVisits } from "../../scene/reader-visits";
import { DirectSoundTransport, scopedSound, transportInlet, type ProviderSpec } from "../direct-transport";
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

it("dispatches direct transport through the mounted provider and visit, including nested placed aliases", () => {
  const calls: string[] = [];
  const spec: ProviderSpec = {
    description: "Direct transport proof", interface: { start: { signal: "event" }, end: { signal: "event" } },
    transport: { play: "start", stop: "end" },
  };
  installPlugin("transportProof", { register(api) {
    api.registerSoundModule("transportProof", spec, ({ id }) => ({
      fire(item) { calls.push(id + "." + item); }, dispose() {},
    }));
  } });
  const placement = { module: "transportProof" };
  const compounds = {
    inner: { members: ["posterA/0.2"], interface: { onset: { at: "posterA/0.2", item: "start" } } },
    outer: { members: ["inner"], interface: { go: { at: "inner", item: "onset" } } },
  };
  const compoundTransport = new Map([["outer", { play: "go", stop: "go" }]]);
  const scene = applySound({ modules: { bed: placement }, compounds, links: [] }, {
    ...mockAudio(), compoundTransport, nodes: new Map([["posterA/0.2", placement], ["posterB/0.2", placement]]),
  });
  const experience = applySound({ modules: { bed: placement }, links: [] }, mockAudio());
  const bus = new DirectSoundTransport();
  const visits = new ReaderVisits();
  visits.enter("A");
  const book = bus.mountExperience(experience);
  const visit = bus.mountScene(scene, visits);
  let registered = true;
  const call = visit.bind(() => registered);
  try {
    expect(transportInlet({ compounds, compoundTransport, provider: at => at === "posterA/0.2" ? spec : undefined },
      "outer", "play", "scene:outer")).toEqual({ at: "posterA/0.2", item: "start" });
    call("play", "scene:outer");
    call("stop", "posterB/0.2");
    call("play", "experience:bed");
    expect(scene.live.get("bed")!.fired).toEqual({});
    expect(() => call("stop", "scene:outer")).toThrow(/stop scene:outer.*posterA.*start/);
    expect(() => call("play", "posterC")).toThrow(/posterC/);
    expect(() => call("play", "wrong:bed")).toThrow(/invalid sound address/);
    registered = false;
    expect(() => call("play", "experience:bed")).toThrow(/retired caller/);
    registered = true;
    const next = bus.mountScene(scene, visits);
    visit.retire();
    expect(() => call("play", "experience:bed")).toThrow(/retired caller/);
    next.bind(() => true)("play", "bed");
    expect(calls).toEqual(["posterA/0.2.start", "posterB/0.2.end", "bed.start", "bed.start"]);
    next.retire();
  } finally {
    visits.dispose();
    book.retire();
    scene.dispose();
    experience.dispose();
    uninstallPlugin("transportProof");
  }
});

it("refuses invalid provider capabilities and broken aliases during author validation", () => {
  const spec: ProviderSpec = {
    description: "Test provider", interface: {
      start: { signal: "event" }, output: { signal: "event", direction: "out" }, rate: { signal: "control" },
    },
  };
  const ports = { provider: (at: string) => at === "leaf" ? spec : undefined };
  for (const item of [undefined, "missing", "output", "rate"]) {
    spec.transport = item ? { play: item } : {};
    expect(() => transportInlet(ports, "leaf", "play", "scene:leaf")).toThrow(/play scene:leaf/);
  }
  spec.transport = { play: "start" };
  const compoundTransport = new Map([["loop", { play: "go" }]]);
  for (const [members, target] of [[["loop"], "loop"], [[], "leaf"]] as const) {
    const compounds = { loop: { members: [...members], interface: { go: { at: target, item: "go" } } } };
    expect(() => transportInlet({ ...ports, compoundTransport, compounds }, "loop", "play", "scene:loop"))
      .toThrow(/invalid compound alias/);
  }
});

it("runs a candidate scene rule and mounted component through the same active graph", () => {
  const visits = new ReaderVisits();
  const calls: string[] = [];
  const spec: ProviderSpec = {
    description: "One-shot", transport: { play: "strike" }, interface: { strike: { signal: "event" } },
  };
  let destination = "scene:first";
  let componentSound: ReturnType<typeof scopedSound> | undefined;
  installPlugin("consumerProof", { register(api) {
    api.registerSoundModule("candidateBell", spec, ({ id }) => ({ fire(item) { calls.push(id + "." + item); }, dispose() {} }));
    api.registerSoundModule("legacyBell", { description: "Legacy", interface: spec.interface },
      () => ({ fire() { calls.push("legacy"); }, dispose() {} }));
    api.registerComponent("bellPlayer", { description: "Fixture callback", params: {} }, context => {
      componentSound = (context as typeof context & { sound: ReturnType<typeof scopedSound> }).sound;
      return { onTap() { componentSound!.play(destination); } };
    });
  } });
  visits.enter("A");
  const graph = applySound({ modules: { first: { module: "candidateBell" }, second: { module: "candidateBell" },
    old: { module: "legacyBell" } }, links: [] }, mockAudio());
  const owner = new DirectSoundTransport().mountScene(graph, visits);
  const object = new Group();
  const parts = applyComponents({ object, placed: object, children: [], target: {
    id: "poster", entryId: "entry", sceneId: "A", imageSrc: "",
  }, node: { type: "group", assets: [], components: [{ type: "bellPlayer" }] } }, owner).parts;
  const node = vi.fn(() => ({}));
  const logic = applyLogic([{ on: "audition", when: null, do: [{ action: "sound", address: "scene:first" }] }],
    { home: "scene", sceneId: "A", node, sound: scopedSound(owner.bind(() => true)) });
  const events = runtimeApi("fixture").events;
  const unexpected = vi.fn();
  const off = events.on("strike", unexpected);
  const diagnostic = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    events.emit("audition");
    expect(calls).toEqual(["first.strike"]);
    parts[0].onTap?.();
    expect(calls).toEqual(["first.strike", "first.strike"]);
    expect(node).not.toHaveBeenCalled();
    expect(unexpected).not.toHaveBeenCalled();
    destination = "scene:old";
    expect(() => parts[0].onTap?.()).toThrow(/play scene:old: no declared play inlet/);
    expect(() => componentSound!.stop("scene:first")).toThrow(/no declared stop inlet/);
    logic.tune([{ on: "audition", when: null, do: [{ action: "sound", address: destination }] }]);
    events.emit("audition");
    expect(String(diagnostic.mock.lastCall?.[1])).toContain("play scene:old");
    visits.enter("B");
    visits.enter("A");
    destination = "scene:first";
    expect(() => parts[0].onTap?.()).toThrow(/retired caller/);
    events.emit("audition");
    expect(String(diagnostic.mock.lastCall?.[1])).toContain("retired caller");
    expect(calls).toHaveLength(2);
    expect(graph.live.get("second")!.fired).toEqual({});
  } finally {
    diagnostic.mockRestore(); off(); logic.dispose(); parts.forEach(part => part.dispose?.());
    owner.retire(); visits.dispose(); graph.dispose(); uninstallPlugin("consumerProof");
  }
});
