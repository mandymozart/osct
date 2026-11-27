import { expect, it, vi } from "vitest";
import { roomImpulse } from "../../../../fixtures/sound-lab/plugins/reverb/impulse";

function context(rate: number) {
  const createBuffer = vi.fn((channels: number,length: number) => {
    const data=Array.from({length:channels},()=>new Float32Array(length));
    return {length,numberOfChannels:channels,duration:length/rate,getChannelData:(c:number)=>data[c]};
  });
  return {createBuffer, audio:{sampleRate:rate,createBuffer} as unknown as AudioContext};
}

it("shares active and cached room builds, preserving separate stereo tails and source-rate identity", async () => {
  const a=context(48000), b=context(32000);
  const room={size:.5,decay:.3,damp:4000};
  const p=roomImpulse(a.audio,room);
  expect(roomImpulse(a.audio,{...room})).toBe(p);
  const ir=await p;
  expect(await roomImpulse(a.audio,room)).toBe(ir);
  expect(a.createBuffer).toHaveBeenCalledTimes(1);
  expect(ir.length).toBe(14400);
  const left=ir.getChannelData(0),right=ir.getChannelData(1);
  const first=(data:Float32Array)=>data.findIndex(v=>Math.abs(v)>.05);
  expect(first(left)).toBe(336);
  expect(first(right)).toBe(393);
  expect(left.some((v,i)=>v!==right[i])).toBe(true);
  const rms=(from:number,to:number)=>Math.sqrt(left.slice(from,to).reduce((n,v)=>n+v*v,0)/(to-from));
  expect(rms(13000,14000)).toBeLessThan(rms(3000,4000)/75);
  const small=await roomImpulse(a.audio,{...room,size:0});
  expect(first(small.getChannelData(0))).toBe(120);
  const other=await roomImpulse(b.audio,room);
  expect(other.length).toBe(9600);
  expect(b.createBuffer).toHaveBeenCalledTimes(1);
});
