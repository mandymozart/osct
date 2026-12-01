import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FEEDBACK_STORAGE_KEY, FeedbackService } from "../FeedbackService";
import { getExperience } from "@engine/content/game-config";
import { bindFeedbackOwner } from "@engine/scene/feedback-route";
import { haptic } from "@engine/audio/haptic";
import type { SoundData } from "@shared/types/sound";

/**
 * #443: the experience's authored `ui.*` haptic through FeedbackService's one vibration path – compiled from the loaded
 * experience's data (sound off, no AudioContext), inline on the click's stack, replacing the stock pattern.
 */
const vibrate = vi.fn((_pattern: number | number[]) => true);
const service = () => FeedbackService.getInstance();
type Logic = { logic?: { sound?: SoundData } };
const experience = () => getExperience() as unknown as Logic;
let saved: Logic["logic"];
const author = (pattern: string | undefined, cue = "ui.tap", extra: SoundData["links"] = []) => {
  const sound: SoundData = {
    modules: { buzz: { module: "haptic", ...(pattern === undefined ? {} : { values: { pattern } }) }, b2: { module: "haptic" } },
    links: [{ from: { event: cue }, to: { at: "buzz", item: "trigger" } }, ...extra],
  };
  experience().logic = { ...saved, sound };
};
const trustedClick = { isTrusted: true, type: "click", eventPhase: Event.CAPTURING_PHASE } as Event;
const wavSpy = () => vi.spyOn(service() as unknown as { playSound: (event: string) => Promise<void> }, "playSound").mockResolvedValue();

let AudioCtor: ReturnType<typeof vi.fn>;
let host: HTMLElement;
beforeEach(() => {
  saved = experience().logic;
  vibrate.mockReset();
  vibrate.mockImplementation(() => true);
  Object.defineProperty(navigator, "vibrate", { value: vibrate, configurable: true, writable: true });
  localStorage.removeItem(FEEDBACK_STORAGE_KEY);
  service().setSettings({ sound: true, haptics: true });
  AudioCtor = vi.fn();
  vi.stubGlobal("AudioContext", AudioCtor);
  service().start();
  host = document.body.appendChild(document.createElement("div"));
  host.innerHTML = `<button id="b">Go</button>`;
});
afterEach(() => {
  experience().logic = saved;
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("FeedbackService authored haptics (#443)", () => {
  it("cold, sound off: one composed click gives one custom pattern before the handler returns, no stock pulse, no AudioContext", () => {
    service().setSettings({ sound: false });
    vi.spyOn(service(), "activated").mockReturnValue(true);
    const wav = wavSpy();
    author("12,35,24");
    const trace: string[] = [];
    vibrate.mockImplementation(pattern => { trace.push(`vibrate ${JSON.stringify(pattern)}`); return true; });
    const button = host.querySelector("button")!;
    button.addEventListener("click", () => trace.push("handler"));
    document.dispatchEvent(new Event("pointerdown"));
    button.click();
    trace.push("returned");
    expect(trace).toEqual(["vibrate [12,35,24]", "handler", "returned"]);
    expect(vibrate.mock.calls).toEqual([[[12, 35, 24]]]);
    expect(AudioCtor).not.toHaveBeenCalled();
    expect(wav).not.toHaveBeenCalled();
  });

  it("sound on, the stage bound and rebound (scan remount): exactly one custom call per click; the WAV stays the cue's sound", () => {
    vi.spyOn(service(), "activated").mockReturnValue(true);
    const wav = wavSpy();
    author("12,35,24");
    const button = host.querySelector("button")!;
    button.click();
    let unbind = bindFeedbackOwner({ route: () => null });
    button.click();
    unbind();
    unbind = bindFeedbackOwner({ route: () => null });
    button.click();
    unbind();
    expect(vibrate.mock.calls).toEqual([[[12, 35, 24]], [[12, 35, 24]], [[12, 35, 24]]]);
    expect(wav.mock.calls).toEqual([["tap"], ["tap"], ["tap"]]);
  });

  it("sound on, vibration off: no haptic; the sound branch is untouched", () => {
    service().setSettings({ haptics: false });
    vi.spyOn(service(), "activated").mockReturnValue(true);
    const wav = wavSpy();
    author("12,35,24");
    service().play("tap");
    expect(vibrate).not.toHaveBeenCalled();
    expect(wav).toHaveBeenCalledTimes(1);
  });

  it("before the first trusted gesture the authored haptic is dropped, never replayed after activation", () => {
    const activated = vi.spyOn(service(), "activated").mockReturnValue(false);
    wavSpy();
    author("40");
    service().play("tap");
    expect(vibrate).not.toHaveBeenCalled();
    activated.mockReturnValue(true);
    service().play("tick"); // an unbound cue: the stock pattern only
    expect(vibrate.mock.calls).toEqual([[8]]);
    service().play("tap");
    expect(vibrate.mock.calls).toEqual([[8], [[40]]]);
  });

  it("an invalid pattern or two haptic wires for one cue vibrate nothing, never the stock pulse", () => {
    vi.spyOn(service(), "activated").mockReturnValue(true);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    wavSpy();
    author("010");
    service().play("tap");
    author("12,35,24", "ui.tap", [{ from: { event: "ui.tap" }, to: { at: "b2", item: "trigger" } }]);
    service().play("tap");
    expect(vibrate).not.toHaveBeenCalled();
  });

  it("found keeps its cooldown per target; the authored pattern replaces the stock 18 ms", () => {
    vi.useFakeTimers();
    vi.spyOn(service(), "activated").mockReturnValue(true);
    wavSpy();
    author("25,10,25", "ui.found");
    service().play("found", "x");
    service().play("found", "x");
    service().play("found", "y");
    vi.advanceTimersByTime(4000);
    service().play("found", "x");
    expect(vibrate.mock.calls).toEqual([[[25, 10, 25]], [[25, 10, 25]], [[25, 10, 25]]]);
  });

  it("a declined or throwing native request ends it; without the API only the live trusted click borrows the switch, once", () => {
    vi.spyOn(service(), "activated").mockReturnValue(true);
    wavSpy();
    author("12,35,24");
    vibrate.mockReturnValueOnce(false);
    service().play("tap");
    vibrate.mockImplementationOnce(() => { throw new Error("declined"); });
    service().play("tap");
    expect(vibrate).toHaveBeenCalledTimes(2);
    Object.defineProperty(navigator, "vibrate", { value: undefined, configurable: true, writable: true });
    const tick = vi.spyOn(service() as unknown as { iosHaptic: () => void }, "iosHaptic");
    host.querySelector("button")!.click(); // synthetic (untrusted) click: no fallback authority
    service().play("tap"); // deferred, no gesture
    service().play("tap", "", { ...trustedClick, eventPhase: Event.NONE } as Event); // its dispatch is over
    expect(tick).not.toHaveBeenCalled();
    service().play("tap", "", trustedClick);
    expect(tick).toHaveBeenCalledTimes(1); // and its hidden switch click does not re-enter (no recursion)
  });

  it("a haptic in a running sound graph reaches the same path through the sink, with no gesture fallback", () => {
    const activated = vi.spyOn(service(), "activated").mockReturnValue(false);
    const spy = vi.spyOn(service(), "authoredHaptic");
    const runtime = haptic({ settings: { pattern: "30,20,30" } } as unknown as Parameters<typeof haptic>[0]);
    runtime.fire!("trigger");
    activated.mockReturnValue(true);
    runtime.fire!("trigger");
    expect(spy.mock.calls).toEqual([[[30, 20, 30], false], [[30, 20, 30], true]]);
    expect(vibrate.mock.calls).toEqual([[[30, 20, 30]]]);
  });

  it("a newer experience document takes over: the retired one's pattern never plays again", () => {
    vi.spyOn(service(), "activated").mockReturnValue(true);
    wavSpy();
    author("11");
    service().play("tap");
    author("33");
    service().play("tap");
    experience().logic = saved;
    service().play("tap");
    expect(vibrate.mock.calls).toEqual([[[11]], [[33]], [10]]);
  });
});
