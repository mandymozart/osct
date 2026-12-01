import { runInNewContext } from "node:vm";
import { expect, it, vi } from "vitest";
import { processorSource } from "../dynamics-worklet";
import { acquireAudio } from "../context";
import { soundGraphEngine } from "../graph-engine";

it("waits for one limiter registration before releasing either graph lease", async () => {
  let complete!: () => void;
  const addModule = vi.fn(async (_url: string) => {}).mockImplementationOnce(() =>
    new Promise<void>(resolve => { complete = resolve; }));
  const close = vi.fn(async () => {});
  vi.stubGlobal("AudioContext", class {
    state = "running";
    audioWorklet = { addModule };
    close = close;
  });
  vi.stubGlobal("AudioWorkletNode", class {});
  const scene = acquireAudio(soundGraphEngine)!;
  const experience = acquireAudio(soundGraphEngine)!;
  try {
    const pending = [scene.unlock(), experience.unlock()];
    expect(scene.running).toBe(true);
    expect(scene.graphReady).toBe(false);
    expect(experience.graphReady).toBe(false);
    expect(() => scene.graph({ modules: {}, links: [] }, { sample: vi.fn() })).toThrow("unlocked");
    expect(addModule).toHaveBeenCalledTimes(2);
    expect(addModule.mock.calls[1][0]).toContain("modulation.worklet");
    complete();
    await Promise.all(pending);
    expect(scene.graphReady).toBe(true);
    expect(experience.graphReady).toBe(true);
  } finally {
    scene.release();
    experience.release();
    vi.unstubAllGlobals();
  }
  expect(close).toHaveBeenCalledOnce();
});

it("a lease without the sound engine (the reader's UI sounds) only resumes: no worklet, no graph (#477)", async () => {
  const addModule = vi.fn(async (_url: string) => {});
  const resume = vi.fn(async () => {});
  vi.stubGlobal("AudioContext", class {
    state = "suspended";
    audioWorklet = { addModule };
    resume = resume;
    close = async () => {};
  });
  const ui = acquireAudio()!;
  try {
    const pending = ui.unlock();
    expect(resume).toHaveBeenCalledOnce();
    await pending;
    expect(addModule).not.toHaveBeenCalled();
    expect(ui.graphReady).toBe(false);
    expect(() => ui.graph({ modules: {}, links: [] }, { sample: vi.fn() })).toThrow("unlocked");
  } finally {
    ui.release();
    vi.unstubAllGlobals();
  }
});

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
