import { expect, it, vi } from "vitest";
import { applySound } from "../sound";
import { installPlugin, uninstallPlugin } from "../../scene/plugins";
import { register } from "../../../../fixtures/sound-lab/plugins/eq";

it("keeps EQ boost, cut and bypass local to each registered placement", () => {
  const node = () => ({ connect: vi.fn(destination => destination), disconnect: vi.fn() });
  const param = () => ({ value: 1, setTargetAtTime: vi.fn() });
  const gain = () => ({ ...node(), gain: param() });
  const biquad = () => ({ ...node(), type: "", frequency: param(), Q: param(), gain: param() });
  const filters: ReturnType<typeof biquad>[] = [];
  const audio = { currentTime: 1, sampleRate: 32000, state: "running", destination: node(), createGain: gain,
    createDynamicsCompressor: () => ({...node(), knee:param(), threshold:param(), ratio:param()}),
    createBiquadFilter() { const f = biquad(); filters.push(f); return f; } };
  installPlugin("projectEQ", { register });
  const graph = applySound({modules: {a: {module:"eq",values:{gain:6}},
    b:{module:"eq",values:{frequency:125,q:5,gain:-6}}}, links:[
    {from:{at:"a",item:"out"},to:{at:"b",item:"in"}},
    {from:{at:"b",item:"out"},to:{at:"master",item:"in"}},
  ]}, {context: audio as unknown as AudioContext, sample:vi.fn()});
  try {
    expect(filters.map(f => [f.type, f.frequency.value, f.Q.value, f.gain.value])).toEqual([
      ["peaking", 1000, 1, 6], ["peaking", 125, 5, -6],
    ]);
    graph.tune("a", {bypass:true}); graph.tick(0);
    expect(filters[0].gain.setTargetAtTime).toHaveBeenCalledWith(0, 1, .005);
    graph.tune("a", {bypass:false}); graph.tick(0);
    expect(filters[0].gain.setTargetAtTime).toHaveBeenLastCalledWith(6, 1, .005);
    expect(filters[1].gain.setTargetAtTime).not.toHaveBeenCalled();
  } finally { graph.dispose();uninstallPlugin("projectEQ"); }
  expect(filters.every(f=>f.disconnect.mock.calls.length===1)).toBe(true);
});
