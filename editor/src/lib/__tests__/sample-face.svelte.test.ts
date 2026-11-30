import { flushSync, mount, unmount } from "svelte";
import { expect, it, vi } from "vitest";
import { pluginSoundSpecs, type FacePatch } from "@shared/types/sound";
import { plugins } from "../plugins.svelte";
import SoundModuleFields from "../panels/SoundModuleFields.svelte";

it("adds the registered waveform beneath the Inspector source picker and honors its own face patch", async () => {
  const state = $state<{face: FacePatch}>({face:{}});
  const owner = "lateWaveform";
  const ui = mount(SoundModuleFields, { target: document.body, props: {
    module: { module: owner }, get face() { return state.face; }, onchange: vi.fn(),
  } });
  try {
    flushSync();
    expect(document.querySelector(".sample-waveform")).toBeNull();
    pluginSoundSpecs.set(owner, { description:"test", src:"audio",
      displays: { take:{kind:"sampleWaveform", source:"src", start:"cue"} },
      interface: { cue:{signal:"control",min:0,max:1} },
    });
    plugins.version++;
    flushSync();
    const picker = document.querySelector('[aria-label="Sample"]')!;
    const waveform = document.querySelector('.sample-waveform')!;
    const knob = document.querySelector('[role="slider"][aria-label="cue"]')!;
    expect(waveform.querySelectorAll("canvas")).toHaveLength(2);
    expect(picker.compareDocumentPosition(waveform) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(waveform.compareDocumentPosition(knob) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    state.face = {take:{order:2}};
    flushSync();
    expect(knob.compareDocumentPosition(waveform) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    state.face = {take:{control:"none"}};
    flushSync();
    expect(document.querySelector(".sample-waveform")).toBeNull();
  } finally {
    await unmount(ui);
    pluginSoundSpecs.delete(owner);
    plugins.version++;
  }
});
