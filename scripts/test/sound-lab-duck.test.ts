import { readFileSync } from "node:fs";
import { load } from "js-yaml";
import { expect, it, vi } from "vitest";

import type { SoundData, SoundModuleSpec } from "../../shared/types/sound";
import type { SoundFactory } from "../../engine/src/audio/runtime";

const fixture = new URL("../../fixtures/sound-lab/", import.meta.url);
const scene = load(readFileSync(new URL("scenes/the-switch/scene.yaml", fixture), "utf8")) as { logic: { sound: SoundData } };
const { modules, links } = scene.logic.sound;

it("sends video straight to Master and ducks every background source on Page", () => {
  expect(modules.voice.module).toBe("voiceSidechain");
  const routes = (at: string, item: string) => links.filter(w => "item" in w.from && w.from.at === at && w.from.item === item)
    .map(w => [w.to.at, w.to.item]);
  expect(routes("screen", "out")).toEqual(expect.arrayContaining([["master", "in"], ["voice", "in"]]));
  expect(routes("screen", "out")).toHaveLength(2);
  expect(routes("screen/2", "out")).toEqual([["duck", "in"]]);
  expect(routes("duck", "out")).toEqual([["page", "in"]]);
  expect(routes("voice", "out")).toEqual([["page", "gain"]]);
  expect(links.some(w => w.to.at === "master" && w.to.item === "gain")).toBe(false);
});

it("keys reduction from voice RMS and releases when the threshold rises or voice stops", async () => {
  const { register } = await import(new URL("plugins/voice-sidechain/index.ts", fixture).href);
  const registerSoundModule = vi.fn<(name: string, spec: SoundModuleSpec, factory: SoundFactory) => void>();
  register({ registerSoundModule });
  const [name, spec, factory] = registerSoundModule.mock.calls[0];
  expect(name).toBe(modules.voice.module);
  expect(spec.interface.threshold.unit).toBe("dBFS");
  const values = Object.fromEntries(Object.entries(spec.interface).map(([key, item]) => [key, item.default ?? 0]));
  let level = 0;
  const analyser = { getFloatTimeDomainData: (frame: Float32Array) => frame.fill(level), disconnect: vi.fn() };
  const detector = factory({context: { createAnalyser: () => analyser } as unknown as AudioContext, live: {values, fired: {}}, id: "voice", settings: {}, sample: vi.fn()});
  const settle = () => { for (let i = 0; i < 180; i++) detector.tick!(1 / 60); return values.out; };
  level = .01; // -40 dBFS
  expect(settle()).toBeCloseTo(0);
  level = .1;  // -20 dBFS
  expect(settle()).toBeCloseTo(1);
  values.threshold = -12;
  expect(settle()).toBeCloseTo(0);
  values.threshold = -30;
  expect(settle()).toBeCloseTo(1);
  level = 0;
  expect(settle()).toBeCloseTo(0);
  detector.dispose();
  expect(analyser.disconnect).toHaveBeenCalledOnce();
});
