/** A random sample-and-hold outlet has one value per cycle across both reader threads. */
export function randomLfoValue(seed: number, cycle: number): number {
  let bits = Math.imul(seed ^ Math.floor(cycle), 0x45d9f3b);
  bits = Math.imul(bits ^ (bits >>> 16), 0x45d9f3b);
  return ((bits ^ (bits >>> 16)) >>> 0) / 0x80000000 - 1;
}
