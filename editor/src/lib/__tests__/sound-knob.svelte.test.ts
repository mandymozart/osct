import { flushSync, mount, unmount } from "svelte";
import { expect, it, vi } from "vitest";
import { SOUND_MODULES, type SoundData } from "@shared/types/sound";
import Knob from "../components/faces/Knob.svelte";
import Fields from "../panels/SoundModuleFields.svelte";
import { compoundView } from "../logic/sound-compound";
import { project } from "../logic/project";
import { soundRanges } from "../logic/sound-ranges";

const patch: SoundData = {
  modules: { source: { module: "lfo" }, dial: { module: "macro" }, voice: { module: "sampler" } },
  compounds: {
    inner: { members: ["voice"], interface: { pitch: { at: "voice", item: "pitch" } } },
    outer: { members: ["inner"], interface: { transpose: { at: "inner", item: "pitch" } } },
    oscillator: { members: ["source"], interface: { wave: { at: "source", item: "out" } } },
  },
  links: [
    { from: { at: "oscillator", item: "wave" }, to: { at: "outer", item: "transpose" }, range: [8, -4], depth: -.5, curve: "ease-in" },
    { from: { at: "dial", item: "out" }, to: { at: "voice", item: "pitch" }, depth: .5 },
  ],
};

it("sums both source ranges in destination units through nested aliases and clamps once", () => {
  const range = soundRanges(patch, {});
  expect(range("outer", "transpose", 18)).toEqual([14, 24]);
  expect(range("voice", "pitch", -23)).toEqual([-24, -9]);
  expect(range("voice", "attack", .01)).toBeUndefined();
});

it.each([false, true])("draws separate base, range and changing live dot (compact %s)", async compact => {
  vi.useFakeTimers();
  let live = -1;
  const onchange = vi.fn();
  const ui = mount(Knob, { target: document.body, props: {
    label: "Pan", min: -1, max: 1, value: 0, compact, range: [-1, .5], read: () => live, onchange,
  } });
  try {
    flushSync();
    const knob = document.querySelector<HTMLElement>('[role="slider"]')!;
    const path = (name: string) => knob.querySelector(name)?.getAttribute("d");
    expect(path(".rail")).toContain(" A 15 15 0 1 1 ");
    expect(path(".value-arc")).toContain(" A 15 15 0 0 1 ");
    expect(path(".modulation")).toContain(" A 20 20 0 1 1 ");
    const dot = knob.querySelector("circle")!;
    const start = dot.getAttribute("cx");
    live = .5;
    vi.advanceTimersByTime(80);
    flushSync();
    expect(dot.getAttribute("cx")).not.toBe(start);
    expect(knob.getAttribute("aria-valuenow")).toBe("0");
    expect(onchange).not.toHaveBeenCalled();
  } finally { await unmount(ui); vi.useRealTimers(); }
});

it("supports vertical drag, fine drag and keys, bounds and reset without card actions", async () => {
  const onchange = vi.fn();
  const ui = mount(Knob, { target: document.body, props: {
    label: "Gain", min: 0, max: 1, value: .5, step: .01, reset: .7, onchange,
  } });
  try {
    flushSync();
    const knob = document.querySelector<HTMLElement>('[role="slider"]')!;
    knob.setPointerCapture = vi.fn();
    const pointer = (type: string, y: number, shiftKey = false) => {
      const e = new MouseEvent(type, { clientY: y, shiftKey, bubbles: true });
      Object.defineProperty(e, "pointerId", { value: 4 });
      knob.dispatchEvent(e);
    };
    pointer("pointerdown", 150);
    pointer("pointermove", 75);
    expect(onchange).toHaveBeenLastCalledWith(1);
    pointer("pointermove", 75, true);
    expect(onchange).toHaveBeenLastCalledWith(.625);
    pointer("pointerup", 75);
    const keys = (key: string, shiftKey = false) => knob.dispatchEvent(new KeyboardEvent("keydown", { key, shiftKey, bubbles: true }));
    keys("ArrowUp", true); expect(onchange).toHaveBeenLastCalledWith(.501);
    keys("ArrowLeft"); expect(onchange).toHaveBeenLastCalledWith(.49);
    keys("Home"); expect(onchange).toHaveBeenLastCalledWith(0);
    keys("End"); expect(onchange).toHaveBeenLastCalledWith(1);
    keys("Delete"); expect(onchange).toHaveBeenLastCalledWith(.7);
    const dblclick = new MouseEvent("dblclick", { bubbles: true });
    const entered = vi.fn();
    document.body.addEventListener("dblclick", entered, { once: true });
    try {
      knob.dispatchEvent(dblclick);
      expect(entered).not.toHaveBeenCalled();
      expect(onchange).toHaveBeenLastCalledWith(.7);
    } finally { document.body.removeEventListener("dblclick", entered); }
  } finally { await unmount(ui); }
});

it("groups all exposed sampler knobs including attack, preserves scrub overrides, and shows modulation only on wired knobs", async () => {
  const ui = mount(Fields, { target: document.body, props: {
    module: patch.modules.voice, sound: patch, at: "voice", onchange: vi.fn(),
    read: () => 2, face: { release: { control: "scrub" } },
  } });
  try {
    flushSync();
    const knobs = [...document.querySelectorAll('[role="slider"]')];
    expect(knobs.map(el => el.getAttribute("aria-label"))).toEqual(["pitch", "start", "length", "pan", "volume", "attack"]);
    expect(knobs[0].closest(".knobs")).toBe(knobs[5].closest(".knobs"));
    expect(knobs[0].querySelector(".live-dot")).toBeTruthy();
    expect(knobs[5].querySelector(".modulation")).toBeNull();
    expect(document.querySelector('input[inputmode="decimal"][aria-label="release"]')).toBeTruthy();
    expect(document.querySelector('input[type="range"]')).toBeNull();
  } finally { await unmount(ui); }
});

it.each([false, true])("uses the inherited frequency for rate and its mapped range on the card and Inspector (alias %s)", async alias => {
  const module = { module: "lfo", values: { freq: 2 } };
  const sound: SoundData = {
    modules: { oscillator: module, dial: { module: "macro" } },
    compounds: {
      public: { members: ["oscillator"], interface: { speed: { at: "oscillator", item: "rate" } } },
      source: { members: ["dial"], interface: { signal: { at: "dial", item: "out" } } },
    },
    links: [{ from: { at: "source", item: "signal" }, to: { at: "public", item: "speed" }, range: [-.5, .5] }],
  };
  const projected = project({ scenes: [{ id: "s", label: "Scene", targets: [], sound }] }, { level: "scene", scene: "s" });
  const card = compoundView(projected, sound).nodes.find(n => n.soundAddress === "public");
  expect(card?.exposedItems?.speed).toMatchObject({ value: 2, reset: 2 });
  const name = alias ? "speed" : "rate", at = alias ? "public" : "oscillator";
  expect(soundRanges(sound, {})(at, name, 2)).toEqual([1.5, 2.5]);

  const onchange = vi.fn();
  const ui = mount(Fields, { target: document.body, props: {
    module: alias ? { module: "compound" } : module, sound, at, onchange, onlinks: vi.fn(),
    exposed: alias ? { speed: SOUND_MODULES.lfo.interface.rate } : undefined,
  } });
  try {
    flushSync();
    const knob = document.querySelector<HTMLElement>(`[role="slider"][aria-label="${name}"]`)!;
    expect(knob.getAttribute("aria-valuenow")).toBe("2");
    expect(knob.querySelector(".modulation")).toBeTruthy();
    knob.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(onchange).toHaveBeenCalledWith(alias ? {} : { freq: 2 });
    document.querySelector<HTMLButtonElement>(`[aria-label="Cables for ${name}"]`)!.click();
    flushSync();
    expect(document.querySelector(`section[aria-label="${name} cables"]`)).toBeTruthy();
    const feed = document.querySelector<HTMLSelectElement>(`select[aria-label="Feed ${name}"]`);
    expect(Array.from(feed?.options ?? []).some(option => option.textContent.includes("dial"))).toBe(false);
  } finally { await unmount(ui); }
});

it("removes an authored inherited override on keyboard reset while retaining other settings", async () => {
  const onchange = vi.fn();
  const ui = mount(Fields, { target: document.body, props: {
    module: { module: "lfo", values: { freq: 2, rate: 3, invert: true } }, onchange,
  } });
  try {
    flushSync();
    const rate = document.querySelector<HTMLElement>('[role="slider"][aria-label="rate"]')!;
    expect(rate.getAttribute("aria-valuenow")).toBe("3");
    rate.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true }));
    expect(onchange).toHaveBeenCalledWith({ freq: 2, invert: true });
  } finally { await unmount(ui); }
});

it("resets an unspecified plugin default to bounded zero and treats an event outlet as a meter", async () => {
  const onchange = vi.fn(), fire = vi.fn();
  const ui = mount(Fields, { target: document.body, props: {
    module: { module: "test", values: { angle: 3 } },
    exposed: { angle: { signal: "control", min: 2, max: 6 }, done: { signal: "event", direction: "out" } },
    onchange, ontrigger: fire,
  } });
  try {
    flushSync();
    document.querySelector('[role="slider"][aria-label="angle"]')!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(onchange).toHaveBeenCalledWith({ angle: 2 });
    expect(document.querySelector('canvas[aria-label="done"]')).toBeTruthy();
    expect(document.querySelector('button')).toBeNull();
  } finally { await unmount(ui); }
});
