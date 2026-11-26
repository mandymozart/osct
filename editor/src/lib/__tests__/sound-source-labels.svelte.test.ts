import { flushSync, mount, unmount } from "svelte";
import { expect, it, vi } from "vitest";
import { pluginSoundSpecs, type SoundData, type SoundLink } from "@shared/types/sound";
import Fields from "../panels/SoundModuleFields.svelte";

it("names attached sources in the cables and picker, resolves a nested alias, and saves the real outlet", async () => {
  pluginSoundSpecs.set("bookLfo", { label:"LFO",description:"Oscillator",interface:{out:{signal:"control",direction:"out"}} });
  pluginSoundSpecs.set("splitSignal", { label:"Splitter",description:"Dual outlet",interface:{
    out:{signal:"control",direction:"out"}, inverse:{signal:"control",direction:"out"},
  }});
  pluginSoundSpecs.set("oneMeter", { label:"Meter", description:"Meter",interface:{peak:{signal:"control",direction:"out"}}});
  const nodeSources = {
    "screen/0":{module:"bookLfo",entityName:"Cross:1"},
    "screen/1":{module:"bookLfo",entityName:"Cross 2"},
    "screen/2":{module:"bookLfo",entityName:"Cross 2"},
    "screen/3":{module:"splitSignal",entityName:"Pad"},
    "screen/4":{module:"oneMeter",entityName:"Meter"},
  };
  const sound: SoundData = {
    modules:{voice:{module:"sampler"}},
    links:[{from:{at:"bank",item:"wave"},to:{at:"voice",item:"pitch"}}],
    compounds:{
      first:{members:["screen/0"],interface:{signal:{at:"screen/0",item:"out"}}},
      bank:{members:["first"],interface:{wave:{at:"first",item:"signal"}}},
    },
  };
  const change = vi.fn<(links:SoundLink[])=>void>();
  const ui = mount(Fields, {target:document.body,props:{module:sound.modules.voice,at:"voice",sound,nodeSources,cardColours:{"screen/0":"picture"},onlinks:change,onchange:vi.fn()}});
  try {
    flushSync();
    document.querySelector<HTMLButtonElement>('[aria-label="Cables for pitch"]')!.click();
    flushSync();
    const plug = document.querySelector('[aria-label="Edit Cross:1:LFO cable"]')!;
    expect(plug.querySelector("span")?.textContent).toBe("Cross:1");
    expect(plug.querySelector(".type-badge")?.textContent).toBe("LFO");
    expect(plug.querySelector<HTMLElement>(".type-badge")?.style.getPropertyValue("--type-color")).toBe("var(--signal-picture)");
    expect(document.querySelector('[aria-label="Disconnect Cross:1:LFO"]')).toBeTruthy();
    const picker = document.querySelector<HTMLSelectElement>('[aria-label="Feed pitch"]')!;
    expect(Array.from(picker.options, o=>o.textContent)).toEqual([
      "Choose source…", "Cross 2:LFO (screen/1)", "Cross 2:LFO (screen/2)", "Pad:Splitter:out", "Pad:Splitter:inverse", "Meter:peak",
    ]);
    picker.value = picker.options[2].value;
    picker.dispatchEvent(new Event("change", {bubbles:true}));
    flushSync();
    document.querySelector<HTMLButtonElement>('[aria-label="Connect cable"]')!.click();
    expect(change).toHaveBeenCalledWith([...sound.links,{from:{at:"screen/2",item:"out"},to:{at:"voice",item:"pitch"},depth:1}]);
  } finally { await unmount(ui); for (const type of ["bookLfo","splitSignal","oneMeter"]) pluginSoundSpecs.delete(type); }
});
