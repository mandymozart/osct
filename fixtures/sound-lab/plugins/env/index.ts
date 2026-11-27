import type { PluginApi, SoundFactory } from "osct-plugin-api";

interface Point { time: number; value: number }

function at(points: Point[], time: number) {
  let previous = points[0];
  for (const next of points.slice(1)) {
    if (time < next.time) {
      const fraction = Math.max(0, (time - previous.time) / (next.time - previous.time));
      return previous.value + (next.value - previous.value) * fraction;
    }
    previous = next;
  }
  return previous.value;
}

const envelope: SoundFactory = ({ context, settings, live }) => {
  const signal = context.createConstantSource();
  signal.offset.value = 0;
  signal.start();
  let points: Point[] = [{ time: context.currentTime, value: 0 }];
  let paused: Point[] | undefined;
  let gated = false;

  function schedule(next: Point[]) {
    const first = next[0];
    signal.offset.cancelScheduledValues(first.time);
    signal.offset.setValueAtTime(first.value, first.time);
    let previousTime = first.time;
    for (const point of next.slice(1)) {
      if (point.time === previousTime) signal.offset.setValueAtTime(point.value, point.time);
      else signal.offset.linearRampToValueAtTime(point.value, point.time);
      previousTime = point.time;
    }
    points = next;
  }

  return {
    output: signal,
    fire(item) {
      if (paused || (item !== "gateOn" && item !== "gateOff") || (item === "gateOff" && !gated)) return;
      const now = context.currentTime;
      const next = [{ time: now, value: at(points, now) }];
      function segment(duration: number, target: number) {
        const start = next[next.length - 1];
        if (duration <= 0) { next.push({ time: start.time, value: target }); return; }
        const steps = settings.curve === "curved" ? 32 : 1;
        for (let i = 1; i <= steps; i++) {
          const t = i / steps;
          next.push({ time: start.time + duration * t, value: start.value + (target - start.value) * (steps === 1 ? t : t * t) });
        }
      }
      gated = item === "gateOn";
      if (gated) {
        segment(live.values.attack, 1);
        segment(live.values.decay, live.values.sustain);
      } else segment(live.values.release, 0);
      schedule(next);
    },
    tick() { live.values.value = at(points, context.currentTime); },
    controlValue(name, frame) { if (name === "value") return at(points, frame / context.sampleRate); },
    hold() {
      if (paused) return;
      const now = context.currentTime;
      const value = at(points, now);
      paused = [{ time: 0, value }, ...points.filter(p => p.time > now).map(p => ({ time: p.time - now, value: p.value }))];
      schedule([{ time: now, value }]);
    },
    resume() {
      if (!paused) return;
      const now = context.currentTime;
      schedule(paused.map(p => ({ time: now + p.time, value: p.value })));
      paused = undefined;
    },
    dispose() { signal.stop(); signal.disconnect(); },
  };
};

export function register(api: PluginApi) {
  api.registerSoundModule("env", {
    label: "Envelope",
    description: "Gate-driven attack, decay, sustain and release",
    fields: { curve: { kind: "choice", label: "Curve", options: ["linear", "curved"] } },
    interface: {
      gateOn: { signal: "event" }, gateOff: { signal: "event" },
      attack: { signal: "control", min: 0, max: 60, default: .01, unit: "s" },
      decay: { signal: "control", min: 0, max: 60, default: .1, unit: "s" },
      sustain: { signal: "control", min: 0, max: 1, default: .7 },
      release: { signal: "control", min: 0, max: 60, default: .15, unit: "s" },
      value: { signal: "control", direction: "out", min: 0, max: 1 },
      signal: { signal: "audio", direction: "out" },
    },
  }, envelope);
}
