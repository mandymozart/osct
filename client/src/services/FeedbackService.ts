import { actuateHaptic, dispatchAuthoredHaptic } from "./haptic-adapter";
import { acquireAudio, type AudioLease } from "@engine/audio/context";
import { authoredHaptic, invalidateFeedback, routeFeedback } from "@engine/scene/feedback-route";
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
 * - Which sound (#439, #428): after the cooldown and the haptic, the bound sound owner chooses once
 *   (`engine/src/scene/feedback-route.ts`) – a known target's own find cue (`replaces: "found"`), else the experience
 *   graph's `ui.<event>` wire: the author's, or (content with sound) the default cue as an in-graph source at this file's
 *   gain. Without an owner – content without sound never loads the engine (#477) – this file plays the default WAV
 *   directly. A chosen branch that fails is reported, never replaced by the WAV.
 * - Cold tap (#428, option A): pointerdown and a trusted click resume the shared AudioContext inside the gesture. An
 *   admitted cue whose audio is not ready yet waits for that unlock – each on its own, however long the decode takes – and
 *   is dropped when the unlock fails, Sounds is switched off or its owner retires. Before the page's first trusted gesture
 *   (or while the context is suspended with no unlock in flight) a cue is unavailable, never queued for later.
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
  /** The unlock a trusted gesture started, while it is in flight: the direct path's cues wait for it (#428) */
  private unlocking?: Promise<void>;
  /** Raised by Sounds off and a failed unlock: a direct cue waiting from before never starts */
  private generation = 0;
  /** The lease whose four WAVs were asked for (decoded once per context, shared with the graph's default cues) */
  private primed?: AudioLease;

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
    if (settings.sound === false && this.settings.sound) {
      // Sounds off drops every cue still waiting for its unlock – the direct path's and the sound owner's (#428)
      this.generation++;
      invalidateFeedback("Sounds was switched off");
    }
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
    // A cue may wait for the audio's readiness only after the page's trusted gesture (#428): never a pre-gesture backlog
    if (this.settings.sound && !routeFeedback(event, key, { wait: this.activated() })) void this.playSound(event);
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

  /**
   * Every trusted pointerdown and click (#428): resume the shared context synchronously, inside the gesture, and share one
   * in-flight unlock. The listener stays for good – a context suspended later (iOS interruptions) resumes on the next
   * gesture. Sounds off: no AudioContext for feedback (#443).
   */
  private unlockAudio = (event?: Event): void => {
    if (event?.isTrusted) this.activatedByGesture = true;
    if (!this.settings.sound || (event && !event.isTrusted)) return;
    this.audio ??= acquireAudio();
    const lease = this.audio;
    if (!lease) return;
    if (this.primed !== lease) {
      this.primed = lease;
      for (const cue of FEEDBACK_EVENTS) void lease.sample(soundUrl(cue)).catch(error => console.warn("[Feedback]", error));
    }
    if (lease.running || this.unlocking) return;
    const unlocking = this.unlocking = lease.unlock();
    void unlocking.then(() => {
      if (this.unlocking === unlocking) this.unlocking = undefined;
    }, error => {
      if (this.unlocking !== unlocking) return;
      this.unlocking = undefined;
      this.generation++;
      console.warn("[Feedback] audio unlock failed", error);
    });
  };

  /**
   * The direct path – content without sound, or a tap before the experience's sound exists. A cue whose context is not
   * running waits for the gesture's unlock in flight, and only for it: its generation fences Sounds off and a failed
   * unlock; without an unlock in flight it is unavailable (never a backlog). `play` itself rechecks the context after the
   * WAV's decode.
   */
  private async playSound(event: FeedbackEvent): Promise<void> {
    const lease = this.audio;
    if (!lease) return;
    try {
      if (!lease.running) {
        const unlocking = this.unlocking;
        if (!unlocking) return;
        const generation = this.generation;
        await unlocking;
        if (generation !== this.generation || !this.settings.sound || this.audio !== lease) return;
      }
      await lease.play(soundUrl(event), VOLUME[event]);
    } catch (error) { console.warn("[Feedback]", error); }
  }

  private handleClick = (event: Event): void => {
    // A click is a gesture too (keyboard activation has no pointerdown): resume inside it, before its cue is admitted
    if (event.isTrusted) this.unlockAudio(event);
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
