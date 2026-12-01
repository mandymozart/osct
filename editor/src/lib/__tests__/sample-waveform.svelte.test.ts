import { flushSync, mount, unmount } from "svelte";
import { expect, it, vi } from "vitest";
import SampleWaveform from "../components/faces/SampleWaveform.svelte";
import type { SamplePeaks } from "../components/faces/sample-waveform";

const load = vi.hoisted(() => vi.fn<(url: string) => {ready: Promise<SamplePeaks>; release(): void}>());
vi.mock("../components/faces/sample-waveform.js", async original => ({
  ...await original<typeof import("../components/faces/sample-waveform")>(), loadSamplePeaks: load,
}));

it("updates the live window and playhead on their own layer and releases a replaced file", async () => {
  vi.useFakeTimers();
  let show!: (visible: boolean) => void;
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: (entries: {isIntersecting: boolean}[]) => void) { show = visible => callback([{isIntersecting: visible}]); }
    observe() {} disconnect() {}
  });
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(100);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(40);
  const context = () => ({
    clearRect: vi.fn(), fillRect: vi.fn(), setTransform: vi.fn(), beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, fill() {},
  });
  const trace = context(), overlay = context();
  vi.spyOn(HTMLCanvasElement.prototype as { getContext(type: "2d"): CanvasRenderingContext2D | null }, "getContext").mockReturnValueOnce(trace as unknown as CanvasRenderingContext2D)
    .mockReturnValue(overlay as unknown as CanvasRenderingContext2D);
  const old = Promise.withResolvers<SamplePeaks>();
  const peaks = { duration: 8, sampleRate: 44100, low: Float32Array.of(-.25), high: Float32Array.of(.8) };
  const releaseOld = vi.fn();
  load.mockReturnValueOnce({ready: old.promise, release: releaseOld})
    .mockReturnValue({ready: Promise.resolve(peaks), release() {}});
  let src = $state("first.wav");
  const live: Record<string, number> = { start: 0, length: 2, position: -1 };
  const view = mount(SampleWaveform, {target: document.body, props: {
    get src() { return src; },
    display: {kind: "sampleWaveform", source: "src", start: "start", length: "length", playhead: "position"},
    base: name => ({start: 0, length: 2})[name as "start" | "length"], read: name => live[name],
  }});
  try {
    flushSync();
    show(true); flushSync();
    src = "second.wav"; flushSync();
    await Promise.resolve(); flushSync();
    old.resolve({ ...peaks, duration: 30 }); await Promise.resolve(); flushSync();
    expect(releaseOld).toHaveBeenCalledOnce();
    expect(document.querySelector('[aria-label="Sample waveform, 8.00 seconds"]')).toBeTruthy();
    const tracePaints = trace.fillRect.mock.calls.length;
    const overlayPaints = overlay.clearRect.mock.calls.length;
    expect(tracePaints).toBeGreaterThan(1);
    vi.advanceTimersByTime(100);
    expect(overlay.clearRect).toHaveBeenCalledTimes(overlayPaints);
    live.start = .25; live.length = 4; live.position = .5;
    vi.advanceTimersByTime(100);
    expect(overlay.clearRect).toHaveBeenCalledTimes(overlayPaints + 1);
    expect(overlay.fillRect).toHaveBeenCalledWith(50, 0, 1.5, 26);
    expect(trace.fillRect).toHaveBeenCalledTimes(tracePaints);
    show(false); flushSync();
    live.position = .8;
    vi.advanceTimersByTime(100);
    expect(overlay.clearRect).toHaveBeenCalledTimes(overlayPaints + 1);
  } finally {
    await unmount(view);
    vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers();
  }
});
