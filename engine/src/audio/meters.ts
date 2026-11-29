/**
 * The meters (#435): what a level meter reads, as the SCUTOONS deck reads it (`deck/core/src/meters.rs`) – one model for
 * every strip, kept here and nowhere else so a later shared module can replace this one. A linear peak sits on a dB scale
 * from the floor (silence) to a little headroom above 0 dBFS (`levelDb`, `meterPosition`), its zone is green / amber / red
 * (`meterZone`), a peak line holds the highest recent peak and falls back (`fallingPeak`), the limiter's reduction fills
 * a bar (`limiterBar`). Values and names follow the deck's.
 */

/** A held peak loses 63 % per this many seconds (a meter, not a scope) */
export const FALL_SECONDS = 0.25;
/** The scale: dBFS from the floor (silence) to the top (headroom above the 0 dB mark, so a clip shows) */
export const FLOOR_DB = -48;
export const TOP_DB = 3;
/** The zones' edges (dB): below `OK_DB` green, up to `HOT_DB` amber, above red (digital full scale is 0) */
export const OK_DB = -12;
export const HOT_DB = -3;
/** The limiter's bar is full at this gain reduction (dB) */
export const LIMITER_FULL_DB = 12;

export type MeterZone = "ok" | "hot" | "clip";

const unit = (x: number): number => Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0;

/** A linear level (1 = full scale) in dB, floored at the scale's bottom (silence = the floor) */
export function levelDb(linear: number): number {
  if (!Number.isFinite(linear) || linear <= 0) return FLOOR_DB;
  return Math.max(FLOOR_DB, 20 * Math.log10(linear));
}

/** A linear gain in dB for a readout: −Infinity for silence, no floor (gain 0.5 is −6.02 dB) */
export function gainDb(linear: number): number {
  return Number.isFinite(linear) && linear > 0 ? 20 * Math.log10(linear) : -Infinity;
}

/** Where a dB value sits on the meter, 0 … 1 from the bottom (linear in dB) */
export function meterPosition(db: number): number {
  return unit((db - FLOOR_DB) / (TOP_DB - FLOOR_DB));
}

/** The limiter's gain reduction (dB, the sign does not matter) as a 0 … 1 bar */
export function limiterBar(db: number): number {
  return unit(Math.abs(db) / LIMITER_FULL_DB);
}

export function meterZone(db: number): MeterZone {
  return db >= HOT_DB ? "clip" : db >= OK_DB ? "hot" : "ok";
}

/** A *max* readout is clipped once it went above digital full scale */
export const clipped = (linear: number): boolean => Number.isFinite(linear) && linear > 1;

/** The peak line: the held peak `dt` seconds later falls towards zero unless `peak` is higher (linear levels) */
export function fallingPeak(held: number, peak: number, dt: number): number {
  const keep = Math.exp(-Math.max(0, dt) / FALL_SECONDS);
  const level = Number.isFinite(peak) && peak > 0 ? peak : 0;
  return Math.max(level, (Number.isFinite(held) ? held : 0) * keep);
}

/** A dB readout as the strips write it: one decimal, a true minus, `-inf` for silence */
export function formatDb(db: number): string {
  if (!Number.isFinite(db) || db <= -1000) return "-inf";
  const rounded = Math.round(db * 10) / 10;
  if (rounded === 0) return "0.0";
  return (rounded < 0 ? "−" : "+") + Math.abs(rounded).toFixed(1);
}
