import { actuateHaptic, dispatchAuthoredHaptic } from "./haptic-adapter";
import { acquireAudio, type AudioLease } from "@engine/audio/context";
import { authoredHaptic, routeFeedback } from "@engine/scene/feedback-route";
import { bindHapticSink } from "@engine/audio/haptic";
import { getExperience } from "@engine/content/game-config";
import { isObject } from "@shared/guards/game-config";

/**
 * Audio and haptic feedback: each named event plays a short sound and a vibration.
 *
 * - Sounds: Web Audio (no latency, overlapping plays), files in `public/assets/sounds/<event>.wav`
 *   (placeholders from scripts/src/sounds.ts – replace the files to change the sounds).
 *   Browsers only allow audio after the first user gesture; events before that stay silent.
 * - Haptics: `navigator.vibrate` (Android). iOS has no vibration API; on iOS 18+ toggling a native
 *   `<input type="checkbox" switch>` produces a light tick, but only right after a tap (not while scrolling).
 * - Authored haptics (#443): before the stock vibration, the experience graph's haptic wired from `ui.<event>` replaces it
 *   (compiled from the loaded experience's data – sound off, before any AudioContext). It plays inline on the event's stack,
 *   only after the first trusted gesture; the iOS switch fallback only inside that trusted click. An invalid pattern
 *   vibrates nothing. A haptic in a running sound graph (other sources) reaches `authoredHaptic` through the haptic sink.
 * - Settings (Info page): sound and vibration on/off, stored per device in localStorage.
 * - Which sound (#439): after the cooldown and the haptic, the open stage's sound chooses once
 *   (`engine/src/scene/feedback-route.ts`) – a known target's own find cue (`replaces: "found"`), the experience's authored
 *   `ui.<event>` wire, or this file's default WAV. A chosen branch that fails is reported, never replaced by the WAV.
 *
 * Standalone (no store dependency) so the store's managers can import it by file.
 */

export const FEEDBACK_EVENTS = ["tick", "tap", "found", "unlock"] as const;
export type FeedbackEvent = (typeof FEEDBACK_EVENTS)[number];

/** Vibration pattern per event (ms on / off / on …) */
const VIBRATION: Record<FeedbackEvent, number | number[]> = {
  tick: 8,
  tap: 10,
  found: 18,
  unlock: [22, 70, 22, 70, 45],
};

/** Minimum time between two plays of the same event + key (AR tracking flickers between found and lost) */
const COOLDOWN_MS: Partial<Record<FeedbackEvent, number>> = {
  found: 4000,
};

/** Gain per event (0–1); `tick` fires often and stays quiet */
const VOLUME: Record<FeedbackEvent, number> = {
  tick: 0.5,
  tap: 0.7,
  found: 0.8,
  unlock: 0.9,
};

export const FEEDBACK_STORAGE_KEY = "osct-feedback";

export interface FeedbackSettings {
  sound: boolean;
  haptics: boolean;
}

const DEFAULT_SETTINGS: FeedbackSettings = { sound: true, haptics: true };

const soundUrl = (event: FeedbackEvent) => `${import.meta.env.BASE_URL}assets/sounds/${event}.wav`;

export class FeedbackService {
  private static instance: FeedbackService | null = null;

  static getInstance(): FeedbackService {
    if (!FeedbackService.instance) FeedbackService.instance = new FeedbackService();
    return FeedbackService.instance;
  }

  private settings: FeedbackSettings = this.loadSettings();
  private audio?: AudioLease;
  private lastPlayed = new Map<string, number>();
  private switchLabel: HTMLLabelElement | null = null;
  private listening = false;
  /** A trusted pointerdown or click happened (where `navigator.userActivation` is missing) */
  private activatedByGesture = false;

  /**
   * Starts listening: unlocks audio on the first pointer-down and plays `tap` on every button, link or
   * `[data-feedback="tap"]` click (across shadow roots via `composedPath`). Call once at startup.
   */
  start(): void {
    if (this.listening || typeof document === "undefined") return;
    this.listening = true;
    document.addEventListener("pointerdown", this.unlockAudio, { capture: true, passive: true });
    document.addEventListener("click", this.handleClick, { capture: true });
    bindHapticSink(pattern => this.authoredHaptic(pattern, this.activated()));
  }

  /** Whether the page has had its first trusted gesture: before it, authored haptics are dropped (never queued) */
  activated(): boolean {
    const activation = typeof navigator !== "undefined"
      ? (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation : undefined;
    return this.activatedByGesture || !!activation?.hasBeenActive;
  }

  getSettings(): FeedbackSettings {
    return { ...this.settings };
  }

  setSettings(settings: Partial<FeedbackSettings>): void {
    this.settings = { ...this.settings, ...settings };
    try {
      localStorage.setItem(FEEDBACK_STORAGE_KEY, JSON.stringify(this.settings));
    } catch {
      // Private mode / blocked storage: the setting holds for this session only
    }
  }

  /**
   * Plays an event; `key` scopes the cooldown (e.g. per AR target). `origin` is the trusted click being handled, if any:
   * only it may borrow the iOS switch fallback for an authored haptic.
   */
  play(event: FeedbackEvent, key = "", origin?: Event): void {
    const cooldown = COOLDOWN_MS[event];
    if (cooldown) {
      const id = `${event}:${key}`;
      const now = Date.now();
      if (now - (this.lastPlayed.get(id) ?? -Infinity) < cooldown) return;
      this.lastPlayed.set(id, now);
    }
    if (this.settings.haptics) {
      // One haptic per admitted occurrence: the experience's authored `ui.<event>` haptic, else the stock pattern (#443)
      const authored = authoredHaptic(event, getExperience()?.logic?.sound);
      if (authored) this.authoredHaptic(authored.pattern, this.activated(), origin);
      else this.vibrate(event);
    }
    // One sound branch per admitted occurrence (#439): the open stage's placed find cue or authored `ui.*` wire, else the WAV
    if (this.settings.sound && !routeFeedback(event, key)) void this.playSound(event);
  }

  private loadSettings(): FeedbackSettings {
    try {
      const raw: unknown = JSON.parse(localStorage.getItem(FEEDBACK_STORAGE_KEY) ?? "null");
      if (isObject(raw)) {
        return {
          sound: typeof raw.sound === "boolean" ? raw.sound : DEFAULT_SETTINGS.sound,
          haptics: typeof raw.haptics === "boolean" ? raw.haptics : DEFAULT_SETTINGS.haptics,
        };
      }
    } catch {
      // No storage or invalid JSON: defaults
    }
    return { ...DEFAULT_SETTINGS };
  }

  private vibrate(event: FeedbackEvent): void {
    actuateHaptic(VIBRATION[event], this.nativeVibration(), () => this.iosHaptic());
  }

  private nativeVibration() {
    return typeof navigator !== "undefined" && typeof navigator.vibrate === "function"
      ? navigator.vibrate.bind(navigator) : undefined;
  }

  /** A prevalidated placement selected by the reader feedback route. No audio acquisition or stock cue. */
  authoredHaptic(pattern: number[] | null, activated: boolean, event?: Event): void {
    dispatchAuthoredHaptic(pattern, this.settings.haptics, activated, event, this.nativeVibration(), () => this.iosHaptic());
  }

  /** iOS 18+: toggling a hidden native switch plays the system haptic tick (no-op elsewhere) */
  private iosHaptic(): void {
    if (typeof document === "undefined") return;
    if (!this.switchLabel) {
      const input = document.createElement("input");
      input.type = "checkbox";
      input.setAttribute("switch", "");
      input.id = "osct-haptic-switch";
      input.tabIndex = -1;
      const label = document.createElement("label");
      label.htmlFor = input.id;
      label.setAttribute("aria-hidden", "true");
      label.style.cssText = "position:fixed;left:-100vw;top:0;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none";
      label.appendChild(input);
      document.body.appendChild(label);
      this.switchLabel = label;
    }
    this.switchLabel.click();
  }

  private unlockAudio = (event?: Event): void => {
    if (event?.isTrusted) this.activatedByGesture = true;
    // Sound off: no AudioContext for feedback (#443); the listener stays for the first gesture after sound is turned on
    if (!this.settings.sound) return;
    this.audio ??= acquireAudio();
    if (!this.audio) return;
    const { sample } = this.audio;
    void this.audio.unlock().catch(() => undefined);
    for (const event of FEEDBACK_EVENTS) void sample(soundUrl(event)).catch(error => console.warn("[Feedback]", error));
    if (this.audio.running) document.removeEventListener("pointerdown", this.unlockAudio, { capture: true });
  };

  private async playSound(event: FeedbackEvent): Promise<void> {
    try { await this.audio?.play(soundUrl(event), VOLUME[event]); }
    catch (error) { console.warn("[Feedback]", error); }
  }

  private handleClick = (event: Event): void => {
    if (event.isTrusted) this.activatedByGesture = true;
    const path = event.composedPath().filter((node): node is HTMLElement => node instanceof HTMLElement);
    // `data-feedback="none"` silences an element; clicks on the hidden iOS haptic switch are ignored
    if (path.some(node => node.dataset.feedback === "none" || node === this.switchLabel)) return;
    const tappable = path.some(node =>
      node.tagName === "BUTTON" || node.tagName === "A" || node.getAttribute("role") === "button" || node.dataset.feedback === "tap");
    if (tappable) this.play("tap", "", event);
  };
}

/** Shorthand for `FeedbackService.getInstance().play(event, key)` */
export const feedback = (event: FeedbackEvent, key?: string): void => FeedbackService.getInstance().play(event, key);
