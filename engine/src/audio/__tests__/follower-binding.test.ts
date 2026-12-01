import { expect, it, vi } from "vitest";
import { applySound } from "../sound";
import { builtins } from "../modules";
import { selectedVideoAsset } from "../playback-binding";
import type { EntityData } from "@shared/types/game-config";

class Video extends EventTarget {
  paused = false;
  ended = false;
  seeking = false;
  error = null;
  readyState = 4;
}
function setup(mode?: string) {
  let value = 0;
  const analyser = { fftSize:0, getFloatTimeDomainData: (data:Float32Array) => data.fill(value), disconnect:vi.fn() };
  const createMediaElementSource = vi.fn();
  let selected: Video | undefined;
  const live = {values:{attack:.02, release:.15, out:0}, fired:{}};
  const settings: Record<string,string> = mode ? {mode} : {};
  const runtime = builtins.follower({context:{createAnalyser:()=>analyser,createMediaElementSource} as unknown as AudioContext,
    sample:vi.fn(), id:"detect", live, settings, selectedVideo:()=> selected as unknown as HTMLVideoElement});
  return {runtime, analyser, live, createMediaElementSource,
    select(video?: Video) { selected = video; },
    downmix(left:number,right:number) { value=(left+right)/2; },
    tick(dt:number) { runtime.tick!(dt); return live.values.out; },
  };
}

it("preserves every legacy analyser observation and its asymmetric time constants", () => {
  const s=setup();let reference=0;
  expect(s.analyser.fftSize).toBe(1024);
  for (const [l,r,dt] of [[1,-1,.012],[.1,.1,.008],[.1,.1,.035],[0,0,.017],[.6,.6,.021],[0,0,.1]]) {
    s.downmix(l,r);
    const target=Math.min(1,4*Math.abs((l+r)/2));
    reference+=(target-reference)*(1-Math.exp(-dt/(target > reference ? .02 : .15)));
    expect(s.tick(dt)).toBeCloseTo(reference,6);
  }
  s.runtime.dispose();
});

it("tracks only the selected silent video, detaches on replacement and retires stale handlers", () => {
  const s=setup("play-state"),a=new Video(),b=new Video();
  const listeners=vi.spyOn(a,"addEventListener"),off=vi.spyOn(a,"removeEventListener");
  b.paused=true;s.select(a);
  expect(s.tick(3)).toBeCloseTo(1);
  const stale=listeners.mock.calls.find(([name])=>name==="waiting")![1] as EventListener;
  for (const event of ["waiting","seeking","pause","ended","error","emptied"]) {
    a.dispatchEvent(new Event(event));expect(s.tick(3)).toBeCloseTo(0);
    b.dispatchEvent(new Event("playing"));expect(s.tick(3)).toBeCloseTo(0);
    a.dispatchEvent(new Event("playing"));expect(s.tick(3)).toBeCloseTo(1);
  }
  s.select(b);expect(s.tick(3)).toBeCloseTo(0);
  expect(off.mock.calls.length).toBe(listeners.mock.calls.length);
  b.paused=false;b.dispatchEvent(new Event("playing"));stale(new Event("waiting"));
  expect(s.tick(3)).toBeCloseTo(1);
  s.runtime.hold!();expect(s.live.values.out).toBe(0);
  s.select();expect(s.tick(3)).toBeCloseTo(0);
  s.select(a);expect(s.tick(3)).toBeCloseTo(1);
  s.runtime.dispose();expect(s.createMediaElementSource).not.toHaveBeenCalled();
  expect(off.mock.calls.length).toBe(listeners.mock.calls.length);
});

it("resolves witnessed nodes after reordering and refuses duplicate, missing or non-video witnesses", () => {
  const node=(id:string,type:string,assetId:string)=>({id,type,assets:[{id:assetId,assetType:"video"}]}) as EntityData;
  const a=node("a","video","clipA"),b=node("b","video","clipB"),root=node("root","group","unused");
  root.children=[a,b];expect(selectedVideoAsset(root,"a")).toBe("clipA");
  root.children.reverse();expect(selectedVideoAsset(root,"a")).toBe("clipA");
  root.children.push({...b,id:"a"});expect(selectedVideoAsset(root,"a")).toBeUndefined();
  expect(selectedVideoAsset(root,"root")).toBeUndefined();
  expect(selectedVideoAsset(root,"absent")).toBeUndefined();
});

it("opens a serialized selected placement and a mode-less placement in the same graph", () => {
  const node = () => ({ connect: vi.fn(), disconnect: vi.fn() });
  const param = () => ({ value: 1, setTargetAtTime: vi.fn() });
  const ctx = { state:"running", currentTime:0, destination:node(),
    createGain:()=>({...node(),gain:param()}),
    createDynamicsCompressor:()=>({...node(),threshold:param(),ratio:param(),knee:param()}),
    createAnalyser:()=>({...node(),fftSize:0,getFloatTimeDomainData:(buffer:Float32Array)=>buffer.fill(0)}),
  };
  const a=new Video(), select=vi.fn(()=>a as unknown as HTMLVideoElement);
  const placement={scene:"one",target:"poster",nodeId:"clip"};
  const document={modules:{watch:{module:"follower",values:{mode:"play-state"},videoPlacement:placement},
    listen:{module:"follower"}},links:[]};
  const open=()=>applySound(JSON.parse(JSON.stringify(document)),{
    context:ctx as unknown as AudioContext,sample:vi.fn(),selectedVideo:select,
  });
  for(let visit=0;visit<2;visit++){
    const graph=open();
    try {
      graph.tick(1);
      expect(select).toHaveBeenLastCalledWith(placement);
      expect(graph.read("watch","out")).toBeCloseTo(1);
      expect(graph.read("listen","out")).toBe(0);
    } finally {graph.dispose();}
  }
});

