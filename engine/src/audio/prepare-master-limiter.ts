import { processorSource } from "./dynamics-worklet";
import type { MasterLimiterFactory } from "./master-output";

const processorName = "osct-master-limiter";
const prepared = new WeakMap<AudioContext, Promise<MasterLimiterFactory | undefined>>();

const createLimiter: MasterLimiterFactory = (context, ceiling) => {
  const state = { ceiling: Number(ceiling), release: 50, bypass: false };
  const node = new AudioWorkletNode(context, processorName, {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [2],
    channelCount: 2,
    channelCountMode: "explicit",
    processorOptions: { type: "limiter", state },
  });
  return {
    input: node,
    output: node,
    setCeiling(next) { node.port.postMessage({ ...state, ceiling: Number(next) }); },
    dispose() {
      node.port.postMessage(null);
      node.port.close();
    },
  };
};

/** Resolve before the first graph so every graph on this context uses the same factory. */
export function prepareMasterLimiter(context: AudioContext): Promise<MasterLimiterFactory | undefined> {
  let pending = prepared.get(context);
  if (!pending) {
    pending = registerLimiter(context);
    prepared.set(context, pending);
  }
  return pending;
}

async function registerLimiter(context: AudioContext): Promise<MasterLimiterFactory | undefined> {
  if (!context.audioWorklet || typeof AudioWorkletNode === "undefined") return;
  const source = processorSource.replace("PROCESSOR_NAME", processorName);
  const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
  try {
    await context.audioWorklet.addModule(url);
    return createLimiter;
  } catch (error) {
    console.warn("[sound] The limiter worklet could not load. Using the native Master compressor.", error);
  } finally {
    URL.revokeObjectURL(url);
  }
}
