import { expect, it, vi } from "vitest";
import { applySound } from "../sound";
import { installPlugin, uninstallPlugin } from "../../scene/plugins";
import { register } from "../../../../fixtures/sound-lab/plugins/filter";

it("keeps filter settings, bypass and saturation local to each registered placement", () => {
  const node = () => ({ connect: vi.fn(destination => destination), disconnect: vi.fn() });
  const param = () => ({ value: 1, setTargetAtTime: vi.fn() });
  const gain = () => ({ ...node(), gain: param() });
  const biquad = () => ({ ...node(), type: "", frequency: param(), Q: param() });
  const shaper = () => ({ ...node(), curve: null as Float32Array | null });
  const filters: ReturnType<typeof biquad>[] = [], shapes: ReturnType<typeof shaper>[] = [];
  const audio = { currentTime: 1, sampleRate: 32000, state: "running", destination: node(), createGain: gain,
    createDynamicsCompressor: () => ({...node(), knee:param(), threshold:param(), ratio:param()}),
    createBiquadFilter() { const f = biquad(); filters.push(f); return f; },
    createWaveShaper() { const s = shaper(); shapes.push(s); return s; } };
  installPlugin("projectFilter", { register });
  const graph = applySound({modules: {a: {module:"filter",values:{cutoff:20000,drive:1}},
    b:{module:"filter",values:{mode:"bandpass",cutoff:125,res:5,bypass:true}}}, links:[
    {from:{at:"a",item:"out"},to:{at:"b",item:"in"}},
    {from:{at:"b",item:"out"},to:{at:"master",item:"in"}},
  ]}, {context: audio as unknown as AudioContext, sample:vi.fn()});
  try {
    expect(filters.map(f => [f.type,f.frequency.value,f.Q.value])).toEqual([["lowpass",15680,1],["bandpass",125,5]]);
    const curve=shapes[0].curve!;
    expect(curve[1024]).toBeCloseTo(-curve[3072]);
    expect(curve[3072]).toBeGreaterThan(.5);
    expect(shapes[1].curve).toBeNull();
    const wetA=filters[0].connect.mock.results[0].value, wetB=filters[1].connect.mock.results[0].value;
    expect([wetA.gain.value,wetB.gain.value]).toEqual([1,0]);
    graph.tune("a",{mode:"highpass",cutoff:400,bypass:true,drive:0});graph.tick(0);
    expect(filters[0].frequency.setTargetAtTime).toHaveBeenCalledWith(400,1,.005);
    expect(wetA.gain.setTargetAtTime).toHaveBeenCalledWith(0,1,.005);
    expect(filters[0].type).toBe("highpass");
    expect(shapes[0].curve).toBeNull();
    expect(wetB.gain.setTargetAtTime).not.toHaveBeenCalled();
    expect(filters[1].frequency.setTargetAtTime).not.toHaveBeenCalled();
  } finally { graph.dispose();uninstallPlugin("projectFilter"); }
  expect(filters.every(f=>f.disconnect.mock.calls.length===1)).toBe(true);
});
