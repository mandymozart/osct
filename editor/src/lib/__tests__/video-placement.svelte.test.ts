import { expect, it, vi } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import Fields from "../panels/SoundModuleFields.svelte";
import { videoKey } from "../logic/video-placements";

it("keeps a stale witness visible until a real replacement is selected", async () => {
  const placement = {scene:"chapter",target:"poster",nodeId:"video-b"};
  const previous = {...placement,nodeId:"removed"};
  const onvideo = vi.fn();
  const ui = mount(Fields, {target:document.body, props:{module:{module:"follower",values:{mode:"play-state"},videoPlacement:previous},
    videos:[{placement,label:"Chapter › Poster › Video B"}], onchange:vi.fn(), onvideo}});
  try {
    flushSync();
    const field=document.querySelector<HTMLSelectElement>('[aria-label="Video placement"]')!;
    expect(field.selectedOptions[0].textContent).toContain("removed");
    expect(onvideo).not.toHaveBeenCalled();
    field.value=videoKey(placement);field.dispatchEvent(new Event("change",{bubbles:true}));
    expect(onvideo).toHaveBeenCalledWith(placement);
  } finally {await unmount(ui);}
});

