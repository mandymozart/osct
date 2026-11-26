import { flushSync, mount, unmount } from "svelte";
import { expect, it, vi } from "vitest";
import type { SoundPore } from "@shared/types/sound";
import type { Stage } from "../stage/stage.svelte";
import FaceControl from "../components/faces/FaceControl.svelte";
import BodyFace from "../panels/BodyFace.svelte";

function input(label: string) {
  return document.querySelector<HTMLInputElement>(`input[inputmode="decimal"][aria-label="${label}"]`)!;
}

function type(field: HTMLInputElement, value: string, key = "Enter") {
  field.focus();
  field.value = value;
  field.dispatchEvent(new Event("input", { bubbles: true }));
  field.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  flushSync();
}

it("commits a valid body range once and keeps the saved pair when an edit crosses its other end", async () => {
  const original: SoundPore = { item: "freq", meshes: ["cross"], gesture: "turn", range: [0, 1] };
  let pores = $state<SoundPore[]>([original]);
  const onchange = vi.fn((next: SoundPore[]) => { pores = next; });
  const ui = mount(BodyFace, { target: document.body, props: {
    stage: { timeline: () => undefined } as unknown as Stage, target: "screen", path: [0],
    get module() { return { type: "sound" as const, module: "lfo", body: { pores } }; }, onchange,
  }});
  try {
    flushSync();
    const min = input("freq range minimum"), max = input("freq range maximum");
    expect(min).toBeTruthy(); expect(max).toBeTruthy();
    type(min, "1");
    expect(onchange).not.toHaveBeenCalled();
    expect(min.value).toBe("0");
    type(min, ".99");
    expect(onchange).toHaveBeenCalledExactlyOnceWith([{ ...original, range: [.99, 1] }]);
    min.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    flushSync();
    expect(onchange).toHaveBeenCalledTimes(1);
    expect(min.value).toBe("0.99");
    type(max, "-2");
    expect(max.value).toBe("1");
    expect(onchange).toHaveBeenCalledTimes(1);
    const frame = min.closest<HTMLElement>('[role="group"]')!;
    const drag = (name: string, x: number) => frame.dispatchEvent(new PointerEvent(name, { pointerId: 3, button: 0, clientX: x, clientY: 10, bubbles: true }));
    drag("pointerdown", 10); drag("pointermove", 30); drag("pointerup", 30); flushSync();
    expect(onchange).toHaveBeenCalledTimes(1);
    expect(min.value).toBe("0.99");
    const spring = document.querySelector<HTMLButtonElement>('[role="switch"][aria-label="freq spring"]')!;
    spring.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }));
    flushSync();
    expect(onchange).toHaveBeenCalledTimes(2);
    expect(pores[0]).toEqual({ ...original, range: [.99, 1], spring: true });
  } finally { await unmount(ui); }
});

it("uses the shared scrub field for a face patch and commits keyboard edits inside its bounds", async () => {
  const change = vi.fn();
  const ui = mount(FaceControl, {target: document.body, props: {
    kind: "scrub", label: "Length", value: .25, spec: { signal: "control", min: .01, max: 2, unit: "s" }, change, fire: vi.fn(),
  }});
  try {
    flushSync();
    const field = input("Length");
    expect(field).toBeTruthy();
    type(field, "3");
    expect(change).not.toHaveBeenCalled();
    expect(field.value).toBe("0.25");
    type(field, "1.25", "Escape");
    expect(change).not.toHaveBeenCalled();
    type(field, "1.25");
    expect(change).toHaveBeenCalledExactlyOnceWith(1.25);
  } finally { await unmount(ui); }
});
function openForTyping(field: HTMLInputElement) {
  const frame = field.closest<HTMLElement>('[role="group"]')!;
  for (const name of ["pointerdown", "pointerup"]) {
    frame.dispatchEvent(new PointerEvent(name, { pointerId: 2, button: 0, clientX: 10, clientY: 10, bubbles: true }));
  }
  field.focus();
  flushSync();
}

it("keeps both precise body limits when a scrub is opened, blurred or cancelled", async () => {
  const pore: SoundPore = { item: "freq", meshes: ["cross"], gesture: "turn", range: [.004, .00987654321] };
  const onchange = vi.fn();
  const ui = mount(BodyFace, { target: document.body, props: {
    stage: { timeline: () => undefined } as unknown as Stage, target: "screen", path: [0],
    module: { type: "sound", module: "lfo", body: { pores: [pore] } }, onchange,
  }});
  try {
    flushSync();
    const min = input("freq range minimum"), max = input("freq range maximum");
    expect(min.value).toBe("0.004");
    expect(max.value).toBe("0.00987654321");
    openForTyping(min);
    min.blur(); flushSync();
    expect(min.value).toBe("0.004");
    expect(onchange).not.toHaveBeenCalled();
    openForTyping(max);
    expect(max.value).toBe("0.00987654321");
    type(max, ".5", "Escape");
    expect(max.value).toBe("0.00987654321");
    openForTyping(max);
    expect(max.value).toBe("0.00987654321");
    max.blur(); flushSync();
    expect(onchange).not.toHaveBeenCalled();
    openForTyping(min);
    type(min, ".00412345678");
    expect(onchange).toHaveBeenCalledExactlyOnceWith([{ ...pore, range: [.00412345678, .00987654321] }]);
  } finally { await unmount(ui); }
});

it("edits the exact attack even when the scrub step has fewer decimals", async () => {
  const change = vi.fn();
  const ui = mount(FaceControl, { target: document.body, props: {
    kind: "scrub", label: "Attack", value: .002, spec: { signal: "control", min: .002, max: 1, unit: "s" }, change, fire: vi.fn(),
  }});
  try {
    flushSync();
    const field = input("Attack");
    expect(field.value).toBe("0.002");
    openForTyping(field);
    expect(field.value).toBe("0.002");
    field.blur(); flushSync();
    openForTyping(field);
    type(field, ".012", "Escape");
    expect(field.value).toBe("0.002");
    openForTyping(field);
    expect(field.value).toBe("0.002");
    field.blur(); flushSync();
    expect(change).not.toHaveBeenCalled();
  } finally { await unmount(ui); }
});
