import { expect, it } from "vitest";
import { pluginSoundSpecs, type SoundModuleSpec } from "@shared/types/sound";
import { soundFaceItems, waveformSource } from "../sound-face";
import { flowOf, rowsOf, waveformRows } from "../flow";
import { project } from "../project";

it("places a plugin display after the Inspector file picker and keeps the card independently configurable", () => {
  const spec: SoundModuleSpec = { description: "sample", src: "audio", interface: {
    start: { signal: "control" }, length: { signal: "control" },
  }, displays: { sampleView: { kind: "sampleWaveform", source: "src", start: "start", length: "length" } } };
  const inspector = soundFaceItems(spec, "inspector");
  expect(inspector.map(item => [item.name,item.face.control])).toEqual([["sampleView","wave"],["start","knob"],["length","knob"]]);
  expect(soundFaceItems(spec, "inspector", { sampleView: { control: "none" } })[0].face.control).toBe("none");
  expect(soundFaceItems(spec, "inspector", { sampleView: { order: 20 } }).at(-1)?.name).toBe("sampleView");
  expect(waveformSource({ module: "test", values: { sample: "old.wav" } })).toBe("old.wav");
  expect(waveformSource({ module: "test", src: "new.wav", values: { sample: "old.wav" } })).toBe("new.wav");
  pluginSoundSpecs.set("testWaveform", spec);
  try {
    const boxes = (control: "wave"|"none") => flowOf(project({ scenes: [{ id: "s", label: "S", targets: [],
      sound: { modules: { drum: { module: "testWaveform" } }, links: [] },
      canvas: { faces: { "sound:drum": { node: { sampleView: { control, order: 5 } } } } },
    }] }, {level:"scene",scene:"s"})).boxes;
    const visible = boxes("wave").find(box=>box.id==="sound:drum")!;
    const hidden = boxes("none").find(box=>box.id==="sound:drum")!;
    expect(visible.h).toBeGreaterThan(hidden.h);
    expect(visible.ports).toEqual(hidden.ports);
    expect(visible.ports.some(port => port.label === "sampleView")).toBe(false);
    expect(waveformRows(visible.node, rowsOf(visible.ports)).map(r => [r.name, r.before])).toEqual([["sampleView",2]]);
  } finally { pluginSoundSpecs.delete("testWaveform"); }
});
