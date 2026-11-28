import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";
import { processorSource } from "../../../../fixtures/sound-lab/plugins/dynamics/worklet";

it("runs the registered worklet with a left-only key, applying the same gain to both programme channels", () => {
  let Processor: any;
  runInNewContext(processorSource, {
    AudioWorkletProcessor: class { port = {}; }, sampleRate: 48000,
    registerProcessor: (_: string, ctor: unknown) => { Processor = ctor; },
  });
  const processor = new Processor({processorOptions:{type:"compressor",state:{
    threshold:-18, ratio:4, attack:10, release:100, keyed:true, bypass:false,
  }}});
  const plane = (value: number) => new Float32Array(128).fill(value);
  const output = [plane(0),plane(0)];
  const programme = [plane(.05),plane(-.025)], sidechain = [plane(.5),plane(0)];
  for (let i = 0; i < 100; i++) processor.process([programme,sidechain],[output]);
  expect(output[0][127] / .05).toBeCloseTo(10 ** (-(20*Math.log10(.5)+18)*.75/20), 5);
  expect(output[1][127] / -.025).toBeCloseTo(output[0][127] / .05, 6);
  processor.port.onmessage({data:null});
  expect(processor.process([programme,sidechain],[output])).toBe(false);
});
