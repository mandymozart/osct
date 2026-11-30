import { describe, expect, it } from "vitest";
import {
  FALL_SECONDS, FLOOR_DB, HOT_DB, LIMITER_FULL_DB, OK_DB, TOP_DB, clipped, fallingPeak, formatDb, gainDb, levelDb, limiterBar, meterPosition, meterZone,
} from "../meters";

describe("the meter model (the SCUTOONS deck's, #435)", () => {
  it("keeps the deck's constants", () => {
    expect([FLOOR_DB, TOP_DB, OK_DB, HOT_DB, FALL_SECONDS, LIMITER_FULL_DB]).toEqual([-48, 3, -12, -3, .25, 12]);
  });

  it("reads a linear level in dB, silence at the floor", () => {
    expect(levelDb(1)).toBe(0);
    expect(levelDb(.5)).toBeCloseTo(-6.0206, 4);
    expect(levelDb(0)).toBe(FLOOR_DB);
    expect(levelDb(1e-9)).toBe(FLOOR_DB);
    expect(levelDb(Number.NaN)).toBe(FLOOR_DB);
    expect(levelDb(10 ** (2 / 20))).toBeCloseTo(2, 6);
  });

  it("places dB linearly between the floor and the top", () => {
    expect(meterPosition(FLOOR_DB)).toBe(0);
    expect(meterPosition(TOP_DB)).toBe(1);
    expect(meterPosition(0)).toBeCloseTo(48 / 51, 9);
    expect(meterPosition(-24)).toBeCloseTo(24 / 51, 9);
    expect(meterPosition(-90)).toBe(0);
    expect(meterPosition(12)).toBe(1);
  });

  it("colours green below −12, amber to −3, red above", () => {
    expect(meterZone(-12.01)).toBe("ok");
    expect(meterZone(-12)).toBe("hot");
    expect(meterZone(-3.01)).toBe("hot");
    expect(meterZone(-3)).toBe("clip");
    expect(meterZone(1)).toBe("clip");
  });

  it("drops the peak line by 63 % per 0.25 s unless a higher peak comes", () => {
    expect(fallingPeak(1, 0, FALL_SECONDS)).toBeCloseTo(Math.exp(-1), 9);
    expect(fallingPeak(1, 0, 0)).toBe(1);
    expect(fallingPeak(.2, .5, .1)).toBe(.5);
    expect(fallingPeak(.5, .1, -1)).toBe(.5);
    expect(fallingPeak(Number.NaN, Number.NaN, .1)).toBe(0);
  });

  it("calls a max above full scale clipped, and full scale itself not", () => {
    expect(clipped(1)).toBe(false);
    expect(clipped(1.0001)).toBe(true);
    expect(clipped(Number.POSITIVE_INFINITY)).toBe(false);
  });

  it("fills the limiter bar at 12 dB of reduction", () => {
    expect(limiterBar(-6)).toBe(.5);
    expect(limiterBar(24)).toBe(1);
  });

  it("writes gain readouts as the strips do: unity 0.0, half −6.0, silence -inf", () => {
    expect(formatDb(gainDb(1))).toBe("0.0");
    expect(gainDb(.5)).toBeCloseTo(-6.0206, 4);
    expect(formatDb(gainDb(.5))).toBe("−6.0");
    expect(formatDb(gainDb(0))).toBe("-inf");
    expect(formatDb(1.24)).toBe("+1.2");
    expect(formatDb(-0.04)).toBe("0.0");
  });
});
