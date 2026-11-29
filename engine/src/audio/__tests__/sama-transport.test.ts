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
