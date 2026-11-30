import { afterEach, expect, it, vi } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import { pluginSoundSpecs, type InterfaceItem } from "@shared/types/sound";
import { soundKnobSetting } from "../logic/sound-face";
import Knob from "../components/faces/Knob.svelte";
import type { SamplePeaks } from "../components/faces/sample-waveform";

const load = vi.hoisted(() => vi.fn());
vi.mock("../components/faces/sample-waveform.js", async original => ({
  ...await original<typeof import("../components/faces/sample-waveform")>(), loadSamplePeaks: load,
}));
vi.mock("@engine/content/game-config", () => ({ contentUrl: (url: string) => url }));

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); load.mockReset(); });
function observe() {
  vi.stubGlobal("IntersectionObserver", class {
    constructor(private cb: (entries: {isIntersecting: boolean}[]) => void) {}
    observe() { this.cb([{isIntersecting:true}]); }
    disconnect() {}
  });
}
const peaks = (duration: number): SamplePeaks => ({ duration, sampleRate: 48000, low: Float32Array.of(0), high: Float32Array.of(0) });
const slider = () => document.querySelector<HTMLElement>('[role=slider]')!;
const settle = async () => { await Promise.resolve(); flushSync(); };

it("uses the plugin's named bindings, including legacy sample sources, without changing graph values", () => {
  const spec: InterfaceItem = { signal: "control", min: 0, max: 60 };
  pluginSoundSpecs.set("clipTest", {
    description: "Clip", src: "audio", interface: { cue: spec, span: spec, other: spec },
    displays: { scope: { kind: "sampleWaveform", source: "src", start: "cue", length: "span" } },
  });
  try {
    const clip = { module: "clipTest", values: {sample: "legacy.wav", cue: .3, span: 55} };
    expect(soundKnobSetting(clip, "cue", spec)).toMatchObject({ value: .3, asset: {src:"legacy.wav",role:"start"} });
    expect(soundKnobSetting({...clip,src:"new.wav"}, "span", spec)).toMatchObject({ value: 55, asset: {src:"new.wav",role:"length"} });
    expect(soundKnobSetting(clip, "other", spec).asset).toBeUndefined();
  } finally { pluginSoundSpecs.delete("clipTest"); }
});

it("shows normalized Start in source seconds on a card and saves the normalized position", async () => {
  observe();
  load.mockReturnValue({ready: Promise.resolve(peaks(20)), release() {}});
  const onchange = vi.fn();
  const view = mount(Knob, { target: document.body, props: {
    value: .5, min: 0, max: 1, label: "cue", asset: { src: "one.wav", role: "start" }, compact: true, onchange,
  }});
  try {
    flushSync(); await settle();
    expect(slider().getAttribute("aria-valuetext")).toBe("10 s");
    expect(slider().getAttribute("aria-valuemax")).toBe("20");
    slider().dispatchEvent(new KeyboardEvent("keydown", {bubbles:true, key:"ArrowRight"}));
    expect(onchange.mock.lastCall![0]).toBeCloseTo(.5005);
    slider().dispatchEvent(new KeyboardEvent("keydown", {bubbles:true, key:"End"}));
    expect(onchange).toHaveBeenLastCalledWith(1);
  } finally { await unmount(view); }
});

it("updates Length travel on a file swap without writing back the shorter duration", async () => {
  observe();
  const old = Promise.withResolvers<SamplePeaks>();
  const releaseOld = vi.fn();
  load.mockReturnValueOnce({ready:old.promise,release:releaseOld}).mockReturnValue({ready:Promise.resolve(peaks(12)),release() {}});
  let src = $state("first.wav");
  const onchange = vi.fn();
  const view = mount(Knob, { target: document.body, props: {
    value: 55, min: .05, max: 60, unit: "s", reset: 1.8, label: "duration",
    get asset() { return {src,role:"length" as const}; }, onchange,
  }});
  try {
    flushSync();
    expect(slider().getAttribute("aria-valuetext")).toBe("55 s");
    src = "next.wav"; flushSync(); await settle();
    old.resolve(peaks(50)); await settle();
    expect(releaseOld).toHaveBeenCalled();
    expect(slider().getAttribute("aria-valuemax")).toBe("12");
    expect(slider().getAttribute("aria-valuetext")).toBe("12 s");
    expect(slider().title).toContain("55 s");
    expect(onchange).not.toHaveBeenCalled();
    slider().dispatchEvent(new KeyboardEvent("keydown", {bubbles:true, key:"ArrowLeft"}));
    expect(onchange).toHaveBeenLastCalledWith(11.99);
    slider().dispatchEvent(new KeyboardEvent("keydown", {bubbles:true, key:"End"}));
    expect(onchange).toHaveBeenLastCalledWith(12);
  } finally { await unmount(view); }
});
