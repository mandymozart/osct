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

it("shortens normalized high-band decay when the room damping frequency is lowered", async () => {
  const rate = 48000;
  const { audio } = context(rate);
  // Measure energy in 8–20 kHz after the early reflections. The ratio cancels static attenuation.
  function highBand(samples: Float32Array, start: number) {
    const length = 1024;
    let energy = 0;
    for (let bin = 176; bin <= 416; bin += 8) {
      let real = 0, imaginary = 0;
      for (let i = 0; i < length; i++) {
        const value = samples[start + i] * (.5 - .5 * Math.cos(2 * Math.PI * i / length));
        const phase = 2 * Math.PI * bin * i / length;
        real += value * Math.cos(phase);
        imaginary += value * Math.sin(phase);
      }
      energy += real * real + imaginary * imaginary;
    }
    return energy;
  }
  const slopes = [];
  for (const damp of [4000, 400]) {
    const ir = await roomImpulse(audio, { size: .5, decay: .6, damp });
    const early = 4096, late = 10240;
    const energy = (at: number) => highBand(ir.getChannelData(0), at) + highBand(ir.getChannelData(1), at);
    slopes.push(10 * Math.log10(energy(late) / energy(early)) * rate / (late - early));
  }
  expect(slopes[1]).toBeLessThan(slopes[0] - 20);
});
