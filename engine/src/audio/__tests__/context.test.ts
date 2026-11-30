import { afterEach, expect, it, vi } from "vitest";
import { acquireAudio } from "../context";

afterEach(() => vi.unstubAllGlobals());

it("shares an in-flight delivery across leases until their audio context closes", async () => {
  const decode = vi.fn(async () => ({} as AudioBuffer));
  const close = vi.fn(async () => {});
  const fetchDelivery = vi.fn(async () => new Response(new Uint8Array([1])));
  vi.stubGlobal("fetch", fetchDelivery);
  vi.stubGlobal("window", { AudioContext: class { decodeAudioData = decode; close = close; } });

  const first = acquireAudio()!;
  const second = acquireAudio()!;
  try {
    const pending = first.sample("/low.mp3");
    expect(second.sample("/low.mp3")).toBe(pending);
    first.release();
    await pending;
    expect(second.sample("/low.mp3")).toBe(pending);
    await second.sample("/high.mp3");
    expect(decode).toHaveBeenCalledTimes(2);
  } finally {
    first.release();
    second.release();
  }
  const fresh = acquireAudio()!;
  try {
    await fresh.sample("/low.mp3");
    expect(fetchDelivery.mock.calls).toHaveLength(3);
  } finally {
    fresh.release();
  }
});
