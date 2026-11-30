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

describe("all-or-none batch across recipients (#475)", () => {
  const setup = (guardFrames = 512) => {
    const clock = { currentTime: 0, sampleRate: 48000 };
    let wall = 0;
    const deliver = vi.fn(), rejected = vi.fn();
    const transport = new SoundTransport(clock, deliver, { guardFrames, clock: () => wall, rejected });
    const handles: Array<{ who: string; frame: number; cancel: ReturnType<typeof vi.fn> }> = [];
    const wire = (who: string, decide: () => boolean | "throw" = () => true) => ({
      matches: () => true, sounded: vi.fn(),
      prepare: vi.fn(({ frame }: { frame: number }) => {
        const verdict = decide();
        if (verdict === "throw") throw new Error(who + " broke");
        if (!verdict) return undefined;
        const handle = { who, frame, cancel: vi.fn() };
        handles.push(handle);
        return handle;
      }),
    });
    const at = (frame: number) => { clock.currentTime = frame / 48000; };
    const live = () => handles.filter(handle => !handle.cancel.mock.calls.length);
    return { clock, transport, deliver, rejected, handles, wire, at, live, advance: (ms: number) => { wall += ms; } };
  };

  it("prepares every recipient for one frame in one pass and covers all of them at delivery", () => {
    const { transport, deliver, rejected, handles, wire, at } = setup();
    const a = wire("a"), b = wire("b");
    transport.subscribe(a); transport.subscribe(b);
    try {
      transport.enqueue({ ordinal: 1, event: "beat", frame: 4800 });
      expect(handles.map(h => [h.who, h.frame])).toEqual([["a", 4800], ["b", 4800]]);
      at(4801); transport.refill();
      expect(a.sounded).toHaveBeenCalledWith(4800);
      expect(b.sounded).toHaveBeenCalledWith(4800);
      expect([...deliver.mock.calls[0][1]]).toEqual([a, b]);
      expect(rejected).not.toHaveBeenCalled();
    } finally { transport.dispose(); }
  });

  it("a batch retried after a decline and then prepared plays without a report; a terminal decline names the recipient", () => {
    const { transport, rejected, wire, at, live } = setup();
    let ready = false;
    const a = wire("a"), b = { ...wire("b", () => ready), label: "tone2.trigger" };
    transport.subscribe(a); transport.subscribe(b);
    try {
      transport.enqueue({ ordinal: 1, event: "beat", frame: 4800 });
      ready = true; at(1000); transport.refill();
      at(4801); transport.refill();
      expect(a.sounded).toHaveBeenCalledWith(4800);
      expect(b.sounded).toHaveBeenCalledWith(4800);
      expect(rejected).not.toHaveBeenCalled();
      ready = false;
      transport.enqueue({ ordinal: 2, event: "beat", frame: 9600 });
      at(9600 - 512); transport.refill();
      expect(rejected).toHaveBeenCalledWith(expect.objectContaining({ ordinal: 2 }), "declined", "tone2.trigger");
      expect(live().filter(h => h.frame === 9600)).toEqual([]);
    } finally { transport.dispose(); }
  });

  it("rolls a declined pass back, retries before the deadline and is terminal at it", () => {
    const { transport, deliver, rejected, handles, wire, at, live } = setup();
    let ready = false;
    const a = wire("a"), b = wire("b", () => ready);
    transport.subscribe(a); transport.subscribe(b);
    try {
      transport.enqueue({ ordinal: 1, event: "beat", frame: 4800 });
      expect(handles).toHaveLength(1);
      expect(handles[0].cancel).toHaveBeenCalledWith(0);
      ready = true; at(1000); transport.refill();
      expect(live().map(h => h.who)).toEqual(["a", "b"]);
      // a second occurrence whose second recipient never prepares: nothing of it stays, nothing fires late
      ready = false;
      transport.enqueue({ ordinal: 2, event: "beat", frame: 9600 });
      at(9600 - 512); transport.refill();
      expect(rejected).toHaveBeenCalledWith(expect.objectContaining({ ordinal: 2 }), "declined", undefined);
      expect(live().filter(h => h.frame === 9600)).toEqual([]);
      ready = true; at(9601); transport.refill();
      expect(live().filter(h => h.frame === 9600)).toEqual([]);
      const second = deliver.mock.calls.find(([o]) => o.ordinal === 2)!;
      expect(second[1].has(a) && second[1].has(b)).toBe(true);
      expect(b.sounded).not.toHaveBeenCalledWith(9600);
    } finally { transport.dispose(); }
  });

  it("rejects the whole batch when a recipient throws, goes stale, or the pass overruns the guard", () => {
    const { transport, rejected, wire, at, live, advance } = setup();
    const a = wire("a");
    let mode: "ok" | "throw" | "slow" = "throw";
    const b = wire("b", () => { if (mode === "slow") advance(20); return mode === "throw" ? "throw" : true; });
    transport.subscribe(a);
    const leave = transport.subscribe(b);
    try {
      transport.enqueue({ ordinal: 1, event: "beat", frame: 4800 });
      expect(rejected.mock.calls[0][1]).toBe("threw");
      expect(live()).toEqual([]);
      mode = "slow";
      at(9600 - 1200);
      transport.enqueue({ ordinal: 2, event: "beat", frame: 9600 });
      // 20 ms of wall clock is 960 frames: past the deadline (9088), so the start calls may land late – none stays
      expect(rejected.mock.calls[1][1]).toBe("stall");
      expect(live()).toEqual([]);
      mode = "ok";
      transport.enqueue({ ordinal: 3, event: "beat", frame: 14400 });
      expect(live().map(h => h.who)).toEqual(["a", "b"]);
      leave();
      expect(rejected.mock.calls[2][1]).toBe("stale");
      expect(live()).toEqual([]);
    } finally { transport.dispose(); }
  });

  it("is terminal when the batch arrives inside its guard: no recipient prepares", () => {
    const { transport, rejected, wire, deliver, at } = setup();
    const a = wire("a"), b = wire("b");
    transport.subscribe(a); transport.subscribe(b);
    try {
      at(4800 - 100);
      transport.enqueue({ ordinal: 1, event: "beat", frame: 4800 });
      expect(a.prepare).not.toHaveBeenCalled();
      expect(rejected.mock.calls[0][1]).toBe("missed");
      at(4800); transport.refill();
      expect(deliver.mock.calls[0][1].has(a)).toBe(true);
    } finally { transport.dispose(); }
  });

  it("cancels one occurrence by its ordinal and keeps the next queued one; same-frame triggers keep distinct ordinals", () => {
    const { transport, deliver, wire, at, handles } = setup();
    const a = wire("a"), b = wire("b");
    transport.subscribe(a); transport.subscribe(b);
    try {
      transport.enqueue({ ordinal: 1, event: "beat", frame: 4800 });
      transport.enqueue({ ordinal: 2, event: "beat", frame: 4800 });
      expect(() => transport.enqueue({ ordinal: 2, event: "beat", frame: 4800 })).toThrow();
      transport.enqueue({ ordinal: 3, event: "beat", frame: 9600 });
      at(1000);
      transport.cancel(1);
      expect(handles.slice(0, 2).every(h => h.cancel.mock.calls[0]?.[0] === 1000)).toBe(true);
      expect(handles.slice(2).every(h => !h.cancel.mock.calls.length)).toBe(true);
      at(9000); transport.refill();
      expect(handles.filter(h => h.frame === 9600 && !h.cancel.mock.calls.length)).toHaveLength(2);
      at(9601); transport.refill();
      expect(deliver.mock.calls.map(([o]) => o.ordinal)).toEqual([2, 3]);
    } finally { transport.dispose(); }
  });

  it("stops every recipient together past the guard when a cancel comes too late to take the onset back", () => {
    const { transport, wire, at, handles } = setup();
    const a = wire("a"), b = wire("b");
    transport.subscribe(a); transport.subscribe(b);
    try {
      transport.enqueue({ ordinal: 1, event: "beat", frame: 4800 });
      at(4700);
      expect(transport.rebase(1, 9600)).toBe(false);
      transport.cancel(1);
      expect(handles.map(h => h.cancel.mock.calls[0][0])).toEqual([5212, 5212]);
    } finally { transport.dispose(); }
  });

  it("re-prepares a refreshed recipient before the guard and rejects the batch for a refresh inside it", () => {
    const { transport, wire, at, live, rejected } = setup();
    const a = wire("a"), b = wire("b");
    transport.subscribe(a); transport.subscribe(b);
    try {
      transport.enqueue({ ordinal: 1, event: "beat", frame: 4800 });
      at(1000); transport.refresh(b);
      expect(live().map(h => h.who)).toEqual(["a", "b"]);
      expect(b.prepare).toHaveBeenCalledTimes(2);
      at(4400); transport.refresh(a);
      expect(rejected.mock.calls[0][1]).toBe("stale");
      expect(live()).toEqual([]);
    } finally { transport.dispose(); }
  });

  it("takes an ingress batch for exactly its resolved recipients without a second notification", () => {
    const { transport, wire, deliver, at, handles } = setup();
    const a = wire("a"), b = wire("b"), other = wire("other");
    for (const item of [a, b, other]) transport.subscribe(item);
    try {
      const frame = transport.ingressFrame;
      expect(frame).toBe(512 + 960);
      transport.enqueue({ ordinal: 1, event: "tap", frame }, undefined, { recipients: new Set([a, b]), quiet: true });
      expect(handles.map(h => h.who)).toEqual(["a", "b"]);
      at(frame); transport.refill();
      expect(deliver).not.toHaveBeenCalled();
      expect(a.sounded).toHaveBeenCalledWith(frame);
    } finally { transport.dispose(); }
  });
});
