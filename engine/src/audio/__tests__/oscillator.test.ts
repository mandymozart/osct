import { expect, it, vi } from "vitest";
import { applySound } from "../sound";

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
