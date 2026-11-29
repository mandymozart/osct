import { expect, it, vi } from "vitest";
import { register } from "../../../../server/api/src/factory/osct/plugins/sama-voice/index";
import type { Factory } from "../runtime";
import { SoundTransport } from "../transport";

// #433: two placements of the factory Sama voice on one predictable occurrence (#450 prepared path).
it("prepares two Sama placements on the occurrence's frame and leaves both silent when it is cancelled", () => {
  let factory!: Factory;
  register({ registerSoundModule: (_type: string, _spec: unknown, made: Factory) => { factory = made; } } as Parameters<typeof register>[0]);
  const starts: Array<{ placement: string; at: number }> = [];
  const stops: Array<{ placement: string; at: number }> = [];
  const param = () => ({ value: 0, linearRampToValueAtTime: vi.fn(), setValueAtTime: vi.fn(), setTargetAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn(), cancelScheduledValues: vi.fn() });
  const node = () => ({ connect: vi.fn(function <T>(target: T) { return target; }), disconnect: vi.fn() });
  const clock = { currentTime: 0, sampleRate: 48000, state: "running" as AudioContextState };
  const voices = ["a", "b"].map(placement => {
    const context: Record<string, unknown> = {
      ...clock,
      get currentTime() { return clock.currentTime; },
      createStereoPanner: () => ({ ...node(), pan: param() }),
      createGain: () => ({ ...node(), gain: param(), context }),
      createOscillator: () => ({ ...node(), frequency: param(), detune: param(), type: "sine",
        start: (at: number) => starts.push({ placement, at }), stop: (at: number) => stops.push({ placement, at }) }),
    };
    const live = { fired: {}, values: { synth: 3, level: 0, mul: 1, pitch: 1320, len: .9, vol: .022, tone: .25, shape: .35, glitch: 0, semi: 0, pan: 0 } };
    return factory({ context: context as unknown as AudioContext, id: placement + "~voice", settings: { ...live.values }, live, sample: () => Promise.reject(new Error("none")) });
  });
  const delivered = vi.fn();
  const transport = new SoundTransport(clock, delivered);
  const wires = voices.map(voice => ({ matches: () => true, prepare: ({ frame }: { frame: number }) => voice.prepareTrigger!(frame) }));
  wires.forEach(wire => transport.subscribe(wire));
  const at = (frame: number) => { clock.currentTime = frame / clock.sampleRate; transport.refill(); };
  try {
    at(4864);
    transport.enqueue({ ordinal: 1, event: "beat", frame: 24073 });
    expect(starts).toEqual([]);
    at(12032); // inside the 0.3 s preparation horizon
    // FM: carrier and modulator per placement, all on frame 24073.
    expect(starts).toEqual(["a", "a", "b", "b"].map(placement => ({ placement, at: 24073 / 48000 })));
    at(24320);
    expect(transport.renderedFrame(wires[0])).toBe(24073);
    expect(transport.renderedFrame(wires[1])).toBe(24073);
    expect(delivered.mock.calls[0][1]).toEqual(new Set(wires));

    starts.length = 0;
    stops.length = 0;
    at(48128);
    transport.enqueue({ ordinal: 2, event: "beat", frame: 72037 });
    at(60160);
    expect(starts).toHaveLength(4);
    transport.cancel(2);
    // Each prepared source is stopped at the cancellation boundary, before its onset.
    expect(stops.filter(stop => stop.at === 60160 / 48000).map(stop => stop.placement).sort()).toEqual(["a", "a", "b", "b"]);
    at(72448);
    expect(transport.renderedFrame(wires[0])).not.toBe(72037);
    expect(transport.renderedFrame(wires[1])).not.toBe(72037);
  } finally {
    transport.dispose();
    voices.forEach(voice => voice.dispose());
  }
});

// #472: the Sama filter envelope and LFO reset prepare for the occurrence frame without touching the live state first.
it("schedules the Sama filter sweep on its frame and defers the LFO reset to it", async () => {
  const made: Record<string, Factory> = {};
  const api = { registerSoundModule: (type: string, _spec: unknown, factory: Factory) => { made[type] = factory; } } as Parameters<typeof register>[0];
  (await import("../../../../server/api/src/factory/osct/plugins/sama-filter/index")).register(api);
  (await import("../../../../server/api/src/factory/osct/plugins/sama-lfo/index")).register(api);
  const param = () => ({ value: 0, setValueAtTime: vi.fn(), setTargetAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), cancelScheduledValues: vi.fn(), cancelAndHoldAtTime: vi.fn() });
  const clock = { currentTime: 0 };
  const detune = param();
  const context = { sampleRate: 48000, get currentTime() { return clock.currentTime; },
    createBiquadFilter: () => ({ type: "", frequency: param(), Q: param(), detune, connect: vi.fn(), disconnect: vi.fn() }) } as unknown as AudioContext;
  const filter = made.samaFilter({ context, id: "f", settings: {}, live: { fired: {}, values: { cut: 1500, res: .7, env: .5, edecay: .4 } }, sample: () => Promise.reject(new Error("none")) });
  const lfoLive = { fired: {}, values: { shape: 0, rate: 2, fade: 0, amount: 1, retrig: 1, phase: 0, out: 0 } };
  const lfo = made.samaLfo({ context, id: "l", settings: {}, live: lfoLive, sample: () => Promise.reject(new Error("none")) });
  clock.currentTime = .5;
  lfo.tick!(0);
  const free = lfoLive.values.out;
  const sweep = filter.prepareTrigger!(48000)!;
  const reset = lfo.prepareTrigger!(48000)!;
  expect(detune.setValueAtTime).toHaveBeenCalledWith(2400, 1);
  expect(detune.linearRampToValueAtTime).toHaveBeenCalledWith(0, 1.4);
  expect(reset.projected).toEqual({ out: 0 });
  lfo.tick!(0);
  expect(lfoLive.values.out).toBeCloseTo(free);
  clock.currentTime = 1.125;
  lfo.tick!(0);
  expect(lfoLive.values.out).toBeCloseTo(Math.sin(2 * Math.PI * 2 * .125));
  sweep.cancel(24000);
  expect(detune.cancelScheduledValues).toHaveBeenCalledWith(1);
  lfoLive.values.retrig = 0;
  expect(lfo.prepareTrigger!(96000)).toBeUndefined();
});
