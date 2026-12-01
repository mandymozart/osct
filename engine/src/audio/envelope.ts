import type { Factory } from "./runtime";
import type { PreparedSound } from "./transport";

interface Point { time: number; value: number }

/** The trajectory's value at `time`: linear between points, the last point's value after it. */
function at(points: readonly Point[], time: number) {
  let previous = points[0];
  for (let i = 1; i < points.length; i++) {
    const next = points[i];
    if (time < next.time) {
      const span = next.time - previous.time;
      return span <= 0 ? next.value : previous.value + (next.value - previous.value) * Math.max(0, (time - previous.time) / span);
    }
    previous = next;
  }
  return previous.value;
}

/**
 * The built-in gate-driven ADSR (#440). `gateOn` runs attack (to 1) and decay (to sustain) from the instantaneous value;
 * `gateOff` runs the release (to 0) from it. One trajectory on the audio clock feeds both outlets: `signal`, an audio-rate
 * DC (a ConstantSource's automation) for a VCA's cv, and `value`, the same trajectory read at the asked frame. `curved`
 * is a quadratic approximated by 32 native linear segments. An edge prepared for a frame lands on that frame.
 */
export const envelope: Factory = ({ context, settings, live }) => {
  const signal = context.createConstantSource();
  signal.offset.value = 0;
  signal.start();
  let points: Point[] = [{ time: context.currentTime, value: 0 }];
  let paused: Point[] | undefined;
  /** Gate state after the latest scheduled edge, with its time. */
  let gated = false;
  let lastEdge = -Infinity;
  let disposed = false;

  function schedule(from: number, next: Point[]) {
    signal.offset.cancelScheduledValues(from);
    let previousTime = -Infinity;
    for (const point of next) {
      if (point.time <= previousTime) signal.offset.setValueAtTime(point.value, point.time);
      else if (previousTime === -Infinity) signal.offset.setValueAtTime(point.value, point.time);
      else signal.offset.linearRampToValueAtTime(point.value, point.time);
      previousTime = point.time;
    }
    points = [...points.filter(point => point.time < from), ...next];
  }

  function edge(item: string, time: number): boolean {
    if (disposed || paused || (item !== "gateOn" && item !== "gateOff") || time < lastEdge) return false;
    if (item === "gateOff" && !gated) return false;
    const next: Point[] = [{ time, value: at(points, time) }];
    const segment = (duration: number, target: number) => {
      const begin = next[next.length - 1];
      if (duration <= 0) { next.push({ time: begin.time, value: target }); return; }
      const steps = settings.curve === "curved" ? 32 : 1;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        next.push({ time: begin.time + duration * t, value: begin.value + (target - begin.value) * (steps === 1 ? t : t * t) });
      }
    };
    gated = item === "gateOn";
    lastEdge = time;
    if (gated) {
      segment(live.values.attack, 1);
      segment(live.values.decay, live.values.sustain);
    } else segment(live.values.release, 0);
    schedule(time, next);
    return true;
  }

  return {
    output: signal,
    fire(item) { edge(item, context.currentTime); },
    prepareEvent(item, frame): PreparedSound | undefined {
      const time = frame / context.sampleRate;
      if (time < context.currentTime) return;
      const before = { points, gated, lastEdge };
      if (!edge(item, time)) return;
      return {
        cancel(effectiveFrame) {
          // A cancelled edge that has not sounded yet is taken back; one already sounding keeps its trajectory.
          if (effectiveFrame / context.sampleRate > time || lastEdge !== time) return;
          gated = before.gated;
          lastEdge = before.lastEdge;
          schedule(time, [{ time, value: at(before.points, time) }, ...before.points.filter(point => point.time > time)]);
        },
      };
    },
    tick() { live.values.value = at(points, context.currentTime); },
    controlValue(name, frame) { if (name === "value") return at(points, frame / context.sampleRate); },
    hold() {
      if (paused) return;
      const now = context.currentTime;
      const value = at(points, now);
      paused = [{ time: 0, value }, ...points.filter(p => p.time > now).map(p => ({ time: p.time - now, value: p.value }))];
      schedule(now, [{ time: now, value }]);
      lastEdge = -Infinity;
    },
    resume() {
      if (!paused) return;
      const now = context.currentTime;
      const shifted = paused.map(p => ({ time: now + p.time, value: p.value }));
      paused = undefined;
      schedule(now, shifted);
    },
    dispose() { disposed = true; signal.stop(); signal.disconnect(); },
  };
};
