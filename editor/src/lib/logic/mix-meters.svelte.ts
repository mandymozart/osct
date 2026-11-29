/**
 * The Mix's one meter reader (#435): owned by the visible tray, it opens a peak meter per strip (the engine's
 * `observeBusPeaks` / `observeOutputPeaks`, through the stage) and reads them once per animation frame. A meter taps its
 * bus after the fader and has no destination, so the sound is the same with the tray open or closed. `stop()` – the tray
 * closed, Logic hidden, the panel gone – closes every meter and the frame loop; nothing polls afterwards. A graph rebuilt
 * (an edit, another scene) closes its meters itself: the reader opens them again on a later frame.
 */
import type { PeakMeter } from "@engine/audio/peak-meter";
import { fallingPeak } from "@engine/audio/meters";

export interface MeterTarget {
  /** Unique per tray: the scene (or the experience) and the bus; Master's is its own */
  key: string;
  /** The bus's module key; null for the output after the limiter */
  at: string | null;
  experience: boolean;
}

/** One strip's levels, linear (1 = full scale), per channel L and R */
export interface MeterReading {
  current: [number, number];
  /** The peak line: the highest recent peak, falling back (`FALL_SECONDS`) */
  peak: [number, number];
  /** The highest level since the meter was cleared (the *max* readout) */
  max: [number, number];
}

export type OpenMeter = (at: string | null, experience: boolean, windowFrames: number) => Promise<PeakMeter | undefined>;

/** A window of 1024 frames: about 21 ms at 48 kHz, shorter than a frame at 30 fps, so a short peak never falls between */
const WINDOW_FRAMES = 1024;
/** A meter that could not open (sound not unlocked yet, the graph being rebuilt) is tried again after this long */
const RETRY_MS = 500;

interface Slot {
  target: MeterTarget;
  meter?: PeakMeter;
  opening: boolean;
  reading: boolean;
  retryAt: number;
  peak: [number, number];
}

export class MixMeters {
  readings = $state.raw<Record<string, MeterReading>>({});
  private slots = new Map<string, Slot>();
  private frame: number | null = null;
  private last = 0;
  private stopped = false;

  constructor(
    private readonly open: OpenMeter,
    private readonly schedule: (step: (now: number) => void) => number = step => requestAnimationFrame(step),
    private readonly cancel: (frame: number) => void = frame => cancelAnimationFrame(frame),
  ) {}

  /** The strips to meter: a slot kept for a target still there, closed for one gone */
  set(targets: readonly MeterTarget[]): void {
    if (this.stopped) return;
    const keys = new Set(targets.map(target => target.key));
    for (const [key, slot] of this.slots) {
      if (keys.has(key)) continue;
      slot.meter?.close();
      this.slots.delete(key);
    }
    for (const target of targets) {
      const slot = this.slots.get(target.key);
      if (slot && slot.target.at === target.at && slot.target.experience === target.experience) continue;
      slot?.meter?.close();
      this.slots.set(target.key, { target, opening: false, reading: false, retryAt: 0, peak: [0, 0] });
    }
    if (this.frame === null) this.frame = this.schedule(this.step);
  }

  /** Clear a strip's *max* (and nothing else: no audio, no authored value) */
  clear(key: string): void {
    const slot = this.slots.get(key);
    slot?.meter?.resetHeld();
    const reading = this.readings[key];
    if (reading) this.readings = { ...this.readings, [key]: { ...reading, max: [0, 0] } };
  }

  /** Close every meter and the frame loop */
  stop(): void {
    this.stopped = true;
    if (this.frame !== null) this.cancel(this.frame);
    this.frame = null;
    for (const slot of this.slots.values()) slot.meter?.close();
    this.slots.clear();
    this.readings = {};
  }

  /** How many meters are open now (the proof counts them) */
  get openCount(): number {
    return [...this.slots.values()].filter(slot => slot.meter).length;
  }

  private step = (now: number) => {
    this.frame = null;
    if (this.stopped) return;
    const dt = this.last ? (now - this.last) / 1000 : 0;
    this.last = now;
    let changed: Record<string, MeterReading> | null = null;
    for (const [key, slot] of this.slots) {
      if (!slot.meter) {
        if (!slot.opening && now >= slot.retryAt) this.openSlot(slot);
        continue;
      }
      // The peak line falls every frame, the meter's own reading comes when it comes
      const fallen: [number, number] = [fallingPeak(slot.peak[0], 0, dt), fallingPeak(slot.peak[1], 0, dt)];
      slot.peak = fallen;
      const prior = this.readings[key];
      if (prior && (prior.peak[0] !== fallen[0] || prior.peak[1] !== fallen[1])) (changed ??= { ...this.readings })[key] = { ...prior, peak: fallen };
      if (!slot.reading) this.readSlot(key, slot);
    }
    if (changed) this.readings = changed;
    if (this.slots.size) this.frame = this.schedule(this.step);
  };

  private openSlot(slot: Slot): void {
    slot.opening = true;
    const { at, experience } = slot.target;
    this.open(at, experience, WINDOW_FRAMES).then(meter => {
      slot.opening = false;
      if (this.stopped || this.slots.get(slot.target.key) !== slot) return meter?.close();
      if (meter) slot.meter = meter;
      else slot.retryAt = performance.now() + RETRY_MS;
    }, () => {
      slot.opening = false;
      slot.retryAt = performance.now() + RETRY_MS;
    });
  }

  private readSlot(key: string, slot: Slot): void {
    const meter = slot.meter!;
    slot.reading = true;
    meter.read().then(reading => {
      slot.reading = false;
      if (this.stopped || this.slots.get(key) !== slot || slot.meter !== meter) return;
      if (!reading) {
        // Closed by its graph (an edit, another scene): open it again soon
        slot.meter = undefined;
        slot.retryAt = performance.now() + RETRY_MS;
        return;
      }
      const current: [number, number] = [reading.current[0], reading.current[1]];
      slot.peak = [fallingPeak(slot.peak[0], current[0], 0), fallingPeak(slot.peak[1], current[1], 0)];
      this.readings = { ...this.readings, [key]: { current, peak: slot.peak, max: [reading.held[0], reading.held[1]] } };
    }, () => { slot.reading = false; });
  }
}
