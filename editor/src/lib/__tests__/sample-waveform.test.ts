import { describe, expect, it, vi } from "vitest";
import { peakCache, sampleEnvelope, samplePeaks, sampleWindow, waveformBars } from "../components/faces/sample-waveform";

const stereo = {
  duration: 2,
  sampleRate: 2,
  length: 4,
  numberOfChannels: 2,
  getChannelData: (channel: number) => channel === 0
    ? Float32Array.of(.5, -.25, 0, 0) : Float32Array.of(-1, .25, -.5, 1),
};

describe("sample waveform", () => {
  it("includes both extremes from every channel, including the last sample", () => {
    const peaks = samplePeaks(stereo, 2);
    expect([...peaks.low]).toEqual([-1, -.5]);
    expect([...peaks.high]).toEqual([.5, 1]);
    expect(peaks.duration).toBe(2);
    expect(samplePeaks(stereo, 2048).low.length).toBe(4);
  });

  it("leaves paper between bars and includes peaks from the gutters and final source bin", () => {
    const peaks = { low: Float32Array.of(0, -.25, -.75, 0, 0, -.5, 0, -1), high: Float32Array.of(.25, 0, 1, 0, 0, .5, 0, .75) };
    const bars = waveformBars(peaks, 10, false);
    expect(bars).toHaveLength(2);
    expect(bars.map(({low, high}) => [low, high])).toEqual([[-.75, 1], [-1, .75]]);
    expect(bars[0].x + bars[0].width).toBeLessThan(bars[1].x);
    expect(bars[1].x + bars[1].width).toBeLessThanOrEqual(10);
    expect(waveformBars(peaks, 10, true)).toHaveLength(3);
    expect(waveformBars(peaks, 1, true)).toEqual([{ x: 0, width: 1, low: -1, high: 1 }]);
    expect(waveformBars(peaks, 0, false)).toEqual([]);
  });

  it("maps the live window and pitch-scaled fades to the original file axis", () => {
    const params = { start: .25, length: 2, attack: .25, release: .5, pitch: 12 };
    const data = { duration: 10, sampleRate: 48000 };
    expect(sampleWindow(data, params)).toEqual({ start: .25, attackEnd: .3, releaseStart: .45, releaseEnd: .55, end: .55 });
    expect(sampleWindow(data, { ...params, reverse: 1 })).toEqual({ start: .75, attackEnd: .7, releaseStart: .55, releaseEnd: .45, end: .45 });
    expect(sampleWindow(data, { ...params, length: 60 })).toEqual({ start: .25, attackEnd: .3, releaseStart: .9, releaseEnd: 1, end: 1 });
    expect(sampleWindow(data, {})).toEqual({ start: 0, attackEnd: 0, releaseStart: 1, releaseEnd: 1, end: 1 });
  });

  it("keeps the actual attack slope when the source ends before the fade can finish", () => {
    const data = { duration: 1, sampleRate: 48000 };
    const slice = { start: .9, length: .05, release: .05 };
    const fast = sampleWindow(data, { ...slice, attack: .1 });
    const slow = sampleWindow(data, { ...slice, attack: 1 });
    const fastLevel = 1 - Math.exp(-3 * .05 / .1);
    const slowLevel = 1 - Math.exp(-3 * .05 / 1);
    expect(sampleEnvelope(fast, .95)).toBeCloseTo(fastLevel);
    expect(sampleEnvelope(slow, .95)).toBeCloseTo(slowLevel);
    expect(sampleEnvelope(slow, 1)).toBeCloseTo(slowLevel * Math.exp(-5));
    expect(sampleEnvelope(sampleWindow(data, { ...slice, attack: 1, reverse: 1 }), .05)).toBeCloseTo(slowLevel);
  });

  it("cuts a long release at the file edge without steepening it to reach zero", () => {
    const data = { duration: 1, sampleRate: 48000 };
    const params = { start: .9, length: .05, attack: 0, release: .4 };
    const forward = sampleWindow(data, params);
    expect(forward.end).toBe(1);
    expect(sampleEnvelope(forward, 1)).toBeCloseTo(Math.exp(-5 * .1 / .4));
    const reverse = sampleWindow(data, { ...params, reverse: 1 });
    expect(sampleEnvelope(reverse, 0)).toBeCloseTo(Math.exp(-5 * .1 / .4));
  });

  it("shares pending and decoded peaks, evicts old files and retries failures", async () => {
    const data = samplePeaks(stereo, 2);
    const load = vi.fn(async () => data);
    const get = peakCache(load, 2);
    const first = get("a"), second = get("a");
    expect(await first.ready).toBe(await second.ready);
    expect(load).toHaveBeenCalledTimes(1);
    first.release(); second.release();
    const use = async (url: string) => { const entry = get(url); try { return await entry.ready; } finally { entry.release(); } };
    await use("b"); await use("a"); await use("c"); await use("b");
    expect(load).toHaveBeenCalledTimes(4);
    load.mockRejectedValueOnce(Error("missing"));
    await expect(use("retry")).rejects.toThrow("missing");
    await expect(use("retry")).resolves.toBe(data);
  });

  it("cancels an abandoned file once all faces release it and ignores its stale result", async () => {
    const data = samplePeaks(stereo, 2);
    const loads: {signal: AbortSignal; resolve: (value: typeof data) => void}[] = [];
    const get = peakCache((_url, signal) => new Promise(resolve => loads.push({ signal, resolve })));
    const a = get("file"), b = get("file");
    a.release(); expect(loads[0].signal.aborted).toBe(false);
    b.release(); expect(loads[0].signal.aborted).toBe(true);
    const c = get("file");
    loads[0].resolve(data); await a.ready;
    loads[1].resolve(data); await c.ready; c.release();
    const d = get("file"); await d.ready; d.release();
    expect(loads).toHaveLength(2);
  });
});
