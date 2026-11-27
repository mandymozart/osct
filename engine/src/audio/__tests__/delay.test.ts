import { expect, it, vi } from "vitest";
import { installPlugin, uninstallPlugin } from "../../scene/plugins";
import { applySound } from "../sound";
import { register } from "../../../../fixtures/sound-lab/plugins/delay";

it("bounds stereo feedback, ages held lines and builds an empty line on re-enable", () => {
  const node = () => ({ connect: vi.fn(destination => destination), disconnect: vi.fn() });
  const param = () => ({value:1, setTargetAtTime:vi.fn(), cancelAndHoldAtTime:vi.fn(), linearRampToValueAtTime:vi.fn()});
  const gain = () => ({...node(),gain:param()});
  const line = () => ({...node(),delayTime:param()});
  const lines: ReturnType<typeof line>[] = [];
  const splitters: ReturnType<typeof node>[] = [];
  const filter=vi.fn((_b:number[],_a:number[]) => node());
  const audio={state:"running",currentTime:0,sampleRate:48000,destination:node(),createGain:gain,
    createChannelSplitter:()=>{const n=node();splitters.push(n);return n;},createChannelMerger:node,createIIRFilter:filter,
    createDelay:()=>{const n=line();lines.push(n);return n;},
    createConstantSource:()=>({...node(),start:vi.fn(),stop:vi.fn()}),
    createDynamicsCompressor:()=>({...node(),threshold:param(),ratio:param(),knee:param()})};
  installPlugin("projectDelay",{register});
  const graph=applySound({modules:{a:{module:"delay",values:{time:.001,feedback:.95,spread:.5}},
    b:{module:"delay",values:{time:.1,feedback:.95,spread:1}}},links:[]},{context:audio as unknown as AudioContext,sample:vi.fn()});
  try {
    expect(lines.map(n=>n.delayTime.value)).toEqual([128/48000,0,.1,.1-128/48000]);
    const matrix=splitters.map(s=>s.connect.mock.calls.map(([node])=>node.gain.value));
    expect(matrix).toEqual([[.475,.475,.475,.475],[0,.95,0,.95]]);
    const [[b],[,a]]=filter.mock.calls[0];
    expect(b).toBeCloseTo(1+a);
    graph.hold();graph.resume();
    expect(lines).toHaveLength(4);
    expect(lines.every(n=>!n.disconnect.mock.calls.length)).toBe(true);
    graph.tune("a",{bypass:true});graph.tick(0);
    graph.tune("a",{bypass:false});graph.tick(0);
    expect(lines).toHaveLength(6);
    expect(lines[0].disconnect).toHaveBeenCalled();
    expect(lines[2].disconnect).not.toHaveBeenCalled();
  } finally {graph.dispose();uninstallPlugin("projectDelay");}
  expect(lines.every(n=>n.disconnect.mock.calls.length===1)).toBe(true);
});
