import { expect, it } from "vitest";
import { runInNewContext } from "node:vm";
import { detectorSource } from "../../../../fixtures/sound-lab/plugins/dynamics/worklet";
const { CompressorDetector, GateDetector, LimiterDetector } = runInNewContext(detectorSource + "\n({ CompressorDetector, GateDetector, LimiterDetector })");

const rate = 48000;
const level = (db: number) => 10 ** (db / 20);
function advance(frames: number, sample: () => number) {
  let last = 0;
  for (let i = 0; i < frames; i++) last = sample();
  return last;
}

it("compresses from programme or the connected key, including silence", () => {
  const detector = new CompressorDetector(rate);
  expect(detector.gain(level(-6), 0)).toBe(1);
  const reduction = (key?: number) => -20 * Math.log10(detector.gain(level(-6), key));
  expect(advance(480, () => reduction())).toBeCloseTo(5.69, 2);
  expect(advance(rate, () => reduction(level(-6)))).toBeCloseTo(9, 4);
  expect(advance(4800, () => reduction(0))).toBeCloseTo(3.31, 2);
});

it("retains gate state in the hysteresis band and opens and closes exponentially", () => {
  const gate = new GateDetector(rate);
  const step = (db: number, frames: number) => advance(frames, () => gate.gain(level(db)));
  expect(step(-48, 100)).toBe(0);
  expect(step(-24, 240)).toBeCloseTo(.632, 3);
  expect(step(-37, rate)).toBeCloseTo(1, 5);
  expect(step(-48, 2400)).toBeCloseTo(.368, 3);
  expect(step(-37, rate)).toBeLessThan(.001);
});

it.each([-6, -1])("limits a sustained tone with linked gain at %i dB, then releases the probe", ceiling => {
  const limiter = new LimiterDetector(rate);
  const bound = level(ceiling);
  for (let i = 0; i <= rate; i++) {
    const loud = Math.cos(i * 2 * Math.PI / 48);
    const gain = limiter.gain(Math.max(Math.abs(loud), .1), ceiling);
    expect(Math.abs(loud * gain)).toBeLessThanOrEqual(bound + 1e-8);
    if (i >= 480) expect(gain).toBeCloseTo(bound, 5);
  }
  advance(479, () => limiter.gain(.1, ceiling));
  for (const tau of [1, 2, 3]) {
    const gain = advance(2400, () => limiter.gain(.1, ceiling));
    expect(gain).toBeCloseTo(1 - (1 - bound) * Math.exp(-tau), 5);
  }
});
