import { afterEach, describe, expect, it, vi } from "vitest";
import { soundSpecProblems, type InterfaceItem, type SoundModuleSpec } from "@shared/types/sound";
import { controlMapping, modulatedValue, octaveLink } from "../control-mapping";
import { applySound, pluginSoundFactories } from "../sound";

// #472: a control can opt in to octave modulation; the Sama filter cutoff reproduces the donor's log-range LFO.
const cut: InterfaceItem = { signal: "control", min: 200, max: 12000, default: 12000, unit: "Hz", modulation: "octaves" };
const lfo: InterfaceItem = { signal: "control", direction: "out", min: -1, max: 1 };

describe("octave modulation", () => {
  afterEach(() => { pluginSoundFactories.delete("octaveSource"); pluginSoundFactories.delete("octaveSink"); });

  it("moves an unranged link by depth · signal · log2(max / min) / 2 octaves, like the donor's denorm(norm + d · lfo / 2)", () => {
    const link = { from: { at: "l", item: "out" }, to: { at: "f", item: "cut" }, depth: .6 };
    const map = controlMapping(link, lfo, cut, true);
    expect(octaveLink(link, cut)).toBe(true);
    const at = (signal: number) => modulatedValue(cut, 1500, 0, map(signal));
    const donor = (signal: number) => 200 * 60 ** (Math.log(1500 / 200) / Math.log(60) + signal * .6 * .5);
    for (const signal of [-1, -.5, 0, .5, 1]) expect(at(signal)).toBeCloseTo(donor(signal), 6);
    expect(at(-1)).toBeCloseTo(439.2, 0);
    expect(at(1)).toBeCloseTo(5123.1, 0);
    expect(modulatedValue(cut, 6000, 0, 1)).toBe(12000);
    // Ranged links and controls without the opt-in keep their linear behaviour.
    expect(octaveLink({ ...link, range: [-300, 300] }, cut)).toBe(false);
    expect(octaveLink(link, { ...cut, modulation: undefined })).toBe(false);
    expect(modulatedValue({ ...cut, modulation: undefined }, 1500, .1)).toBeCloseTo(1500 + .1 * 11800);
    expect(modulatedValue(cut, 1500, .1)).toBeCloseTo(1500 + .1 * 11800);
  });

  it("validates the opt-in", () => {
    const spec = (port: InterfaceItem): SoundModuleSpec => ({ description: "x", interface: { cut: port } });
    expect(soundSpecProblems("octaveSink", spec(cut))).toEqual([]);
    expect(soundSpecProblems("octaveSink", spec({ ...cut, min: 0 }))).toEqual(['Invalid modulation for "cut"']);
    expect(soundSpecProblems("octaveSink", spec({ ...cut, modulation: "log" as never }))).toEqual(['Invalid modulation for "cut"']);
  });

  it("applies an unranged wire into an octave control in the engine", () => {
    const param = () => ({ value: 0, setValueAtTime: vi.fn(), setTargetAtTime: vi.fn() });
    const context = { state: "running", sampleRate: 48000, currentTime: 0, destination: { connect: vi.fn(), disconnect: vi.fn() },
      createGain: () => ({ connect: vi.fn(), disconnect: vi.fn(), gain: param() }),
      createDynamicsCompressor: () => ({ connect: vi.fn(), disconnect: vi.fn(), threshold: param(), ratio: param(), knee: param() }) } as unknown as AudioContext;
    let signal = 1;
    pluginSoundFactories.set("octaveSource", { owner: "test", spec: { description: "source", interface: { out: lfo } },
      factory: ({ live }) => ({ tick: () => { live.values.out = signal; }, dispose() {} }) });
    pluginSoundFactories.set("octaveSink", { owner: "test", spec: { description: "sink", interface: { cut } }, factory: () => ({ dispose() {} }) });
    const sound = applySound({ modules: { l: { module: "octaveSource" }, f: { module: "octaveSink", values: { cut: 1500 } } },
      links: [{ from: { at: "l", item: "out" }, to: { at: "f", item: "cut" }, depth: .6 }] }, { context, sample: vi.fn() });
    sound.tick(.01);
    sound.tick(.01);
    expect(sound.read("f", "cut")).toBeCloseTo(5123.1, 0);
    signal = -1;
    sound.tick(.01);
    sound.tick(.01);
    expect(sound.read("f", "cut")).toBeCloseTo(439.2, 0);
    sound.dispose();
  });
});
