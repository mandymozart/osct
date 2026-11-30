import { describe, expect, it, vi } from "vitest";
import { register as registerLfo } from "../../../../fixtures/sound-lab/plugins/lfo";
import { installPlugin, uninstallPlugin } from "../../scene/plugins";
import { applySound } from "../sound";

function fixture() {
  const node = () => ({ connect: vi.fn(), disconnect: vi.fn() });
  const param = () => ({ value: 1, setTargetAtTime: vi.fn(), cancelScheduledValues: vi.fn(),
    setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() });
  const sources: { offset: ReturnType<typeof param>; connect: ReturnType<typeof vi.fn>; start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }[] = [];
  const shaper = { ...node(), curve: new Float32Array() };
  const gain = () => ({ ...node(), gain: param() });
  const gains: ReturnType<typeof gain>[] = [];
  const audio = { state: "running", currentTime: 0, sampleRate: 48000, destination: node(),
    createDynamicsCompressor: () => ({ ...node(), threshold: param(), knee: param(), ratio: param() }),
    createGain: () => { const g = gain(); gains.push(g); return g; },
    createConstantSource: () => { const s = { ...node(), offset: param(), start: vi.fn(), stop: vi.fn() }; sources.push(s); return s; },
    createWaveShaper: () => shaper };
  return { audio, sources, shaper, gains, options: { context: audio as unknown as AudioContext, sample: vi.fn() } };
}

describe("source controls (#440)", () => {
  it("reads the envelope at the audio frame and routes its DC to the VCA's control stage only", () => {
    const { audio, sources, shaper, gains, options } = fixture();
    const graph = applySound({ modules: {
      env: { module: "env", values: { attack: .1, decay: .1, sustain: .5, release: .2 } },
      amp: { module: "vca", values: { gain: .8, amount: .25 } },
    }, links: [{ from: { at: "env", item: "signal" }, to: { at: "amp", item: "cv" } }] }, options);
    try {
      const [dc, bias] = sources;
      expect(dc.connect).toHaveBeenCalledWith(shaper);
      expect(Array.from(shaper.curve)).toEqual([0, 0, 1]);
      // multiplier = g × (1 + a × (clip(c) − 1)): the clipped cv and a −1 bias into a gain of `amount` on the output's gain
      expect(bias.offset.value).toBe(-1);
      const scale = shaper.connect.mock.calls[0][0];
      expect(bias.connect).toHaveBeenCalledWith(scale);
      expect(scale.gain.value).toBe(.25);
      expect(scale.connect.mock.calls[0][0].value).toBe(1);
      expect(gains.some(g => g.gain.value === .8)).toBe(true);
      graph.fire("env", "gateOn");
      audio.currentTime = .05;
      expect(graph.read("env", "value")).toBeCloseTo(.5);
      graph.fire("env", "gateOff");
      audio.currentTime = .15;
      expect(graph.read("env", "value")).toBeCloseTo(.25);
      graph.fire("env", "gateOn");
      expect(dc.offset.setValueAtTime).toHaveBeenLastCalledWith(expect.closeTo(.25), .15);
      audio.currentTime = .3;
      expect(graph.read("env", "value")).toBeCloseTo(.75);
      graph.hold();
      audio.currentTime = 1;
      graph.resume();
      expect(graph.read("env", "value")).toBeCloseTo(.75);
      audio.currentTime = 1.1;
      expect(graph.read("env", "value")).toBeCloseTo(.5);
      graph.fire("env", "gateOff");
      audio.currentTime = 1.4;
      expect(graph.read("env", "value")).toBe(0);
    } finally { graph.dispose(); }
    expect(sources.every(source => source.stop.mock.calls.length === 1)).toBe(true);
  });

  it("keeps an unwired VCA at its linear base gain with no control stage", () => {
    const { sources, gains, options } = fixture();
    const graph = applySound({ modules: { amp: { module: "vca", values: { gain: .5, amount: .25 } } }, links: [] }, options);
    try {
      expect(sources).toHaveLength(0);
      expect(gains.some(g => g.gain.value === .5)).toBe(true);
    } finally { graph.dispose(); }
  });

  it("prepares envelope gate edges on their frames and takes a cancelled one back", () => {
    const { audio, options } = fixture();
    const prepared = new Map<string, (frame: number) => { cancel(frame: number): void } | undefined>();
    const graph = applySound({ modules: { env: { module: "env", values: { attack: .1, decay: 0, sustain: 1, release: .1 } } },
      links: [{ from: { event: "on" }, to: { at: "env", item: "gateOn" } }, { from: { event: "off" }, to: { at: "env", item: "gateOff" } }] },
    { ...options, listen(source, _fire, prepare) { prepared.set(source.event, prepare!); return () => {}; } });
    try {
      prepared.get("on")!(4800);
      const off = prepared.get("off")!(9600)!;
      audio.currentTime = .15;
      expect(graph.read("env", "value")).toBeCloseTo(.5);
      audio.currentTime = .25;
      expect(graph.read("env", "value")).toBeCloseTo(.5);
      off.cancel(9000);
      expect(graph.read("env", "value")).toBe(1);
    } finally { graph.dispose(); }
  });

  it.each(["lfo", "libraryLfo"])("preserves %s phase and fade across hold and resets on retrigger", type => {
    const { audio, options } = fixture();
    installPlugin("projectLfo", { register: registerLfo });
    const graph = applySound({ modules: { osc: { module: type, values: { freq: 1, amp: 1, phase: .125, fade: .5 } } }, links: [] }, options);
    try {
      const read = () => { graph.tick(999); return graph.read("osc", "out"); };
      expect(read()).toBe(0);
      audio.currentTime = .125;
      expect(read()).toBeCloseTo(.25);
      graph.hold();
      audio.currentTime = 10;
      graph.resume();
      expect(read()).toBeCloseTo(.25);
      audio.currentTime += .125;
      expect(read()).toBeCloseTo(.5 * Math.sin(.75 * Math.PI));
      graph.fire("osc", "retrigger");
      expect(read()).toBe(0);
    } finally { graph.dispose(); uninstallPlugin("projectLfo"); }
  });

  it.each(["lfo", "libraryLfo"])("lands a prepared %s retrigger on its frame", type => {
    const { audio, options } = fixture();
    installPlugin("projectLfo", { register: registerLfo });
    let prepare: ((frame: number) => unknown) | undefined;
    const graph = applySound({ modules: { osc: { module: type, values: { freq: 1, amp: 1, phase: 0 } } },
      links: [{ from: { event: "beat" }, to: { at: "osc", item: "retrigger" } }] },
    { ...options, listen(_source, _fire, prep) { prepare = prep; return () => {}; } });
    try {
      expect(prepare).toBeDefined();
      audio.currentTime = .2;
      prepare!(Math.round(.25 * 48000));
      audio.currentTime = .3;
      graph.tick(.1);
      expect(graph.read("osc", "out")).toBeCloseTo(Math.sin(2 * Math.PI * .05));
    } finally { graph.dispose(); uninstallPlugin("projectLfo"); }
  });
});
