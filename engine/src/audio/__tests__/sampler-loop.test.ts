import { describe, expect, it, vi } from "vitest";
import type { PluginApi } from "osct-plugin-api";
import { register } from "../../../../fixtures/sound-lab/plugins/sampler";
import { sampler } from "../sampler";
import type { Factory, Runtime } from "../runtime";

// #438: the addressed stop with its generation, the frame-exact prepared onset with per-request reselection, and the
// sampler loop #440 left out (a looping voice ends on stop or release; no voice is left behind).

let library!: Factory;
register({ registerSoundModule: (_type: string, _spec: unknown, factory: Factory) => { library = factory; } } as unknown as PluginApi);

function pcm(marker: number, frames = 800, rate = 100) {
  const channel = new Float32Array(frames);
  channel[0] = marker;
  return { duration: frames / rate, sampleRate: rate, length: frames, numberOfChannels: 1, getChannelData: () => channel } as unknown as AudioBuffer;
}

function rig(factory: Factory, values: Record<string, string | number | boolean> = {}) {
  const param = () => ({ value: 1, setValueAtTime: vi.fn(), setTargetAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(),
    cancelScheduledValues: vi.fn(), cancelAndHoldAtTime: vi.fn() });
  const node = () => ({ connect: vi.fn(), disconnect: vi.fn() });
  type Source = ReturnType<typeof node> & { buffer: AudioBuffer | null; loop: boolean; loopStart: number; loopEnd: number;
    start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn>; onended: (() => void) | null; playbackRate: ReturnType<typeof param> };
  const sources: Source[] = [];
  const gains: Array<{ gain: ReturnType<typeof param> }> = [];
  const context = {
    state: "running", currentTime: 0, sampleRate: 100, destination: node(),
    createBuffer: (_c: number, frames: number, rate: number) => pcm(0, frames, rate),
    createStereoPanner: () => ({ ...node(), pan: param() }),
    createGain: () => { const gain = { ...node(), gain: param() }; gains.push(gain); return gain; },
    createBufferSource: () => {
      const source: Source = { ...node(), buffer: null, loop: false, loopStart: 0, loopEnd: 0, start: vi.fn(), stop: vi.fn(), onended: null, playbackRate: param() };
      sources.push(source);
      return source;
    },
  } as unknown as AudioContext & { currentTime: number };
  const loads = new Map<string, (buffer: AudioBuffer) => void>();
  const decode = vi.fn((url: string) => new Promise<AudioBuffer>(resolve => loads.set(url, resolve)));
  let quality = "low";
  const live = { values: { pitch: 0, start: 0, length: 1, pan: 0, volume: .7, attack: .01, release: .2 }, fired: {} };
  const runtime = factory({ context, id: "s", settings: { ...values }, live, sample: decode, sampleSource: () => quality }) as Runtime;
  const settle = () => new Promise<void>(resolve => setTimeout(resolve, 0));
  return { context, runtime, sources, gains, decode, live, settle, quality: (next: string) => { quality = next; },
    resolve: async (url: string, buffer: AudioBuffer) => { loads.get(url)!(buffer); await settle(); } };
}

describe.each([["sampler", () => sampler], ["librarySampler", () => library]] as const)("%s", (_name, factory) => {
  it("prepares a frame-exact onset, cancels it before onset, and keeps the selected rendition per request", async () => {
    const r = rig(factory());
    expect(r.runtime.prepareTrigger!(480)).toBeUndefined(); // nothing decoded: ordinary delivery takes it
    await r.resolve("low", pcm(1));
    const handle = r.runtime.prepareTrigger!(480)!;
    expect(r.sources[0].start.mock.calls[0][0]).toBe(4.8);
    handle.cancel(480);
    expect(r.sources[0].stop).toHaveBeenLastCalledWith(4.8);
    // A newly selected rendition that is not decoded yet: the onset stays exact with the one in hand, the new one warms
    r.quality("high");
    r.runtime.prepareTrigger!(960);
    expect(r.sources[1].buffer!.getChannelData(0)[0]).toBe(1);
    expect(r.sources[1].start.mock.calls[0][0]).toBe(9.6);
    expect(r.decode.mock.calls.flat()).toEqual(["low", "high"]);
    await r.resolve("high", pcm(2));
    r.runtime.prepareTrigger!(1000);
    expect(r.sources[2].buffer!.getChannelData(0)[0]).toBe(2);
  });

  it("stops with a new generation: queued plays never start, sounding voices de-click, held ones never resume", async () => {
    const r = rig(factory());
    r.runtime.fire!("trigger");
    r.runtime.fire!("stop");
    r.runtime.fire!("stop");
    await r.resolve("low", pcm(1));
    expect(r.sources).toHaveLength(0);
    r.runtime.fire!("trigger");
    r.runtime.fire!("trigger");
    expect(r.sources).toHaveLength(2);
    r.context.currentTime = .5;
    const future = r.runtime.prepareTrigger!(100)!; // onset at 1 s
    r.runtime.fire!("stop");
    expect(r.sources[0].stop).toHaveBeenLastCalledWith(.503);
    expect(r.sources[2].stop).toHaveBeenLastCalledWith(.5); // before its onset: it never sounds
    expect(future.active).toBe(true); // ownership stays until onended
    r.sources.forEach(source => source.onended?.());
    r.runtime.hold!();
    r.runtime.resume!();
    expect(r.sources).toHaveLength(3);
    r.runtime.fire!("trigger");
    expect(r.sources).toHaveLength(4);
  });

  it("drops a queued play whose caller lost its authority during the decode", async () => {
    const r = rig(factory());
    let live = true;
    r.runtime.fire!("trigger", () => live);
    live = false;
    await r.resolve("low", pcm(1));
    expect(r.sources).toHaveLength(0);
    r.runtime.fire!("trigger", () => true);
    expect(r.sources).toHaveLength(1);
  });

  it("loops one voice until a stop releases it, a new loop retires the old one, and nothing leaks", async () => {
    const r = rig(factory(), { loop: true });
    r.live.values.start = .25;
    r.runtime.fire!("trigger");
    await r.resolve("low", pcm(1));
    const [first] = r.sources;
    expect(first.loop).toBe(true);
    expect([first.loopStart, first.loopEnd]).toEqual([2, 3]);
    expect(first.start.mock.calls[0]).toEqual([0, 2]); // no duration: it repeats
    expect(first.stop).not.toHaveBeenCalled();
    r.context.currentTime = 1;
    r.runtime.fire!("trigger");
    expect(first.stop).toHaveBeenLastCalledWith(1.003);
    first.onended?.();
    r.context.currentTime = 2.5;
    r.runtime.tick!(1.5);
    r.runtime.hold!(); // a held loop resumes inside its span
    r.runtime.resume!();
    const resumed = r.sources[2];
    expect(resumed.start.mock.calls[0][1]).toBeCloseTo(2.5, 6);
    r.sources[1].onended?.();
    r.context.currentTime = 3;
    r.runtime.fire!("stop");
    expect(resumed.stop).toHaveBeenLastCalledWith(3.2); // ends with its release
    resumed.onended?.();
    r.runtime.hold!();
    r.runtime.resume!();
    expect(r.sources).toHaveLength(3);
  });
});
