import { describe, expect, it } from "vitest";
import { peakMeterSource } from "../peak-meter-processor";
import type { StereoPeakReading } from "../peak-meter";

type TestReading = StereoPeakReading & { id: number };
type TestPort = { onmessage?: (event: { data: string | number }) => void; postMessage: (reading: TestReading) => void };
type TestProcessor = { port: TestPort; process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean };

function meter(windowFrames: number) {
  let reading: TestReading | undefined;
  class TestWorklet {
    readonly port: TestPort = { postMessage: value => { reading = value; } };
  }
  const construct = new Function("AudioWorkletProcessor", `
    let currentFrame = 0;
    let Processor;
    const registerProcessor = (_, constructor) => { Processor = constructor; };
    ${peakMeterSource}
    return {
      Processor,
      render(processor, frame, inputs, outputs) {
        currentFrame = frame;
        return processor.process(inputs, outputs);
      },
    };
  `) as (context: typeof TestWorklet) => {
    Processor: new (options: { processorOptions: { windowFrames: number } }) => TestProcessor;
    render: (processor: TestProcessor, frame: number, inputs: Float32Array[][], outputs: Float32Array[][]) => boolean;
  };
  const { Processor, render } = construct(TestWorklet);
  const processor = new Processor({ processorOptions: { windowFrames } });
  return {
    process(frame: number, quantum: number, ...channels: number[][]) {
      return render(processor, frame, [channels.map(channel => Float32Array.from(channel))], [[new Float32Array(quantum)]]);
    },
    read() {
      processor.port.onmessage?.({ data: 1 });
      return reading;
    },
    command(data: "close" | "reset") { processor.port.onmessage?.({ data }); },
  };
}

describe("rendered stereo peaks", () => {
  it("keeps both opposite-polarity peaks and retains a transient through a silent window between reads", () => {
    const tap = meter(4);
    expect(tap.read()).toEqual({ id: 1, frameEnd: undefined, current: [0, 0], held: [0, 0] });
    tap.process(12, 4, [0, .875, 0, 0], [0, -.875, 0, 0]);
    expect(tap.read()).toEqual({ id: 1, frameEnd: 16, current: [.875, .875], held: [.875, .875] });
    tap.process(16, 4, [0, 0, 1, 0], [0, 0, -.5, 0]);
    tap.process(20, 4);
    expect(tap.read()).toEqual({ id: 1, frameEnd: 24, current: [0, 0], held: [1, .875] });
    tap.command("reset");
    expect(tap.read()).toEqual({ id: 1, frameEnd: 24, current: [0, 0], held: [0, 0] });
  });

  it("splits windows at frame boundaries independent of the render quantum", () => {
    const tap = meter(5);
    tap.process(100, 3, [0, .125, .25], [0, .5, 0]);
    expect(tap.read()).toMatchObject({ frameEnd: undefined, current: [0, 0], held: [.25, .5] });
    tap.process(103, 4, [0, -.5, .75, 0], [0, 0, .625, 0]);
    expect(tap.read()).toMatchObject({ frameEnd: 105, current: [.5, .5], held: [.75, .625] });
    tap.command("reset");
    tap.process(107, 4, [0, 0, 0, .125], [0, 0, 0, .25]);
    expect(tap.read()).toMatchObject({ frameEnd: 110, current: [.75, .625], held: [.125, .25] });
    tap.command("close");
    expect(tap.process(111, 4)).toBe(false);
  });
});
