import { describe, expect, it, vi } from "vitest";
import { register as registerEnvelope } from "../../../../fixtures/sound-lab/plugins/env";
import { register as registerLfo } from "../../../../fixtures/sound-lab/plugins/lfo";
import { installPlugin, uninstallPlugin } from "../../scene/plugins";
import { applySound } from "../sound";

function fixture() {
  const node = () => ({ connect: vi.fn(), disconnect: vi.fn() });
  const param = () => ({ value: 1, setTargetAtTime: vi.fn(), cancelScheduledValues: vi.fn(),
    setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() });
  const dc = { ...node(), offset: param(), start: vi.fn(), stop: vi.fn() };
  const shaper = { ...node(), curve: new Float32Array() };
  const gain = () => ({ ...node(), gain: param() });
  const gains: ReturnType<typeof gain>[] = [];
  const audio = { state: "running", currentTime: 0, sampleRate: 48000, destination: node(),
    createDynamicsCompressor: () => ({ ...node(), threshold: param(), knee: param(), ratio: param() }),
    createGain: () => { const g = gain(); gains.push(g); return g; },
    createConstantSource: () => dc, createWaveShaper: () => shaper };
  return { audio, dc, shaper, gains, options: { context: audio as unknown as AudioContext, sample: vi.fn() } };
}

describe("source controls", () => {
  it("reads the envelope at the audio frame and routes DC to the VCA control stage", () => {
    const { audio, dc, shaper, gains, options } = fixture();
    installPlugin("envelopeTest", { register: registerEnvelope });
    const graph = applySound({ modules: {
      env: { module: "env", values: { attack: .1, decay: .1, sustain: .5, release: .2 } },
      amp: { module: "vca", values: { gain: .8, amount: .25 } },
    }, links: [{ from: { at: "env", item: "signal" }, to: { at: "amp", item: "cv" } }] }, options);
    try {
      expect(dc.connect).toHaveBeenCalledWith(shaper);
      expect(Array.from(shaper.curve)).toEqual([0, 0, 1]);
      const scale = shaper.connect.mock.calls[0][0];
      expect(scale.gain.value).toBe(.25);
      expect(scale.connect.mock.calls[0][0].value).toBe(.75);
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
    } finally { graph.dispose(); uninstallPlugin("envelopeTest"); }
    expect(dc.stop).toHaveBeenCalledTimes(1);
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
});
