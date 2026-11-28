import { describe, expect, it, vi } from "vitest";
import { register } from "../../../../fixtures/sound-lab/plugins/sampler";
import { sampler } from "../sampler";
import type { Factory } from "../runtime";
import { SoundTransport } from "../transport";

describe("predictable sampler trigger", () => {
  let librarySampler: Factory;
  register({ registerSoundModule: (_name: string, _spec: unknown, factory: Factory) => { librarySampler = factory; } } as Parameters<typeof register>[0]);
  for (const [name, factory] of [["library", librarySampler!], ["engine", sampler]] as const) {
    it(name + " replaces a prepared voice without replaying it at dispatch", async () => {
      const start = vi.fn(), stop = vi.fn();
      const param = () => ({ value: 1, linearRampToValueAtTime: vi.fn(), cancelAndHoldAtTime: vi.fn(), setTargetAtTime: vi.fn(), setValueAtTime: vi.fn() });
      const node = () => ({ connect: vi.fn(), disconnect: vi.fn() });
      const clock = { currentTime: 0, sampleRate: 48000, state: "running",
        createStereoPanner: () => ({ ...node(), pan: param() }),
        createGain: () => ({ ...node(), gain: param() }),
        createBufferSource: () => ({ ...node(), playbackRate: param(), start, stop }),
      };
      const context = clock as unknown as AudioContext;
      const live = { fired: {}, values: { pitch: 0, start: 0, length: 1, release: .1, attack: .01, volume: 1, pan: 0 } };
      const voice = factory({ context, id: "sample", settings: { sample: "hit" }, live,
        sample: async () => ({ duration: 4, sampleRate: 48000 }) as AudioBuffer });
      await Promise.resolve();
      const dispatch = vi.fn();
      const transport = new SoundTransport(context, (_, covered) => {
        dispatch();
        if (!covered.has(wire)) voice.fire!("trigger");
      });
      const wire = { matches: () => true, prepare: ({frame}: {frame:number}) => voice.prepareTrigger!(frame) };
      transport.subscribe(wire);
      try {
        transport.enqueue({ event: "beat", ordinal: 1, frame: 12000 });
        voice.fire!("trigger");
        live.values.start = .5;
        transport.refresh(wire);
        expect(stop.mock.calls.filter(([at]) => at === 0)).toHaveLength(1);
        expect(start.mock.calls.map(args => args.slice(0,2))).toEqual([[.25,0],[0,0],[.25,2]]);
        expect(dispatch).not.toHaveBeenCalled();
        clock.currentTime = .25;
        transport.refill();
        expect(dispatch).toHaveBeenCalledOnce();
        expect(start).toHaveBeenCalledTimes(3);
      } finally {
        transport.dispose();
        voice.dispose();
      }
    });
  }
});

it("rebases one ordinal at the boundary and refuses retrospective tempo edits", () => {
  const clock = {currentTime:0,sampleRate:48000};
  const frames: number[] = [];
  const cancel = vi.fn();
  const deliver = vi.fn();
  const transport = new SoundTransport(clock, deliver);
  transport.subscribe({ matches:()=>true, prepare:event=>{ frames.push(event.frame); return {cancel}; } });
  try {
    transport.enqueue({event:"beat",ordinal:1,frame:2048});
    expect(transport.rebase(1,4096,2048)).toBe(true);
    expect(cancel).toHaveBeenCalledWith(2048);
    expect(frames).toEqual([2048,4096]);
    clock.currentTime = 4097/48000;
    expect(transport.rebase(1,8192)).toBe(false);
    transport.refill();
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(deliver.mock.calls[0][0]).toMatchObject({ordinal:1,frame:4096});
  } finally { transport.dispose(); }
});

it("delivers the due notification once when tail cancellation arrives after onset", () => {
  const clock = {currentTime:0,sampleRate:48000};
  const cancel = vi.fn(), deliver = vi.fn(), settled = vi.fn();
  const transport = new SoundTransport(clock, deliver);
  const wire = {matches:()=>true,prepare:vi.fn(()=>({cancel}))};
  transport.subscribe(wire);
  try {
    transport.enqueue({ordinal:1,event:"beat",frame:2048},settled);
    clock.currentTime=2049/48000;
    transport.cancel(1);
    transport.refill();
    expect(cancel).toHaveBeenCalledWith(2049);
    expect(wire.prepare).toHaveBeenCalledTimes(1);
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(deliver.mock.calls[0][1].has(wire)).toBe(true);
    expect(settled).toHaveBeenCalledOnce();
  } finally {transport.dispose();}
});

it("keeps a future cancellation owned until earlier retirement", () => {
  const clock={currentTime:0,sampleRate:48000};
  const stop=vi.fn(),deliver=vi.fn(),settled=vi.fn();
  const t=new SoundTransport(clock,deliver);
  t.subscribe({matches:()=>true,prepare:()=>({cancel:stop})});
  try {
    t.enqueue({ordinal:1,event:"beat",frame:4096},settled);
    t.cancel(1,4096);
    expect(settled).not.toHaveBeenCalled();
    clock.currentTime=2048/48000;
    t.cancel(1);
    expect(stop.mock.calls).toEqual([[4096],[2048]]);
    expect(settled).toHaveBeenCalledOnce();
    clock.currentTime=4097/48000;
    t.refill();
    expect(deliver).not.toHaveBeenCalled();
  } finally {t.dispose();}
});

it("retries decoding within the horizon and suppresses a late unavailable leaf", () => {
  const clock={currentTime:0,sampleRate:48000};
  let decoded=false;
  const play=vi.fn(),deliver=vi.fn();
  const t=new SoundTransport(clock,deliver);
  const wire={matches:()=>true,prepare:()=>{if(decoded){play();return {cancel:vi.fn()};}}};
  t.subscribe(wire);
  try {
    t.enqueue({ordinal:1,event:"beat",frame:2048});
    decoded=true;clock.currentTime=1024/48000;t.refill();
    clock.currentTime=2048/48000;t.refill();
    expect(play).toHaveBeenCalledOnce();
    decoded=false;t.enqueue({ordinal:2,event:"beat",frame:4096});
    clock.currentTime=4097/48000;t.refill();
    decoded=true;t.refill();
    expect(play).toHaveBeenCalledOnce();
    expect(deliver).toHaveBeenCalledTimes(2);
    expect(deliver.mock.calls[1][1].has(wire)).toBe(true);
  } finally {t.dispose();}
});

it("allows the ordinary listener to cancel the sounding tail and records only played triggers", () => {
  const clock = {currentTime:0,sampleRate:48000};
  const cancel = vi.fn(), sounded = vi.fn(), settled = vi.fn();
  const handle = {active:true, cancel};
  const prepare = vi.fn(() => handle);
  const deliver = vi.fn(() => transport.cancel(1));
  const transport = new SoundTransport(clock, deliver);
  transport.subscribe({matches:()=>true, prepare, sounded});
  try {
    transport.enqueue({ordinal:1,event:"beat",frame:2048},settled);
    expect(sounded).not.toHaveBeenCalled();
    clock.currentTime=2050/48000;
    transport.refill();
    expect(cancel).toHaveBeenCalledWith(2050);
    expect(sounded).toHaveBeenCalledExactlyOnceWith(2048);
    expect(deliver).toHaveBeenCalledOnce();
    expect(prepare).toHaveBeenCalledOnce();
    expect(settled).not.toHaveBeenCalled();
    handle.active=false;
    transport.refill();
    expect(settled).toHaveBeenCalledOnce();
    transport.enqueue({ordinal:2,event:"beat",frame:4096});
    transport.cancel(2);
    clock.currentTime=4097/48000;
    transport.refill();
    expect(sounded).toHaveBeenCalledTimes(1);
  } finally { transport.dispose(); }
});

it("reads a rendered receipt before delivery, excluding a cancelled or replaced receipt", () => {
  const clock = { currentTime: 0, sampleRate: 48000 };
  const deliver = vi.fn();
  const transport = new SoundTransport(clock, deliver);
  const sounded = vi.fn();
  const wire = { matches: () => true, sounded, prepare: vi.fn(() => ({ cancel: vi.fn() })) };
  const replacement = { ...wire, prepare: vi.fn(() => ({ cancel: vi.fn() })) };
  const unsubscribe = transport.subscribe(wire);
  const frame = (value: number) => { clock.currentTime = value / clock.sampleRate; };
  try {
    transport.enqueue({ ordinal: 1, event: "beat", frame: 1024 });
    transport.cancel(1);
    frame(1280);
    expect(transport.renderedFrame(wire)).toBeUndefined();
    transport.enqueue({ ordinal: 2, event: "beat", frame: 3072 });
    expect(transport.renderedFrame(wire)).toBeUndefined();
    frame(3200);
    expect(transport.renderedFrame(wire)).toBe(3072);
    expect(sounded).not.toHaveBeenCalled();
    expect(deliver).not.toHaveBeenCalled();
    frame(3584);
    transport.refill();
    expect(sounded).toHaveBeenCalledExactlyOnceWith(3072);
    expect(deliver).toHaveBeenCalledOnce();

    transport.enqueue({ ordinal: 3, event: "beat", frame: 4096 });
    unsubscribe();
    transport.subscribe(replacement);
    frame(4352);
    transport.refill();
    expect(replacement.prepare).not.toHaveBeenCalled();
    expect(deliver.mock.calls[1][2].has(replacement)).toBe(false);
    expect(transport.renderedFrame(replacement)).toBeUndefined();

    transport.enqueue({ ordinal: 4, event: "beat", frame: 4608 });
    transport.retire(4);
    frame(4864);
    transport.refill();
    expect(deliver).toHaveBeenCalledTimes(2);
  } finally { transport.dispose(); }
});
