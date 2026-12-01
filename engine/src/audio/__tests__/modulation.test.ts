import { randomLfoValue } from "../random-lfo";
import { beforeAll, describe, expect, it, vi } from "vitest";

type Processor = {
  port: {onmessage: (message: {data: unknown}) => void};
  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean;
};
const registry = new Map<string, new (options: {processorOptions: unknown}) => Processor>();
beforeAll(async () => {
  vi.stubGlobal("AudioWorkletProcessor", class { port = {}; });
  vi.stubGlobal("registerProcessor", (name: string, ctor: new (options: {processorOptions: unknown}) => Processor) => registry.set(name, ctor));
  vi.stubGlobal("sampleRate", 1024);
  try {
    // @ts-ignore actual worklet entry is plain JavaScript
    await import("../modulation.worklet.js");
  } finally {
    vi.unstubAllGlobals();
  }
});

describe("rendered LFO samples", () => {
  it.each(["sine","square","saw"])("matches the signed %s provider across wrap, rate edit and hold", wave => {
    vi.stubGlobal("sampleRate", 1024);
    try {
      const state = {wave, amp: .9, phase: .75, invert: true, offset: .55, rate: 4};
      const osc = new (registry.get("osct-sound-lfo")!)({processorOptions:state});
      let phase = 0;
      for (const [rate, held] of [[4,false],[4,true],[2,false]] as const) {
        osc.port.onmessage({data:{...state,rate}});
        osc.port.onmessage({data:{held}});
        const out = new Float32Array(256);
        osc.process([],[[out]]);
        for (const sample of out) {
          const t=(phase+state.phase)%1;
          const v=wave==="square" ? (t<.5?1:-1) : wave==="saw" ? 2*t-1 : Math.sin(2*Math.PI*t);
          expect(sample).toBeCloseTo(Math.max(-1,Math.min(1,-.9*v+.55)),5);
          if (!held) phase += rate/1024;
        }
      }
    } finally { vi.unstubAllGlobals(); }
  });

  it("holds a random value per cycle after a live saw-to-random edit", () => {
    vi.stubGlobal("sampleRate", 8);
    vi.stubGlobal("currentFrame", 0);
    try {
      const state = { clock:{seed:17,anchor:0,cycles:0,held:false}, wave:"saw", amp:1, phase:0, invert:false, offset:0, rate:1 };
      const osc = new (registry.get("osct-sound-lfo")!)({processorOptions:state});
      osc.process([],[[new Float32Array(2)]]);
      vi.stubGlobal("currentFrame", 2);
      osc.port.onmessage({data:{...state,wave:"random"}});
      const out = new Float32Array(8);
      osc.process([],[[out]]);
      expect([...out]).toEqual(Array.from({length:8}, (_, i) => Math.fround(randomLfoValue(17,(i+2)/8))));
    } finally { vi.unstubAllGlobals(); }
  });

  it("maps two signed outlets before summing and clamping the destination", () => {
    const target={min:0,max:1};
    const route=(link: object)=>({link,source:{min:-1,max:1},bipolar:true});
    const inlet=new (registry.get("osct-sound-inlet")!)({processorOptions:{
      target, base:.2,routes:[route({depth:.5,curve:"ease-in"}),route({depth:1,range:[-.25,.5]})],
    }});
    const out=new Float32Array(3);
    inlet.process([[Float32Array.of(-1,.5,1)],[Float32Array.of(-1,0,1)]],[[out]]);
    expect([...out]).toEqual([0,Math.fround(.45),1]);
  });
});
