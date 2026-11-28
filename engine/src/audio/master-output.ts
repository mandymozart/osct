import { clamp, smooth } from "./parameters";
import type { Runtime, SoundLive, Values } from "./runtime";

export interface MasterLimiter {
  readonly input: AudioNode;
  readonly output: AudioNode;
  setCeiling?(decibels: number): void;
  dispose(): void;
}

/** Supplies a ready limiter for the context before the first graph acquires its output. */
export type MasterLimiterFactory = (context: AudioContext, ceiling: number) => MasterLimiter;

interface MasterControls {
  readonly experience: boolean;
  readonly settings: Values;
  readonly live: SoundLive;
}

interface MasterOutput {
  readonly gain: GainNode;
  readonly limiter: MasterLimiter;
  readonly factory?: MasterLimiterFactory;
  readonly writers: Set<MasterControls>;
  users: number;
  appliedGain: number;
  appliedCeiling?: number;
}

const outputs = new WeakMap<AudioContext, MasterOutput>();

export function masterOutputNode(context: AudioContext): AudioNode | undefined {
  return outputs.get(context)?.limiter.output;
}

function legacyLimiter(context: AudioContext): MasterLimiter {
  const compressor = context.createDynamicsCompressor();
  compressor.threshold.value = -1;
  compressor.knee.value = 0;
  compressor.ratio.value = 20;
  return { input: compressor, output: compressor, dispose() {} };
}

function masterWriter(output: MasterOutput): MasterControls | undefined {
  let first: MasterControls | undefined;
  for (const writer of output.writers) {
    if (writer.experience) return writer;
    first ??= writer;
  }
  return first;
}

function masterCeiling(writer?: MasterControls): number {
  const authored = writer?.live.values.ceiling ?? writer?.settings.ceiling;
  return typeof authored === "number" ? clamp(authored, -24, 0) : -1;
}

function applyControls(context: AudioContext, output: MasterOutput, writer?: MasterControls, immediate = false): void {
  const gain = writer?.settings.mute === true ? 0 : writer?.live.values.gain ?? 1;
  if (output.appliedGain !== gain) {
    output.appliedGain = gain;
    if (immediate) output.gain.gain.value = gain;
    else smooth(output.gain.gain, gain, context);
  }
  const ceiling = masterCeiling(writer);
  if (output.appliedCeiling === ceiling) return;
  output.limiter.setCeiling?.(ceiling);
  output.appliedCeiling = ceiling;
}

export function acquireMasterOutput(context: AudioContext, controls?: MasterControls, factory?: MasterLimiterFactory): Runtime {
  let output = outputs.get(context);
  if (output && factory && output.factory !== factory) {
    throw new Error("The shared Master limiter must be selected before the first graph opens");
  }
  if (!output) {
    const gain = context.createGain();
    const limiter = (factory ?? legacyLimiter)(context, masterCeiling(controls));
    try {
      gain.connect(limiter.input);
      limiter.output.connect(context.destination);
    } catch (error) {
      gain.disconnect();
      limiter.dispose();
      throw error;
    }
    output = { gain, limiter, factory, users: 0, appliedGain: 1, writers: new Set() };
    outputs.set(context, output);
  }
  const shared = output;
  const firstUser = shared.users++ === 0;
  if (controls) shared.writers.add(controls);
  const lease: Runtime = {
    input: shared.gain,
    tick() {
      if (controls && masterWriter(shared) === controls) applyControls(context, shared, controls);
    },
    dispose() {
      if (controls) shared.writers.delete(controls);
      if (--shared.users) {
        applyControls(context, shared, masterWriter(shared));
        return;
      }
      shared.gain.disconnect();
      shared.limiter.output.disconnect(context.destination);
      outputs.delete(context);
      shared.limiter.dispose();
    },
  };
  try {
    applyControls(context, shared, masterWriter(shared), firstUser);
    return lease;
  } catch (error) {
    lease.dispose();
    throw error;
  }
}
