import type { InterfaceItem, SoundLink } from "@shared/types/sound";
import { clamp } from "./parameters";

export function inletValue(item: InterfaceItem, base: number, signals: readonly number[]): number {
  const inputs = item.accepts === "one" ? signals.slice(0, 1) : signals;
  return modulatedValue(item, base, inputs.reduce((sum, value) => sum + value, 0));
}

/** `sum` is in units of the control's scale; `octaves` is the unranged sum on a control with octave modulation (#472):
 * value = base · 2^(octaves · log2(max / min) / 2) + sum · scale, clamped to the range. */
export function modulatedValue(item: InterfaceItem, base: number, sum: number, octaves = 0): number {
  const min = item.min ?? 0;
  const max = item.max ?? 1;
  const scale = min < 0 && max > 0 ? Math.max(-min, max) : max - min;
  const value = octaves && item.modulation === "octaves" && min > 0
    ? Math.max(base, min) * 2 ** (octaves * Math.log2(max / min) / 2) : base;
  return clamp(value + sum * scale, min, max);
}

/** An unranged link into a control with octave modulation moves it in octaves. */
export const octaveLink = (link: SoundLink, target: InterfaceItem): boolean => target.modulation === "octaves" && !link.range;

/** An Assign route's phase shift in turns (#444): the source is sampled this far ahead; 0 for an ordinary link. */
export const routePhase = (link: SoundLink): number => link.assign !== undefined ? link.phase ?? 0 : 0;

/** With a range, the endpoints are offsets in the destination's units. Without one, depth scales the original signal.
 * An Assign route (#444) has neither: depth × sample + offset, in the control's scale – or in octaves on a control with
 * octave modulation (#472), where `octaveLink` holds for every Assign route. */
export function controlMapping(link: SoundLink, source: InterfaceItem, target: InterfaceItem, bipolar: boolean) {
  const depth = link.depth ?? 1;
  if (link.assign !== undefined) {
    const offset = link.offset ?? 0;
    return (value: number) => value * depth + offset;
  }
  if (!link.range && !link.curve) return (value: number) => value * depth;
  const lo = source.min ?? (bipolar ? -1 : 0), hi = source.max ?? 1;
  const ease = (t: number) =>
    link.curve === "ease-in" ? t * t : link.curve === "ease-out" ? t * (2 - t) : t;
  if (!link.range && lo < 0 && hi > 0) {
    // Each half of a bipolar modulation signal has its own excursion from rest.
    return (value: number) => {
      const endpoint = value < 0 ? lo : hi;
      return depth * endpoint * ease(clamp(value / endpoint, 0, 1));
    };
  }
  const scale = (target.min ?? 0) < 0 && (target.max ?? 1) > 0
    ? Math.max(-target.min!, target.max!) : (target.max ?? 1) - (target.min ?? 0);
  const [a, b] = link.range ?? [lo * scale, hi * scale];
  return (value: number) => {
    const t = clamp((value - lo) / (hi - lo || 1), 0, 1);
    const progress = ease(t);
    return depth * (a + progress * (b - a)) / (scale || 1);
  };
}
