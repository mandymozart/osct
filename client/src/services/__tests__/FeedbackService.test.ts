import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FEEDBACK_STORAGE_KEY, FeedbackService } from "../FeedbackService";
import { GameStoreService } from "../GameStoreService";
import { getScenes } from "@/utils/game-config";
import { bindFeedbackOwner } from "@engine/scene/feedback-route";

const vibrate = vi.fn(() => true);
const service = () => FeedbackService.getInstance();

beforeEach(() => {
  vibrate.mockClear();
  Object.defineProperty(navigator, "vibrate", { value: vibrate, configurable: true });
  localStorage.removeItem(FEEDBACK_STORAGE_KEY);
  service().setSettings({ sound: true, haptics: true });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("FeedbackService", () => {
  it("vibrates with the event's pattern", () => {
    service().play("tick");
    service().play("unlock");
    expect(vibrate).toHaveBeenNthCalledWith(1, 8);
    expect(vibrate).toHaveBeenNthCalledWith(2, [22, 70, 22, 70, 45]);
  });

  it("plays 'found' once per target within the cooldown (tracking flickers)", () => {
    vi.useFakeTimers();
    service().play("found", "a");
    service().play("found", "a");
    service().play("found", "b");
    expect(vibrate).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(4000);
    service().play("found", "a");
    expect(vibrate).toHaveBeenCalledTimes(3);
  });

  it("keeps the settings on this device and respects them", () => {
    service().setSettings({ haptics: false });
    expect(JSON.parse(localStorage.getItem(FEEDBACK_STORAGE_KEY)!)).toEqual({ sound: true, haptics: false });
    service().play("tap");
    expect(vibrate).not.toHaveBeenCalled();
  });

  it("taps on buttons and links – also inside shadow roots – but not on silenced elements", () => {
    service().start();
    const host = document.body.appendChild(document.createElement("div"));
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<button id="b"><span>Go</span></button><button id="quiet" data-feedback="none">x</button><p id="text">t</p>`;

    root.querySelector<HTMLElement>("#b span")!.click();
    expect(vibrate).toHaveBeenCalledWith(10);
    vibrate.mockClear();
    root.querySelector<HTMLElement>("#quiet")!.click();
    root.querySelector<HTMLElement>("#text")!.click();
    expect(vibrate).not.toHaveBeenCalled();
    host.remove();
  });

  it("finding a target: the unlock the first time, 'found' afterwards", () => {
    const game = GameStoreService.getInstance();
    game.history.reset();
    const target = getScenes().flatMap(scene => scene.targets)[0];
    const play = vi.spyOn(service(), "play");

    game.targets.addTarget(target.id);
    game.targets.removeTarget(target.id);
    game.targets.addTarget(target.id);
    expect(play.mock.calls).toEqual([["unlock", target.id], ["found", target.id]]);
    game.targets.removeTarget(target.id);
    play.mockRestore();
  });

  it("asks the stage's sound once per admitted occurrence and plays the default WAV only without a branch (#439)", () => {
    vi.useFakeTimers();
    const wav = vi.spyOn(service() as unknown as { playSound: (event: string) => Promise<void> }, "playSound").mockResolvedValue();
    const route = vi.fn((cue: string, key: string) => cue === "found" && key === "A" ? "placed" as const : null);
    const unbind = bindFeedbackOwner({ route });
    try {
      service().play("found", "A");
      service().play("found", "A"); // inside the cooldown: no admission, no branch
      service().play("found", "B");
      expect(route.mock.calls).toEqual([["found", "A", { wait: false }], ["found", "B", { wait: false }]]);
      expect(wav.mock.calls).toEqual([["found"]]);
      expect(vibrate).toHaveBeenCalledTimes(2);
      vi.advanceTimersByTime(4000);
      service().play("found", "A");
      expect(route).toHaveBeenCalledTimes(3);
      expect(wav).toHaveBeenCalledTimes(1);
      // Sound off: the haptic stays, nothing is routed; haptics off: the branch stays
      service().setSettings({ sound: false });
      service().play("unlock", "C");
      expect(route).toHaveBeenCalledTimes(3);
      expect(vibrate).toHaveBeenCalledTimes(4);
      service().setSettings({ sound: true, haptics: false });
      vi.advanceTimersByTime(4000);
      service().play("found", "A");
      expect(route).toHaveBeenCalledTimes(4);
      expect(vibrate).toHaveBeenCalledTimes(4);
    } finally {
      unbind();
      wav.mockRestore();
    }
  });
});
