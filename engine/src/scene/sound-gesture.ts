import type { SoundPore } from "@shared/types/sound";

interface Axis { value: number; min: number; max: number }

/** A drag is relative to the values at pointer-down, across 140 screen pixels. */
export function createSoundGesture(gesture: SoundPore["gesture"], axes: Axis[], spring: boolean, set: (values: number[]) => void) {
  return {
    move(x: number, y: number) {
      const dx = x / 140, dy = -y / 140;
      set(axes.map(({ value, min, max }, i) => {
        const change = gesture === "pull" || i === 1 ? dy : gesture === "turn" ? dx + dy : dx;
        return Math.min(max, Math.max(min, value + change * (max - min)));
      }));
    },
    end() { if (spring) set(axes.map(axis => axis.value)); },
  };
}
