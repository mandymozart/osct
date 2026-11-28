interface MeterProcessorOptions {
  processorOptions: { windowFrames: number };
}

declare const currentFrame: number;
declare function registerProcessor(name: string, processor: new (options: MeterProcessorOptions) => AudioWorkletProcessor): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

// This function is serialized into an AudioWorklet module and uses only worklet globals.
function registerPeakMeter(name: string): void {
  class PeakMeterProcessor extends AudioWorkletProcessor {
    private readonly windowFrames: number;
    private frames = 0;
    private endFrame: number | undefined;
    private currentLeft = 0;
    private currentRight = 0;
    private windowLeft = 0;
    private windowRight = 0;
    private heldLeft = 0;
    private heldRight = 0;
    private closed = false;

    constructor(options: MeterProcessorOptions) {
      super();
      this.windowFrames = options.processorOptions.windowFrames;
      this.port.onmessage = ({ data }) => {
        if (data === "close") this.closed = true;
        else if (data === "reset") {
          this.heldLeft = 0;
          this.heldRight = 0;
        } else {
          this.port.postMessage({ id: data, frameEnd: this.endFrame,
            current: [this.currentLeft, this.currentRight], held: [this.heldLeft, this.heldRight] });
        }
      };
    }

    process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
      if (this.closed) return false;
      const [left, right] = inputs[0];
      const quantum = outputs[0][0].length;
      for (let i = 0; i < quantum; i++) {
        const peakL = Math.abs(left?.[i] ?? 0);
        const peakR = Math.abs(right?.[i] ?? 0);
        this.windowLeft = Math.max(this.windowLeft, peakL);
        this.windowRight = Math.max(this.windowRight, peakR);
        this.heldLeft = Math.max(this.heldLeft, peakL);
        this.heldRight = Math.max(this.heldRight, peakR);
        if (++this.frames !== this.windowFrames) continue;
        this.endFrame = currentFrame + i + 1;
        this.currentLeft = this.windowLeft;
        this.currentRight = this.windowRight;
        this.windowLeft = 0;
        this.windowRight = 0;
        this.frames = 0;
      }
      return true;
    }
  }
  registerProcessor(name, PeakMeterProcessor);
}

export const peakMeterName = "osct-stereo-peak-meter";
export const peakMeterSource = `(${registerPeakMeter.toString()})(${JSON.stringify(peakMeterName)});`;
