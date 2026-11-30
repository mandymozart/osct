import { flushSync, mount, unmount } from "svelte";
import { expect, it, vi } from "vitest";
import StickPad from "../components/faces/StickPad.svelte";

it.each(["mouse", "touch"])("places and drags both Stick axes on the captured %s pointer", async pointerType => {
  let x = $state(0), y = $state(0);
  const change = vi.fn((point: { x: number; y: number }) => { x = point.x; y = point.y; });
  const ui = mount(StickPad, { target: document.body, props: {
    get x() { return x; }, get y() { return y; }, disabled: false, change,
  } });
  try {
    flushSync();
    const pad = document.querySelector<HTMLButtonElement>('button[aria-label="XY pad"]')!;
    const dot = pad.querySelector<HTMLElement>(".xy-dot")!;
    vi.spyOn(pad, "getBoundingClientRect").mockReturnValue(new DOMRect(50, 100, 80, 80));
    pad.setPointerCapture = vi.fn();
    pad.hasPointerCapture = vi.fn(() => true);
    pad.releasePointerCapture = vi.fn();
    const point = (type: string, clientX: number, clientY: number, pointerId = 2) => {
      pad.dispatchEvent(new PointerEvent(type, { pointerType, pointerId, clientX, clientY, button: 0, bubbles: true }));
      flushSync();
    };
    expect([dot.style.left, dot.style.top]).toEqual(["50%", "50%"]);
    point("pointerdown", 90, 140);
    expect(pad.setPointerCapture).toHaveBeenCalledWith(2);
    expect(change).toHaveBeenLastCalledWith({ x: 0, y: 0 });
    point("pointermove", 70, 120);
    expect(change).toHaveBeenLastCalledWith({ x: -.5, y: .5 });
    expect([dot.style.left, dot.style.top]).toEqual(["25%", "25%"]);
    point("pointermove", 0, 210, 3);
    expect(change).toHaveBeenCalledTimes(2);
    point("pointerup", 155, 55);
    expect(change).toHaveBeenLastCalledWith({ x: 1, y: 1 });
    expect([dot.style.left, dot.style.top]).toEqual(["100%", "0%"]);
    expect(pad.releasePointerCapture).toHaveBeenCalledWith(2);
    point("pointermove", 90, 140);
    expect(change).toHaveBeenCalledTimes(3);

    point("pointerdown", 50, 180);
    expect(change).toHaveBeenLastCalledWith({ x: -1, y: -1 });
    point("pointercancel", 90, 140);
    expect(change).toHaveBeenCalledTimes(4);
    expect(pad.releasePointerCapture).toHaveBeenCalledTimes(2);

    x = .25;
    flushSync();
    expect([dot.style.left, dot.style.top]).toEqual(["62.5%", "100%"]);
    y = -.25;
    flushSync();
    expect([dot.style.left, dot.style.top]).toEqual(["62.5%", "62.5%"]);
  } finally {
    await unmount(ui);
  }
});

it("shows effective control values without using them as the authored keyboard base", async () => {
  vi.useFakeTimers();
  let intersect: IntersectionObserverCallback;
  const disconnect = vi.fn();
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: IntersectionObserverCallback) { intersect = callback; }
    observe() {}
    disconnect = disconnect;
  });
  const effective: { x?: number; y?: number } = { x: 0, y: 1 };
  const read = vi.fn((axis: "x" | "y") => effective[axis]);
  const change = vi.fn();
  const ui = mount(StickPad, { target: document.body, props: { x: -.5, y: .25, disabled: false, read, change } });
  const visibility = (isIntersecting: boolean) => {
    intersect([{ isIntersecting } as IntersectionObserverEntry], {} as IntersectionObserver);
    flushSync();
  };
  try {
    flushSync();
    const pad = document.querySelector<HTMLButtonElement>('button[aria-label="XY pad"]')!;
    const dot = pad.querySelector<HTMLElement>(".xy-dot")!;
    expect(read).not.toHaveBeenCalled();
    expect([dot.style.left, dot.style.top]).toEqual(["25%", "37.5%"]);

    visibility(true);
    expect([dot.style.left, dot.style.top]).toEqual(["50%", "0%"]);
    effective.x = .5;
    effective.y = undefined;
    vi.advanceTimersByTime(80);
    flushSync();
    expect([dot.style.left, dot.style.top]).toEqual(["75%", "37.5%"]);
    expect(change).not.toHaveBeenCalled();

    pad.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(change).toHaveBeenCalledExactlyOnceWith({ x: -.4, y: .25 });
    visibility(false);
    read.mockClear();
    vi.advanceTimersByTime(160);
    expect(read).not.toHaveBeenCalled();
    expect([dot.style.left, dot.style.top]).toEqual(["25%", "37.5%"]);
  } finally {
    await unmount(ui);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
  expect(disconnect).toHaveBeenCalledOnce();
});
