/** Predictable reader events use integer frames on one AudioContext clock. */
export interface SoundOccurrence {
  readonly ordinal: number;
  readonly frame: number;
  readonly event: string;
  readonly payload?: unknown;
}

/** A handle belongs to one placement and one occurrence. */
export interface PreparedSound {
  /** True while a delivered voice can still be stopped. */
  readonly active?: boolean;
  /** A modulation source's control outlets as they will read at the occurrence frame (#472, e.g. an LFO after its reset). */
  readonly projected?: Readonly<Record<string, number>>;
  cancel(effectiveFrame: number): void;
}

export interface ScheduledSubscription {
  sounded?(frame: number): void;
  matches(occurrence: SoundOccurrence): boolean;
  prepare?(occurrence: SoundOccurrence): PreparedSound | undefined;
}

interface PendingOccurrence {
  occurrence: SoundOccurrence;
  delivered?: boolean;
  cancelAt?: number;
  settled?: () => void;
  eligible: Set<ScheduledSubscription>;
  prepared: Map<ScheduledSubscription, PreparedSound>;
  attempted: Set<ScheduledSubscription>;
}

/** One transport per owner generation. Disposal retires the owner's remaining queue. */
export class SoundTransport {
  private readonly pending = new Map<number, PendingOccurrence>();
  private readonly subscriptions = new Set<ScheduledSubscription>();
  private timer?: ReturnType<typeof setInterval>;
  private lastOrdinal = -1;
  private retired = false;

  constructor(
    private readonly context: Pick<AudioContext, "sampleRate" | "currentTime">,
    private readonly deliver: (occurrence: SoundOccurrence, covered: ReadonlySet<ScheduledSubscription>, eligible: ReadonlySet<ScheduledSubscription>) => void,
  ) {}

  private get frame(): number {
    return Math.round(this.context.currentTime * this.context.sampleRate);
  }

  subscribe(subscription: ScheduledSubscription): () => void {
    this.subscriptions.add(subscription);
    return () => {
      this.subscriptions.delete(subscription);
      for (const entry of this.pending.values()) {
        entry.prepared.get(subscription)?.cancel(this.frame);
        entry.eligible.delete(subscription);
        entry.prepared.delete(subscription);
        entry.attempted.delete(subscription);
      }
    };
  }

  /** Read the audio cursor without advancing ordinary delivery or preparing more voices. */
  renderedFrame(subscription: ScheduledSubscription): number | undefined {
    const now = this.frame;
    let latest: number | undefined;
    for (const entry of this.pending.values()) {
      const frame = entry.occurrence.frame;
      if (frame < now && (entry.cancelAt === undefined || entry.cancelAt > frame) &&
          entry.prepared.has(subscription) && (latest === undefined || frame > latest)) latest = frame;
    }
    return latest;
  }

  /** Retire the producer's occurrence without notifying listeners in any graph. */
  retire(ordinal: number): void {
    const entry = this.pending.get(ordinal);
    if (!entry) return;
    this.pending.delete(ordinal);
    for (const handle of entry.prepared.values()) handle.cancel(this.frame);
    entry.settled?.();
    if (!this.pending.size) this.stopTimer();
  }

  refresh(subscription: ScheduledSubscription): void {
    const now = this.frame;
    for (const entry of this.pending.values()) {
      if (entry.occurrence.frame <= now || !entry.attempted.has(subscription)) continue;
      entry.prepared.get(subscription)?.cancel(now);
      entry.prepared.delete(subscription);
      entry.attempted.delete(subscription);
    }
    this.refill();
  }

  cancel(ordinal: number, effectiveFrame = this.frame): void {
    const entry = this.pending.get(ordinal);
    if (!entry) return;
    const boundary = Math.max(this.frame, effectiveFrame);
    if (!Number.isSafeInteger(boundary)) throw new Error("Invalid cancellation frame");
    if (entry.cancelAt !== undefined && entry.cancelAt <= boundary) return;
    entry.cancelAt = boundary;
    for (const handle of entry.prepared.values()) handle.cancel(boundary);
    // Past onsets still receive their ordinary notification and consume their receipt.
    // A future cancellation remains addressable so disposal can advance it.
    this.refill();
  }

  /** A tempo edit can replace an unrendered beat, preserving its musical ordinal. */
  rebase(ordinal: number, frame: number, effectiveFrame = this.frame): boolean {
    const entry = this.pending.get(ordinal);
    const boundary = Math.max(effectiveFrame, this.frame);
    if (!entry || entry.delivered || entry.cancelAt !== undefined || !Number.isSafeInteger(frame) || !Number.isSafeInteger(boundary) ||
        entry.occurrence.frame < boundary || frame < boundary) return false;
    for (const handle of entry.prepared.values()) handle.cancel(boundary);
    entry.prepared.clear();
    entry.attempted.clear();
    entry.occurrence = { ...entry.occurrence, frame };
    this.refill();
    return true;
  }

  enqueue(occurrence: SoundOccurrence, settled?: () => void): void {
    if (this.retired || !Number.isSafeInteger(occurrence.ordinal) || occurrence.ordinal <= this.lastOrdinal ||
        !Number.isSafeInteger(occurrence.frame) || occurrence.frame < 0) {
      throw new Error("Invalid or retired sound occurrence");
    }
    this.lastOrdinal = occurrence.ordinal;
    const eligible = new Set([...this.subscriptions].filter(subscription => subscription.matches(occurrence)));
    this.pending.set(occurrence.ordinal, { occurrence, settled, eligible, prepared: new Map(), attempted: new Set() });
    if (this.timer === undefined) this.timer = setInterval(() => this.refill(), 25);
    this.refill();
  }

  refill(): void {
    const now = this.frame;
    const horizon = now + Math.round(this.context.sampleRate * .3);
    const ordered = [...this.pending.values()].sort((a, b) =>
      a.occurrence.frame - b.occurrence.frame || a.occurrence.ordinal - b.occurrence.ordinal);
    for (const entry of ordered) {
      const event = entry.occurrence;
      if (entry.delivered) {
        if (![...entry.prepared.values()].some(handle => handle.active)) {
          this.pending.delete(event.ordinal);
          entry.settled?.();
        }
        continue;
      }
      if (entry.cancelAt !== undefined && entry.cancelAt <= event.frame) {
        if (entry.cancelAt <= now) {
          this.pending.delete(event.ordinal);
          entry.settled?.();
        }
        continue;
      }
      if (event.frame > horizon) continue;
      if (!this.pending.has(event.ordinal)) continue;
      for (const subscription of entry.eligible) {
        if (!subscription.prepare || entry.attempted.has(subscription)) continue;
        const handle = event.frame < now ? undefined : subscription.prepare(event);
        if (this.pending.get(event.ordinal) !== entry || !entry.eligible.has(subscription)) {
          handle?.cancel(this.frame);
          continue;
        }
        if (handle) {
          entry.prepared.set(subscription, handle);
          if (entry.cancelAt !== undefined) handle.cancel(entry.cancelAt);
        }
        if (handle || event.frame <= now) entry.attempted.add(subscription);
      }
      if (event.frame <= now && this.pending.get(event.ordinal) === entry) {
        entry.delivered = true;
        for (const subscription of entry.prepared.keys()) subscription.sounded?.(event.frame);
        // A missed scheduled leaf stays silent. Ordinary event listeners still see the occurrence.
        this.deliver(event, entry.attempted, entry.eligible);
        if (this.pending.has(event.ordinal) && ![...entry.prepared.values()].some(handle => handle.active)) {
          this.pending.delete(event.ordinal);
          entry.settled?.();
        }
      }
    }
    if (!this.pending.size) this.stopTimer();
  }

  dispose(): void {
    this.retired = true;
    for (const ordinal of this.pending.keys()) this.retire(ordinal);
    this.stopTimer();
    this.subscriptions.clear();
  }

  private stopTimer(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
  }
}
