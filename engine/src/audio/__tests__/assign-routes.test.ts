import { beforeAll, describe, expect, it, vi } from "vitest";
import { soundProblems, type InterfaceItem, type SoundLink } from "@shared/types/sound";
import { controlMapping, inletValue, modulatedValue, octaveLink, routePhase } from "../control-mapping";
import { builtins, lfoWave } from "../modules";
import { applySound } from "../sound";

// #444: an Assign route's signed depth, phase and offset, applied once per route before the inlet's sum and clamp.
const lfo: InterfaceItem = { signal: "control", direction: "out", min: -1, max: 1 };
const unit: InterfaceItem = { signal: "control", min: 0, max: 1 };
const route = (link: Partial<SoundLink>): SoundLink =>
  ({ from: { at: "A", item: "out" }, to: { at: "claw", item: "start" }, assign: "a1", ...link });
const sine = (turns: number) => Math.sin(2 * Math.PI * turns);

type Processor = {
  port: { onmessage: (message: { data: unknown }) => void };
  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean;
};
const registry = new Map<string, new (options: { processorOptions: unknown }) => Processor>();
beforeAll(async () => {
  vi.stubGlobal("AudioWorkletProcessor", class { port = {}; });
  vi.stubGlobal("registerProcessor", (name: string, ctor: new (options: { processorOptions: unknown }) => Processor) => registry.set(name, ctor));
  try {
    // @ts-ignore actual worklet entry is plain JavaScript
    await import("../modulation.worklet.js");
  } finally {
    vi.unstubAllGlobals();
  }
});

describe("Assign route mapping", () => {
  it("adds depth × sample + offset to the base and clamps once (the plan's worked example)", () => {
    const map = controlMapping(route({ depth: -.25, offset: .1 }), lfo, unit, true);
    const at = (turns: number, amount = 1) => modulatedValue(unit, .5, map(sine(turns) * amount));
    expect(at(0)).toBeCloseTo(.6, 9);
    expect(at(.5)).toBeCloseTo(.6, 9);
    expect(at(1)).toBeCloseTo(.6, 9);
    expect(at(.25)).toBeCloseTo(.35, 9);
    expect(at(.25, .5)).toBeCloseTo(.475, 9);
    const still = controlMapping(route({ depth: 0, offset: .1 }), lfo, unit, true);
    expect(modulatedValue(unit, .5, still(1))).toBeCloseTo(.6, 9);
  });

  it("sums two contributors before the clamp; deleting one leaves base plus the rest", () => {
    const a = controlMapping(route({ depth: .8, offset: .2 }), lfo, unit, true);
    const b = controlMapping(route({ assign: "b", depth: .5 }), lfo, unit, true);
    expect(inletValue(unit, .5, [a(1), b(-1)])).toBeCloseTo(1, 9); // .5 + 1 − .5 = 1, not clamped per route
    expect(inletValue(unit, .5, [a(1), b(1)])).toBe(1);
    expect(inletValue(unit, .5, [b(-1)])).toBeCloseTo(0, 9);
  });

  it("works in target units on a non-unit range and keeps the ordinary link's range and curve path", () => {
    const ten: InterfaceItem = { signal: "control", min: 0, max: 10 };
    const map = controlMapping(route({ depth: .2, offset: .03 }), lfo, ten, true);
    expect(modulatedValue(ten, 5, map(1))).toBeCloseTo(5 + (.2 + .03) * 10, 9);
    const ordinary = controlMapping({ from: { at: "A", item: "out" }, to: { at: "t", item: "x" }, depth: .5, range: [0, 1], curve: "ease-in" }, lfo, ten, true);
    // 0.5 × ((x+1)/2)² target units
    for (const x of [-1, -.3, .4, 1]) expect(ordinary(x) * 10).toBeCloseTo(.5 * ((x + 1) / 2) ** 2, 9);
  });

  it("composes with #472's octave modulation: depth and offset move the control in octaves", () => {
    const cut: InterfaceItem = { signal: "control", min: 200, max: 12000, modulation: "octaves" };
    const link = route({ depth: .6, offset: .1 });
    expect(octaveLink(link, cut)).toBe(true);
    const map = controlMapping(link, lfo, cut, true);
    const octaves = (x: number) => (.6 * x + .1) * Math.log2(60) / 2;
    for (const x of [-1, 0, 1]) expect(modulatedValue(cut, 1500, 0, map(x))).toBeCloseTo(Math.min(12000, 1500 * 2 ** octaves(x)), 6);
  });

  it("shifts only Assign routes", () => {
    expect(routePhase(route({ phase: .25 }))).toBe(.25);
    expect(routePhase({ from: { at: "A", item: "out" }, to: { at: "b", item: "c" }, phase: .25 } as SoundLink)).toBe(0);
  });
});

describe("Assign route phase at audio rate", () => {
  it.each(["sine", "square", "saw"])("renders the %s LFO a route's phase ahead on its own output", wave => {
    vi.stubGlobal("sampleRate", 48000);
    try {
      const state = { wave, rate: 2, phase: .125, amp: .5, invert: false, offset: .1, shifts: [.25, .5] };
      const osc = new (registry.get("osct-sound-lfo")!)({ processorOptions: state });
      const outs = [0, 1, 2].map(() => new Float32Array(128));
      osc.process([], outs.map(out => [out]));
      for (let i = 0; i < 128; i++) for (const [o, shift] of [0, .25, .5].entries()) {
        const p = i * 2 / 48000 + .125 + shift;
        const v = Math.max(-1, Math.min(1, lfoWave(wave, p, 0) * .5 + .1));
        expect(outs[o][i]).toBeCloseTo(v, 5);
      }
      // one turn wraps to the unshifted outlet
      const full = new (registry.get("osct-sound-lfo")!)({ processorOptions: { ...state, shifts: [1] } });
      const pair = [new Float32Array(16), new Float32Array(16)];
      full.process([], pair.map(out => [out]));
      for (let i = 0; i < 16; i++) expect(pair[1][i]).toBeCloseTo(pair[0][i], 5);
    } finally { vi.unstubAllGlobals(); }
  });

  it("gives a random LFO's current value on every output (no extra draw)", () => {
    vi.stubGlobal("sampleRate", 8);
    vi.stubGlobal("currentFrame", 0);
    try {
      const osc = new (registry.get("osct-sound-lfo")!)({ processorOptions: {
        wave: "random", rate: 1, phase: 0, amp: 1, invert: false, offset: 0, shifts: [.25], clock: { seed: 3, anchor: 0, cycles: 0, held: false },
      } });
      const outs = [new Float32Array(8), new Float32Array(8)];
      osc.process([], outs.map(out => [out]));
      expect([...outs[1]]).toEqual([...outs[0]]);
    } finally { vi.unstubAllGlobals(); }
  });

  it("maps an Assign route in the inlet worklet with depth and offset", () => {
    const inlet = new (registry.get("osct-sound-inlet")!)({ processorOptions: {
      target: unit, base: .5, routes: [{ link: route({ depth: -.25, offset: .1 }), source: lfo, bipolar: true }],
    } });
    const out = new Float32Array(3);
    inlet.process([[Float32Array.of(0, 1, -1)]], [[out]]);
    expect([...out]).toEqual([.6, .35, .85].map(Math.fround));
  });
});

describe("Assign route phase at control rate", () => {
  it("samples the built-in LFO a route's phase ahead; a random wave gives its current value", () => {
    const live = { values: { rate: 2, phase: .125, amp: .5, offset: .1, out: 0 } as Record<string, number>, fired: {} };
    // The LFO runs on the audio clock (#440)
    const context = { currentTime: 0 };
    const runtime = builtins.lfo({ context, settings: { wave: "sine" }, live } as never);
    context.currentTime = .1;
    runtime.tick!(.1);
    const p = .2 + .125;
    expect(live.values.out).toBeCloseTo(sine(p) * .5 + .1, 9);
    expect(runtime.shifted!(.25)).toBeCloseTo(sine(p + .25) * .5 + .1, 9);
    const random = builtins.lfo({ context, settings: { wave: "random" }, live } as never);
    random.tick!(.1);
    expect(random.shifted!(.25)).toBe(live.values.out);
  });

  it("applies two Assign routes and an ordinary link of one LFO in the engine, and the remaining sum after deleting one", () => {
    const param = () => ({ value: 0, setValueAtTime: vi.fn(), setTargetAtTime: vi.fn() });
    const context = { state: "running", sampleRate: 48000, currentTime: 0, destination: { connect: vi.fn(), disconnect: vi.fn() },
      createGain: () => ({ connect: vi.fn(), disconnect: vi.fn(), gain: param() }),
      createDynamicsCompressor: () => ({ connect: vi.fn(), disconnect: vi.fn(), threshold: param(), ratio: param(), knee: param() }) } as unknown as AudioContext;
    const links: SoundLink[] = [
      route({ to: { at: "v", item: "gain" }, depth: .2, offset: .03 }),
      route({ assign: "a2", to: { at: "w", item: "gain" }, depth: -.25, phase: .25, offset: -.02 }),
      { from: { at: "A", item: "out" }, to: { at: "v", item: "gain" }, depth: .5, range: [0, .1], curve: "ease-in" },
    ];
    const graph = (list: SoundLink[]) => applySound({ modules: {
      A: { module: "lfo", values: { wave: "sine", freq: 2, rate: 2, amp: 1, phase: 0, offset: 0 } },
      v: { module: "vca", values: { gain: .5 } }, w: { module: "vca", values: { gain: .5 } },
    }, links: list }, { context, sample: vi.fn() });
    const sound = graph(links);
    const dt = .05;
    // The LFO advances with the audio clock (#440): each tick follows dt of audio time
    const step = (instance: typeof sound) => { (context as { currentTime: number }).currentTime += dt; instance.tick(dt); };
    step(sound); // t = .05: sources ticked
    step(sound); // routes sample the .05 reading, settle at the next tick
    step(sound);
    const turns = 2 * .1; // the source reading the third tick settled
    const x = sine(turns), shifted = sine(turns + .25);
    expect(sound.read("v", "gain")).toBeCloseTo(.5 + .2 * x + .03 + .5 * ((x + 1) / 2) ** 2 * .1, 6);
    expect(sound.read("w", "gain")).toBeCloseTo(.5 - .25 * shifted - .02, 6);
    sound.dispose();
    (context as { currentTime: number }).currentTime = 0;
    const rest = graph(links.slice(1));
    step(rest); step(rest); step(rest);
    expect(rest.read("v", "gain")).toBeCloseTo(.5 + .5 * ((x + 1) / 2) ** 2 * .1, 6);
    expect(rest.read("w", "gain")).toBeCloseTo(.5 - .25 * shifted - .02, 6);
    rest.dispose();
  });
});

describe("Assign route content", () => {
  const modules = { A: { module: "lfo" }, R: { module: "lfo", values: { wave: "random" } }, f: { module: "follower" }, v: { module: "vca" } };
  const check = (...links: object[]) => soundProblems({ modules, links }, "s");
  const to = { at: "v", item: "gain" };
  it("accepts a route ID, signed depth, phase and offset", () => {
    expect(check(route({ to, depth: -.25, phase: .25, offset: .1 }), { from: { at: "A", item: "out" }, to, depth: .5, curve: "linear" })).toEqual([]);
    expect(check(route({ from: { at: "R", item: "out" }, to, phase: 0 }))).toEqual([]);
  });
  it("refuses bad IDs, duplicates, range or curve, out-of-range values and phase on an outlet without one", () => {
    expect(check(route({ to, assign: "a b" }))).toEqual(["s.links[0].assign: expected a route ID"]);
    expect(check(route({ to }), route({ to: { at: "v", item: "gain" }, from: { at: "R", item: "out" } }))).toEqual(['s.links[1].assign: another Assign route has the ID "a1"']);
    expect(check(route({ to }), route({ to, assign: "a2" }))).toEqual(["s.links[1].assign: another Assign route joins the same outlet and inlet"]);
    expect(check(route({ to, curve: "linear" }))).toEqual(["s.links[0].assign: an Assign route has no range or curve"]);
    expect(check(route({ to, range: [0, 1] }))).toEqual(["s.links[0].assign: an Assign route has no range or curve"]);
    expect(check(route({ to, phase: 1.5 }))).toEqual(["s.links[0].phase: expected an Assign route's phase from 0 to 1"]);
    expect(check(route({ to, offset: -2 }))).toEqual(["s.links[0].offset: expected an Assign route's offset from -1 to 1"]);
    expect(check(route({ to, depth: 1.2 }))).toEqual(["s.links[0].depth: expected control depth from -1 to 1"]);
    expect(check({ from: { at: "A", item: "out" }, to, phase: .2 })).toEqual(["s.links[0].phase: expected an Assign route's phase from 0 to 1"]);
    expect(check({ from: { at: "A", item: "out" }, to, offset: .2 })).toEqual(["s.links[0].offset: expected an Assign route's offset from -1 to 1"]);
    expect(check(route({ from: { at: "R", item: "out" }, to, phase: .25 }))).toEqual(["s.links[0].phase: only a sine, square or saw LFO has a phase to shift"]);
    expect(check(route({ from: { at: "f", item: "out" }, to, phase: .25 }))).toEqual(["s.links[0].phase: only a sine, square or saw LFO has a phase to shift"]);
    expect(check(route({ from: { event: "tap" } as never, to }))).toContain("s.links[0].assign: an Assign route goes from a control outlet to a control inlet");
  });
});
