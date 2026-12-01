import { afterEach, describe, expect, it, vi } from "vitest";

const experienceSound = vi.fn(async () => null);
vi.mock("@/services/reader-sound", () => ({ experienceSound }));
vi.mock("@engine/content/game-config", async original => ({
  ...(await original<typeof import("@engine/content/game-config")>()),
  getHasSound: () => true,
}));

const { prefetchSceneSound, startArChunk } = await import("../lazy-ar-scene");

/** A promise and its release */
const gate = () => {
  let release: () => void = () => {};
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { promise, release };
};

describe("the reader's prefetches by trigger (#300)", () => {
  afterEach(() => {
    vi.useRealTimers();
    experienceSound.mockClear();
  });

  it("the sound's prefetch waits for the first render (it reads files.json), then for an idle moment", async () => {
    vi.useFakeTimers();
    const rendered = gate();
    prefetchSceneSound(rendered.promise);
    await vi.runAllTimersAsync();
    expect(experienceSound).not.toHaveBeenCalled();
    rendered.release();
    await vi.runAllTimersAsync();
    expect(experienceSound).toHaveBeenCalledTimes(1);
  });

  it("the AR chunk with plugins: at once, beside them", async () => {
    const load = vi.fn(async () => {});
    const rendered = gate();
    await startArChunk(true, rendered.promise, load);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("the AR chunk without plugins: at the first render (three.js would compete with app ready)", async () => {
    const load = vi.fn(async () => {});
    const rendered = gate();
    const started = startArChunk(false, rendered.promise, load);
    await Promise.resolve();
    await Promise.resolve();
    expect(load).not.toHaveBeenCalled();
    rendered.release();
    await started;
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("a failed chunk only resolves – the scan loads it again", async () => {
    await expect(startArChunk(true, Promise.resolve(), () => Promise.reject(new Error("offline")))).resolves.toBeUndefined();
  });
});
