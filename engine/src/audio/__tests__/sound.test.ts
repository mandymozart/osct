import { describe, expect, it, vi } from "vitest";
import { applySound, inletValue, lfoWave } from "../sound";

function mockAudio() {
  let level = 0;
  const param = () => ({
    value: 0,
    setValueAtTime: vi.fn(),
    setTargetAtTime: vi.fn(),
  });
  const node = () => ({ connect: vi.fn(), disconnect: vi.fn() });
  const gain = () => ({ ...node(), gain: param() });
  const voices: ReturnType<typeof bufferSource>[] = [];
  function bufferSource() {
    return { ...node(), playbackRate: param(), start: vi.fn(), stop: vi.fn(), buffer: null, onended: null };
  }
  const context = {
    state: "running", currentTime: 0, destination: node(), createGain: gain,
    createStereoPanner: () => ({ ...node(), pan: param() }),
    createAnalyser: () => ({ ...node(), getFloatTimeDomainData: (values: Float32Array) => values.fill(level) }),
    createDynamicsCompressor: () => ({ ...node(), threshold: param(), ratio: param(), knee: param() }),
    createBufferSource: () => { const voice = bufferSource(); voices.push(voice); return voice; },
  } as unknown as AudioContext;
  const sample = async () => ({ duration: 4, sampleRate: 24000 }) as AudioBuffer;
  return { context, sample, voices, signal: (value: number) => { level = value; } };
}

describe("sound graph", () => {
  it("sums, clamps and limits one-input controls", () => {
    expect(inletValue({ signal: "control", min: -1, max: 1 }, .5, [.2, .4])).toBe(1);
    expect(inletValue({ signal: "control", accepts: "one" }, .4, [.1, .3])).toBe(.5);
    expect(lfoWave("sine", .25, 0)).toBe(1);
    expect(lfoWave("square", .75, 0)).toBe(-1);
    expect(lfoWave("saw", .25, 0)).toBe(-.5);
    expect(lfoWave("random", 0, .12)).toBe(.12);
  });

  it("ducks a sampler and releases it when the voice quiets", () => {
    const audio = mockAudio();
    const sound = applySound({
      modules: { voice: { module: "follower" }, duck: { module: "vca" } },
      links: [{ from: { at: "voice", item: "out" }, to: { at: "duck", item: "gain" }, depth: -.8 }],
    }, audio);
    audio.signal(.25);
    for (let i = 0; i < 20; i++) sound.tick(.01);
    expect(sound.live.get("duck")?.values.gain).toBeCloseTo(.2);
    audio.signal(0);
    for (let i = 0; i < 50; i++) sound.tick(.01);
    expect(sound.live.get("duck")?.values.gain).toBeGreaterThan(.95);
    sound.dispose();
    expect(sound.live.size).toBe(0);
  });

  it("holds phase and resumes the sample at its previous playhead", async () => {
    const audio = mockAudio();
    const sound = applySound({
      modules: { cross: { module: "lfo" }, claw: { module: "sampler", values: { sample: "/tide.wav" } } },
      links: [],
    }, { ...audio, page: true });
    await Promise.resolve();
    sound.fire("claw", "trigger");
    sound.tick(.25);
    const before = sound.live.get("cross")?.values.out;
    sound.hold();
    sound.tick(.25);
    sound.fire("claw", "trigger");
    expect(sound.live.get("cross")?.values.out).toBe(before);
    expect(audio.voices).toHaveLength(1);
    sound.resume();
    expect(audio.voices[1].start.mock.calls[0].slice(0, 2)).toEqual([0, .25]);
    sound.tick(.25);
    expect(sound.live.get("cross")?.values.out).not.toBe(before);
    sound.dispose();
    expect(audio.voices[1].stop).toHaveBeenCalled();
  });
});
