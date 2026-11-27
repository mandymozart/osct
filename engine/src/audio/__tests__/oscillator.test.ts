import { expect, it, vi } from "vitest";
import { installPlugin, uninstallPlugin } from "../../scene/plugins";
import { applySound } from "../sound";
import { register } from "../../../../fixtures/sound-lab/plugins/osc";

it("retires only the addressed oscillator through public trigger and stop wires", () => {
  const node = () => ({ connect: vi.fn(), disconnect: vi.fn() });
  const param = () => ({ value: 0, setValueAtTime: vi.fn(), setTargetAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), cancelScheduledValues: vi.fn() });
  const tone = () => ({ ...node(), type: "", frequency: param(), start: vi.fn(), stop: vi.fn(), onended: null });
  const tones: ReturnType<typeof tone>[] = [];
  const audio = { currentTime: 0, sampleRate: 48000, state: "running", destination: node(),
    createOscillator() { const t = tone(); tones.push(t); return t; }, createGain: () => ({ ...node(), gain: param() }),
    createDynamicsCompressor: () => ({ ...node(), threshold: param(), knee: param(), ratio: param() }),
  };
  const events = new Map<string, () => void>();
  installPlugin("sourceProof", { register });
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
    expect(tones[0].frequency.value).toBeCloseTo(220 * 2 ** (12.5 / 12));
    audio.currentTime=.02;
    events.get("stopA")!(); events.get("stopA")!();
    expect(tones[0].stop.mock.calls.flat()).toEqual([.46,.08]);
    audio.currentTime=.04; events.get("hitA")!();
    expect(tones[0].stop).toHaveBeenLastCalledWith(.042);
    audio.currentTime=.2; events.get("hitA")!();
    expect(tones[2].stop).toHaveBeenLastCalledWith(.202);
    expect(tones[1].stop.mock.calls.flat()).toEqual([.55]);
    graph.hold(); events.get("hitA")!(); graph.resume();
    expect(tones).toHaveLength(4);
    events.get("hitA")!();
    expect(tones).toHaveLength(5);
  } finally { graph.dispose(); uninstallPlugin("sourceProof"); }
  expect(events.size).toBe(0);
  expect(tones.every(t=>t.disconnect.mock.calls.length===1)).toBe(true);
});
