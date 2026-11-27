import { expect, it, vi } from "vitest";
import type { SoundFactory } from "../../engine/src/audio/runtime";
import { soundSpecProblems, type SoundModuleSpec } from "../../shared/types/sound";

async function sampler() {
  const { register } = await import(new URL("../../fixtures/sound-lab/plugins/sampler/index.ts", import.meta.url).href);
  const registerSoundModule = vi.fn<(name: string, spec: SoundModuleSpec, factory: SoundFactory) => void>();
  register({ registerSoundModule });
  return registerSoundModule.mock.calls[0];
}

it("registers a waveform with source and optional bindings, independently of the module name", async () => {
  const [, spec] = await sampler();
  const waveform = spec.displays?.waveform;
  expect(waveform).toMatchObject({ kind: "sampleWaveform", source: "src", length: "length", playhead: "playhead" });
  expect(spec.interface.length.max).toBe(60);
  expect(soundSpecProblems("anotherSampler", spec)).toEqual([]);
  const withDisplay = (display: object, name = "preview") => ({ ...spec, displays: { [name]: display } });
  expect(soundSpecProblems("anotherSampler", withDisplay({ kind: "sampleWaveform", source: "src" }))).toEqual([]);
  for (const patch of [{ source: "missing" }, { kind: "missing" }, { length: "trigger" }, { start: "out" }, { attack: "missing" }, { playhead: "volume" }]) {
    expect(soundSpecProblems("anotherSampler", withDisplay({ ...waveform, ...patch }))).not.toEqual([]);
  }
  expect(soundSpecProblems("anotherSampler", { ...spec, src: undefined })).not.toEqual([]);
  expect(soundSpecProblems("anotherSampler", withDisplay(waveform!, "pitch"))).not.toEqual([]);
});

it("reports the most recent active voice in original-file coordinates across reverse, hold and end", async () => {
  const [, spec, factory] = await sampler();
  const param = () => ({ value: 0, setValueAtTime: vi.fn(), setTargetAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), cancelScheduledValues: vi.fn(), cancelAndHoldAtTime: vi.fn() });
  const node = () => ({ connect: vi.fn(), disconnect: vi.fn() });
  const buffer = () => ({ duration: 10, numberOfChannels: 1, sampleRate: 10, length: 100, getChannelData: () => new Float32Array(100) });
  const sources: { onended: null | (() => void) }[] = [];
  const context = {
    state: "running", currentTime: 0, sampleRate: 48000, createStereoPanner: () => ({ ...node(), pan: param() }),
    createGain: () => ({ ...node(), gain: param() }), createBuffer: buffer,
    createBufferSource() {
      const source = { ...node(), playbackRate: param(), onended: null, start: vi.fn(), stop: vi.fn() };
      sources.push(source);
      return source;
    },
  };
  const values = Object.fromEntries(Object.entries(spec.interface).map(([name, port]) => [name, port.default ?? 0]));
  values.start = .2;
  const player = factory({ context: context as unknown as AudioContext, live: { values, fired: {} }, settings: {}, src: "a.wav", id: "sample", sample: async () => buffer() as unknown as AudioBuffer });
  await Promise.resolve();
  expect(player.read?.("playhead")).toBeUndefined();
  player.fire!("trigger");
  context.currentTime += .5;
  player.tick!(.5);
  expect(player.read?.("playhead")).toBeCloseTo(.25);
  player.fire!("reverse");
  expect(player.read?.("reversed")).toBe(1);
  expect(player.read?.("playhead")).toBeCloseTo(.25);
  player.fire!("trigger");
  expect(player.read?.("playhead")).toBeCloseTo(.8);
  context.currentTime += .5;
  player.tick!(.5);
  expect(player.read?.("playhead")).toBeCloseTo(.75);
  player.hold!();
  context.currentTime += 3;
  expect(player.read?.("playhead")).toBeCloseTo(.75);
  player.resume!();
  sources.at(-1)!.onended!();
  expect(player.read?.("playhead")).toBeCloseTo(.3);
  sources.at(-2)!.onended!();
  expect(player.read?.("playhead")).toBeUndefined();
  // The source rate eases exponentially from 1x to 2x. Clock reads also advance between scene ticks.
  values.pitch = 0;
  player.fire!("reverse");
  player.fire!("trigger");
  values.pitch = 12;
  player.tick!(0);
  context.currentTime += .1;
  const travelled = .2 - .02 * (1 - Math.exp(-5));
  expect(player.read?.("playhead")).toBeCloseTo(.2 + travelled / 10, 6);
  const latest = sources.at(-1)!;
  player.hold!();
  latest.onended!(); // A fading held voice leaves the tail set, but remains resumable.
  expect(player.read?.("playhead")).toBeCloseTo(.2 + travelled / 10, 6);
  player.dispose();
  expect(player.read?.("playhead")).toBeUndefined();
});
