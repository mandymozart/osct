import { describe, expect, it, vi } from "vitest";
import { applySound } from "../sound";
import { SoundTransport } from "../transport";

const node = () => ({ connect: vi.fn(), disconnect: vi.fn() });
const param = (value = 0) => ({ value, setValueAtTime: vi.fn(), setTargetAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), cancelScheduledValues: vi.fn() });

function mock() {
  const tone = () => ({ ...node(), type: "", frequency: param(), detune: param(), start: vi.fn(), stop: vi.fn(), onended: null });
  const tones: ReturnType<typeof tone>[] = [];
  const sources: { offset: ReturnType<typeof param>; connect: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }[] = [];
  const audio = { currentTime: 0, sampleRate: 48000, state: "running", destination: node(),
    createOscillator() { const t = tone(); tones.push(t); return t; }, createGain: () => ({ ...node(), gain: param(1) }),
    createConstantSource() { const s = { ...node(), offset: param(1), start: vi.fn(), stop: vi.fn() }; sources.push(s); return s; },
    createDynamicsCompressor: () => ({ ...node(), threshold: param(), knee: param(), ratio: param() }),
  };
  return { audio, tones, sources };
}

it("retires only the addressed built-in oscillator through public trigger and stop wires (#440)", () => {
  const { audio, tones, sources } = mock();
  const events = new Map<string, () => void>();
  const graph = applySound({modules: {
    a: {module:"osc", values:{wave:"saw", pitch:220, semi:12, fine:50, attack:.1, length:.4, release:.06}},
    b: {module:"osc", values:{wave:"pulse", pitch:330, length:.5, release:.05}},
  }, links: [["hitA","a","trigger"],["stopA","a","stop"],["hitB","b","trigger"]].map(([event,at,item])=>({from:{event},to:{at,item}}))},
  { context: audio as unknown as AudioContext, sample: vi.fn(), listen(source, fire) {
    events.set(source.event,fire); return () => {events.delete(source.event);};
  } });
  try {
    events.get("hitA")!(); events.get("hitB")!();
    expect(tones.map(t=>t.type)).toEqual(["sawtooth","square"]);
    // pitch and fine are per-instance DC sources into every voice's frequency and detune; semi is the voice's detune
    expect(tones[0].frequency.value).toBe(0);
    expect(tones[0].detune.value).toBe(1200);
    const [pitchA, fineA, pitchB] = sources;
    expect(pitchA.offset.value).toBe(220);
    expect(fineA.offset.value).toBe(50);
    expect(pitchB.offset.value).toBe(330);
    expect(pitchA.connect).toHaveBeenCalledWith(tones[0].frequency);
    expect(fineA.connect).toHaveBeenCalledWith(tones[0].detune);
    expect(pitchB.connect).not.toHaveBeenCalledWith(tones[0].frequency);
    audio.currentTime=.02;
    events.get("stopA")!(); events.get("stopA")!();
    expect(tones[0].stop.mock.calls.flat()).toEqual([.46,.08]);
    audio.currentTime=.04; events.get("hitA")!();
    expect(tones[0].stop).toHaveBeenLastCalledWith(.042);
    audio.currentTime=.2; events.get("hitA")!();
    expect(tones[2].stop).toHaveBeenLastCalledWith(.202);
    expect(tones[1].stop.mock.calls.flat()).toEqual([.55]);
    expect(graph.read("a", "voices")).toBe(3);
    graph.hold(); events.get("hitA")!(); graph.resume();
    expect(tones).toHaveLength(4);
    events.get("hitA")!();
    expect(tones).toHaveLength(5);
  } finally { graph.dispose(); }
  expect(events.size).toBe(0);
  expect(tones.every(t=>t.disconnect.mock.calls.length===1)).toBe(true);
  expect(sources.every(s=>s.stop.mock.calls.length===1)).toBe(true);
});

it("schedules a prepared oscillator onset on its frame and takes a cancelled one back (#440, #450)", () => {
  const { audio, tones } = mock();
  let prepare: ((frame: number) => { cancel(frame: number): void } | undefined) | undefined;
  const graph = applySound({ modules: { a: { module: "osc", values: { length: .1, release: .05 } } },
    links: [{ from: { event: "hit" }, to: { at: "a", item: "trigger" } }] },
  { context: audio as unknown as AudioContext, sample: vi.fn(), listen(_source, _fire, prep) { prepare = prep; return () => {}; } });
  try {
    expect(prepare).toBeDefined();
    const handle = prepare!(4800)!;
    expect(tones[0].start).toHaveBeenCalledWith(.1);
    expect(tones[0].stop).toHaveBeenLastCalledWith(.25);
    handle.cancel(0);
    expect(tones[0].stop).toHaveBeenLastCalledWith(.1);
    audio.currentTime = .5;
    expect(prepare!(4800)).toBeUndefined();
  } finally { graph.dispose(); }
});

const lastStop = (tone: { stop: ReturnType<typeof vi.fn> }) => tone.stop.mock.calls.at(-1)?.[0] as number;

describe("a prepared onset that is taken back leaves the playing note alone (#440, #475)", () => {
  const setup = () => {
    const { audio, tones } = mock();
    const gains: Array<ReturnType<typeof param>> = [];
    audio.createGain = () => { const gain = param(1); gains.push(gain); return { ...node(), gain }; };
    let prepare: ((frame: number) => { cancel(frame: number): void } | undefined) | undefined;
    const events = new Map<string, () => void>();
    const graph = applySound({ modules: { a: { module: "osc", values: { length: .4, release: .06 } } },
      links: [["hit", "trigger"], ["stop", "stop"]].map(([event, item]) => ({ from: { event }, to: { at: "a", item } })) },
    { context: audio as unknown as AudioContext, sample: vi.fn(), listen(source, fire, prep) {
      events.set(source.event, fire);
      if (source.event === "hit") prepare = prep;
      return () => {};
    } });
    // the voice that plays: onset 0, gate-off .4, silent at .46
    events.get("hit")!();
    // the last gain made is the voice's (the instance's output comes first)
    const voiceGain = () => gains[gains.length - 1];
    const first = voiceGain();
    return { audio, tones, graph, events, prepare: (frame: number) => prepare!(frame), first, voiceGain };
  };

  it("a cancel before the onset restores the previous voice's tail, and `stop` still reaches the voice that sounds", () => {
    const { audio, tones, graph, events, prepare, first } = setup();
    try {
      const handle = prepare(4800)!;
      // the previous voice tapers at the prepared onset (.1 + 2 ms) …
      expect(lastStop(tones[0])).toBeCloseTo(.102, 9);
      audio.currentTime = .05;
      // … but until that onset it is still the sounding voice
      expect(graph.read("a", "level")).toBe(1);
      handle.cancel(0);
      // taken back: its note runs to its own end again
      expect(lastStop(tones[0])).toBeCloseTo(.46, 9);
      expect(first.linearRampToValueAtTime).toHaveBeenLastCalledWith(0, .46);
      expect(first.setValueAtTime).toHaveBeenCalledWith(1, .4);
      expect(lastStop(tones[1])).toBeCloseTo(.1, 9);
      audio.currentTime = .2;
      expect(graph.read("a", "level")).toBe(1);
      events.get("stop")!();
      // the stop releases the voice that sounds (from .2 over its .06 release), not the one that never did
      expect(lastStop(tones[0])).toBeCloseTo(.26, 9);
      expect(lastStop(tones[1])).toBeCloseTo(.1, 9);
    } finally { graph.dispose(); }
  });

  it("two queued onsets, the middle one taken back: the playing note comes back only up to the third onset", () => {
    const { audio, tones, graph, prepare, first } = setup();
    try {
      const middle = prepare(4800)!;
      const third = prepare(9600)!;
      // the playing note tapers at .1, the middle one at .2 (both + 2 ms)
      expect(lastStop(tones[0])).toBeCloseTo(.102, 9);
      expect(lastStop(tones[1])).toBeCloseTo(.202, 9);
      audio.currentTime = .05;
      middle.cancel(0);
      // the playing note keeps on – to the third onset, not to its own end (.46), so it does not overlap the third voice
      expect(lastStop(tones[0])).toBeCloseTo(.202, 9);
      expect(first.linearRampToValueAtTime).toHaveBeenLastCalledWith(0, .202);
      expect(first.setValueAtTime).toHaveBeenLastCalledWith(1, .2);
      expect(lastStop(tones[1])).toBeCloseTo(.1, 9);
      // the third taken back too: the playing note runs to its own end again
      third.cancel(0);
      expect(lastStop(tones[0])).toBeCloseTo(.46, 9);
      expect(first.linearRampToValueAtTime).toHaveBeenLastCalledWith(0, .46);
      expect(lastStop(tones[2])).toBeCloseTo(.2, 9);
    } finally { graph.dispose(); }
  });

  it("an onset that was not taken back becomes the sounding voice at its frame", () => {
    const { audio, tones, graph, events, prepare } = setup();
    try {
      prepare(4800);
      audio.currentTime = .15;
      events.get("stop")!();
      expect(lastStop(tones[1])).toBeCloseTo(.21, 9);
      expect(lastStop(tones[0])).toBeCloseTo(.102, 9);
    } finally { graph.dispose(); }
  });

  it("a #475 batch that another recipient declines takes the onset back and keeps the previous note", () => {
    const { audio, tones, graph, prepare } = setup();
    const rejected = vi.fn();
    const transport = new SoundTransport(audio, vi.fn(), { guardFrames: 512, clock: () => 0, rejected });
    transport.subscribe({ matches: () => true, sounded: vi.fn(), prepare: ({ frame }) => prepare(frame) });
    transport.subscribe({ matches: () => true, sounded: vi.fn(), prepare: () => undefined });
    try {
      transport.enqueue({ ordinal: 1, event: "beat", frame: 4800 });
      expect(tones).toHaveLength(2);
      // rolled back: the voice that never sounded stops at its onset, the playing note keeps its own end
      expect(lastStop(tones[1])).toBeCloseTo(.1, 9);
      expect(lastStop(tones[0])).toBeCloseTo(.46, 9);
      audio.currentTime = .2;
      expect(graph.read("a", "level")).toBe(1);
    } finally { transport.dispose(); graph.dispose(); }
  });
});
