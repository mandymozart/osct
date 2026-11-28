import { peakMeterName, peakMeterSource } from "./peak-meter-processor";

export interface StereoPeakReading {
  /** Exclusive end of the latest complete measurement window on the audio timeline. */
  readonly frameEnd: number | undefined;
  readonly current: readonly [number, number];
  readonly held: readonly [number, number];
}

export interface PeakMeter {
  read(): Promise<StereoPeakReading | undefined>;
  resetHeld(): void;
  close(): void;
}

const ready = new WeakMap<BaseAudioContext, Promise<void>>();

function preparePeakMeter(context: BaseAudioContext): Promise<void> {
  let pending = ready.get(context);
  if (pending) return pending;
  const url = URL.createObjectURL(new Blob([peakMeterSource], { type: "text/javascript" }));
  pending = context.audioWorklet.addModule(url).catch(error => {
    ready.delete(context);
    throw error;
  }).finally(() => URL.revokeObjectURL(url));
  ready.set(context, pending);
  return pending;
}

export async function observeStereoPeaks(source: AudioNode, windowFrames: number, lifetime: AbortSignal): Promise<PeakMeter | undefined> {
  if (lifetime.aborted || !source.context.audioWorklet) return;
  if (!Number.isSafeInteger(windowFrames) || windowFrames < 1) throw new RangeError("Invalid peak meter window");
  await preparePeakMeter(source.context);
  if (lifetime.aborted) return;
  const tap = new AudioWorkletNode(source.context, peakMeterName, {
    numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1],
    channelCount: 2, channelCountMode: "explicit", processorOptions: { windowFrames },
  });
  // The output supplies the render quantum length and has no destination connection.
  source.connect(tap);

  let closed = false;
  let sequence = 0;
  let pending: { id: number; reading: Promise<StereoPeakReading | undefined>; finish: (value?: StereoPeakReading) => void } | undefined;
  function finishPending(value?: StereoPeakReading): void {
    const reading = pending;
    pending = undefined;
    reading?.finish(value);
  }
  function close(): void {
    if (closed) return;
    closed = true;
    lifetime.removeEventListener("abort", close);
    finishPending();
    source.disconnect(tap);
    tap.port.postMessage("close");
    tap.port.close();
  }
  lifetime.addEventListener("abort", close, { once: true });
  tap.onprocessorerror = close;
  tap.port.onmessage = ({ data }: MessageEvent<StereoPeakReading & { id: number }>) => {
    if (data.id !== pending?.id) return;
    const { frameEnd, current, held } = data;
    finishPending({ frameEnd, current, held });
  };

  return {
    read() {
      if (closed) return Promise.resolve(undefined);
      if (pending) return pending.reading;
      const id = ++sequence;
      let finish!: (value?: StereoPeakReading) => void;
      const reading = new Promise<StereoPeakReading | undefined>(resolve => { finish = resolve; });
      pending = { reading, id, finish };
      tap.port.postMessage(id);
      return reading;
    },
    resetHeld() {
      if (closed) return;
      finishPending();
      tap.port.postMessage("reset");
    },
    close,
  };
}
