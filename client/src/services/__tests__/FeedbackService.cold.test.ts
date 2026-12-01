import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FEEDBACK_STORAGE_KEY, FeedbackService } from "../FeedbackService";

/**
 * #428 cold tap on FeedbackService's direct path (content without sound, #477): the trusted gesture resumes the shared
 * context inside it; a cue admitted while that unlock is in flight waits for it – each on its own – and is dropped by
 * Sounds off or a failed unlock; before the gesture, or suspended with no unlock in flight, a cue is unavailable.
 */

const { lease } = vi.hoisted(() => ({
  lease: {
    running: false,
    unlock: vi.fn<() => Promise<void>>(),
    play: vi.fn(async () => {}),
    sample: vi.fn(async () => ({})),
    release: vi.fn(),
  },
}));
vi.mock("@engine/audio/context", () => ({ acquireAudio: () => lease }));

type Internals = { unlockAudio: (event: Partial<Event>) => void; audio?: unknown; unlocking?: unknown; primed?: unknown; activatedByGesture: boolean };
const service = () => FeedbackService.getInstance();
const internals = () => service() as unknown as Internals;
const gesture = () => internals().unlockAudio({ isTrusted: true } as Event);
const settle = () => new Promise(resolve => setTimeout(resolve));
function deferred() {
  let resolve!: () => void, reject!: (error: Error) => void;
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

beforeEach(() => {
  Object.defineProperty(navigator, "vibrate", { value: vi.fn(() => true), configurable: true });
  localStorage.removeItem(FEEDBACK_STORAGE_KEY);
  service().setSettings({ sound: true, haptics: true });
  Object.assign(internals(), { audio: undefined, unlocking: undefined, primed: undefined, activatedByGesture: false });
  lease.running = false;
  lease.unlock.mockReset();
  lease.play.mockClear();
  lease.sample.mockClear();
});
afterEach(() => vi.restoreAllMocks());

describe("FeedbackService cold tap (#428, option A)", () => {
  it("before the first trusted gesture a cue is silent and nothing waits", async () => {
    service().play("tap");
    await settle();
    expect(lease.play).not.toHaveBeenCalled();
    // An untrusted pointerdown is no gesture: no context, no unlock
    internals().unlockAudio({ isTrusted: false } as Event);
    expect(lease.unlock).not.toHaveBeenCalled();
  });

  it("two taps during one delayed unlock: one unlock, two starts at the tap's gain once it resolves", async () => {
    const unlock = deferred();
    lease.unlock.mockReturnValue(unlock.promise);
    gesture();
    gesture();
    expect(lease.unlock).toHaveBeenCalledTimes(1);
    expect(lease.sample).toHaveBeenCalledTimes(4);
    service().play("tap");
    service().play("tap");
    await settle();
    expect(lease.play).not.toHaveBeenCalled();
    lease.running = true;
    unlock.resolve();
    await settle();
    expect(lease.play.mock.calls).toEqual([[expect.stringMatching(/assets\/sounds\/tap\.wav$/), 0.7], [expect.stringMatching(/tap\.wav$/), 0.7]]);
  });

  it("Sounds off before the unlock resolves: zero starts; Sounds on and a fresh gesture plays again", async () => {
    const unlock = deferred();
    lease.unlock.mockReturnValue(unlock.promise);
    gesture();
    service().play("tap");
    service().setSettings({ sound: false });
    lease.running = true;
    unlock.resolve();
    await settle();
    expect(lease.play).not.toHaveBeenCalled();
    service().setSettings({ sound: true });
    gesture();
    service().play("tick");
    await settle();
    expect(lease.play.mock.calls).toEqual([[expect.stringMatching(/tick\.wav$/), 0.5]]);
  });

  it("a failed unlock drops its cue; the next trusted gesture retries – even after an earlier success", async () => {
    const failed = deferred();
    lease.unlock.mockReturnValueOnce(failed.promise);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    gesture();
    service().play("tap");
    failed.reject(new Error("NotAllowedError"));
    await settle();
    expect(lease.play).not.toHaveBeenCalled();
    const retry = deferred();
    lease.unlock.mockReturnValueOnce(retry.promise);
    gesture();
    expect(lease.unlock).toHaveBeenCalledTimes(2);
    service().play("tap");
    lease.running = true;
    retry.resolve();
    await settle();
    expect(lease.play).toHaveBeenCalledTimes(1);
    // Suspended later (an interruption) with no unlock in flight: unavailable, not queued
    lease.running = false;
    service().play("found", "x");
    await settle();
    expect(lease.play).toHaveBeenCalledTimes(1);
    // The listener stays: the next gesture resumes again
    lease.unlock.mockReturnValueOnce(Promise.resolve());
    gesture();
    expect(lease.unlock).toHaveBeenCalledTimes(3);
  });

  it("Sounds off at the gesture: no AudioContext lease at all (#443)", () => {
    service().setSettings({ sound: false });
    gesture();
    expect(internals().audio).toBeUndefined();
    expect(lease.unlock).not.toHaveBeenCalled();
  });
});
