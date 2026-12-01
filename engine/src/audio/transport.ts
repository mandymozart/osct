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
  /** What the wire plays (`at.item`), named in a batch rejection's diagnostic (#475) */
  label?: string;
  sounded?(frame: number): void;
  matches(occurrence: SoundOccurrence): boolean;
  prepare?(occurrence: SoundOccurrence): PreparedSound | undefined;
}

/** Why a batch delivers no leaf (#475): a recipient declined until the decision deadline or threw, went stale, or the pass overran. */
export type BatchRejection = "declined" | "threw" | "stale" | "missed" | "stall";

export interface SoundTransportOptions {
  /** Frames between the batch decision and its onset; default two render quanta plus the context's base latency (#475). */
  guardFrames?: number;
  /** Wall clock in ms for the stall check (performance.now). */
  clock?: () => number;
  /** A rejected batch: the reason and the occurrence (#475). */
  rejected?(occurrence: SoundOccurrence, reason: BatchRejection, detail?: unknown): void;
}

export interface EnqueueOptions {
  /** The ingress already resolved the recipients (#475): they replace the subscriptions' own matching. */
  recipients?: ReadonlySet<ScheduledSubscription>;
  /** No ordinary due notification: the event already reached its other listeners at ingress. */
  quiet?: boolean;
}

interface PendingOccurrence {
  occurrence: SoundOccurrence;
  /** Two or more recipients prepare it: all of them or none (#475). Frozen at enqueue. */
  batch: boolean;
  rejected?: BatchRejection;
  /** A pass declined before the deadline: the deadline reports it as declined, not missed. */
  declined?: boolean;
  /** The recipient that declined last (its `label`) */
  decliner?: string;
  quiet?: boolean;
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
  /** Frames between a batch's decision and its onset (#475) */
  readonly guard: number;
  private readonly clock: () => number;

  constructor(
    private readonly context: Pick<AudioContext, "sampleRate" | "currentTime"> & { readonly baseLatency?: number },
    private readonly deliver: (occurrence: SoundOccurrence, covered: ReadonlySet<ScheduledSubscription>, eligible: ReadonlySet<ScheduledSubscription>) => void,
    private readonly options: SoundTransportOptions = {},
  ) {
    const latency = Number.isFinite(context.baseLatency) ? Math.max(0, context.baseLatency!) : 0;
    this.guard = options.guardFrames ?? 256 + Math.ceil(latency * context.sampleRate);
    this.clock = options.clock ?? (() => performance.now());
  }

  /** The frame an immediate trigger to several recipients takes (#475): the guard plus at least 20 ms for the prepare pass. */
  get ingressFrame(): number {
    return this.frame + this.guard + Math.max(this.guard, Math.round(this.context.sampleRate * .02));
  }

  private get frame(): number {
    return Math.round(this.context.currentTime * this.context.sampleRate);
  }

  subscribe(subscription: ScheduledSubscription): () => void {
    this.subscriptions.add(subscription);
    return () => {
      this.subscriptions.delete(subscription);
      for (const entry of this.pending.values()) {
        // A recipient that leaves before the onset leaves the whole batch without a leaf (#475)
        if (entry.batch && !entry.delivered && subscription.prepare && entry.eligible.has(subscription)) this.reject(entry, "stale");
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
      if (entry.batch) {
        if (entry.rejected) continue;
        // Inside the guard the batch is decided: a recipient whose prepared state went stale takes the batch with it (#475)
        if (now >= entry.occurrence.frame - this.guard) { this.reject(entry, "stale"); continue; }
        entry.prepared.get(subscription)?.cancel(now);
        entry.prepared.delete(subscription);
        for (const member of entry.eligible) entry.attempted.delete(member);
        continue;
      }
      entry.prepared.get(subscription)?.cancel(now);
      entry.prepared.delete(subscription);
      entry.attempted.delete(subscription);
    }
    this.refill();
  }

  cancel(ordinal: number, effectiveFrame = this.frame): void {
    const entry = this.pending.get(ordinal);
    if (!entry) return;
    let boundary = Math.max(this.frame, effectiveFrame);
    if (!Number.isSafeInteger(boundary)) throw new Error("Invalid cancellation frame");
    // A decided batch may already be rendering its onset: a late cancel cannot take it back on one recipient only, so every
    // recipient stops together at the first frame past the guard (#475)
    const onset = entry.occurrence.frame;
    if (entry.batch && !entry.rejected && entry.prepared.size && boundary < onset + this.guard && this.frame >= onset - this.guard)
      boundary = Math.max(boundary, this.frame + this.guard);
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
    if (entry.batch && (entry.rejected || this.frame >= entry.occurrence.frame - this.guard)) return false;
    for (const handle of entry.prepared.values()) handle.cancel(boundary);
    entry.prepared.clear();
    entry.attempted.clear();
    entry.occurrence = { ...entry.occurrence, frame };
    this.refill();
    return true;
  }

  enqueue(occurrence: SoundOccurrence, settled?: () => void, options: EnqueueOptions = {}): void {
    if (this.retired || !Number.isSafeInteger(occurrence.ordinal) || occurrence.ordinal <= this.lastOrdinal ||
        !Number.isSafeInteger(occurrence.frame) || occurrence.frame < 0) {
      throw new Error("Invalid or retired sound occurrence");
    }
    this.lastOrdinal = occurrence.ordinal;
    const eligible = new Set([...this.subscriptions].filter(subscription =>
      options.recipients ? options.recipients.has(subscription) : subscription.matches(occurrence)));
    const batch = [...eligible].filter(subscription => subscription.prepare).length > 1;
    this.pending.set(occurrence.ordinal, { occurrence, settled, eligible, batch, quiet: options.quiet, prepared: new Map(), attempted: new Set() });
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
      if (entry.batch) this.prepareBatch(entry, now);
      else for (const subscription of entry.eligible) {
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
        if (!entry.quiet) this.deliver(event, entry.attempted, entry.eligible);
        if (this.pending.has(event.ordinal) && ![...entry.prepared.values()].some(handle => handle.active)) {
          this.pending.delete(event.ordinal);
          entry.settled?.();
        }
      }
    }
    if (!this.pending.size) this.stopTimer();
  }

  /**
   * One decision for a batch (#475): every recipient prepares in one synchronous pass while the render cursor is still the
   * guard ahead of the onset, else none of it stays. A decline rolls the pass back and retries on the next refill; at the
   * deadline, a throw, a stale recipient or a pass that overran the guard, the batch is terminal and delivers no leaf.
   */
  private prepareBatch(entry: PendingOccurrence, now: number): void {
    if (entry.rejected || entry.delivered) return;
    const event = entry.occurrence;
    const members = [...entry.eligible].filter(subscription => subscription.prepare);
    if (members.every(member => entry.prepared.has(member))) return;
    const deadline = event.frame - this.guard;
    if (now >= deadline) return this.reject(entry, entry.declined ? "declined" : "missed", entry.declined ? entry.decliner : undefined);
    const started = this.clock();
    let failure: { reason: "declined" | "threw"; detail?: unknown } | undefined;
    for (const member of members) {
      if (entry.prepared.has(member)) continue;
      let handle: PreparedSound | undefined;
      try { handle = member.prepare!(event); }
      catch (error) { failure = { reason: "threw", detail: error }; break; }
      if (this.pending.get(event.ordinal) !== entry || entry.rejected || !entry.eligible.has(member)) {
        handle?.cancel(this.frame);
        return;
      }
      if (!handle) { failure = { reason: "declined", detail: member.label }; entry.decliner = member.label; break; }
      entry.prepared.set(member, handle);
    }
    // Firefox holds currentTime for the task: the wall clock bounds how far the render thread can have moved meanwhile
    const reached = Math.max(this.frame, now + Math.ceil((this.clock() - started) * this.context.sampleRate / 1000));
    if (reached >= deadline) return this.reject(entry, failure ? failure.reason : "stall", failure?.detail);
    if (failure?.reason === "threw") return this.reject(entry, "threw", failure.detail);
    if (failure) {
      entry.declined = true;
      for (const handle of entry.prepared.values()) handle.cancel(this.frame);
      entry.prepared.clear();
      return;
    }
    for (const member of members) entry.attempted.add(member);
    if (entry.cancelAt !== undefined) for (const handle of entry.prepared.values()) handle.cancel(entry.cancelAt);
  }

  /** Terminal: every prepared handle is taken back and no recipient takes ordinary delivery. */
  private reject(entry: PendingOccurrence, reason: BatchRejection, detail?: unknown): void {
    if (entry.rejected || entry.delivered) return;
    entry.rejected = reason;
    for (const handle of entry.prepared.values()) handle.cancel(this.frame);
    entry.prepared.clear();
    for (const member of entry.eligible) if (member.prepare) entry.attempted.add(member);
    this.options.rejected?.(entry.occurrence, reason, detail);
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
