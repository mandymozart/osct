import { expect, it, vi } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import WireMapping from "../panels/WireMapping.svelte";
import type { SoundLink } from "@shared/types/sound";

it.each(["model@params", "pass:scan:0@params"])("edits range and curve on a wire to %s", async at => {
  const wire: SoundLink = { from: { at: "macro", item: "out" }, to: { at, item: "amount" }, depth: -.5 };
  const change = vi.fn();
  const ui = mount(WireMapping, { target: document.body, props: { wire, onchange: change } });
  try {
    flushSync();
    document.querySelector<HTMLButtonElement>('[role="switch"]')!.click();
    expect(change).toHaveBeenCalledWith({ range: [0, 1] });
    Array.from(document.querySelectorAll("button")).find(b => b.textContent.trim() === "ease-in")!.click();
    expect(change).toHaveBeenCalledWith({ curve: "ease-in" });
  } finally { await unmount(ui); }
});

it("uses the same accessible mapping controls in the sound Inspector", async () => {
  const { default: Fields } = await import("../panels/SoundModuleFields.svelte");
  const link: SoundLink = {from:{at:"dial",item:"out"},to:{at:"amp",item:"gain"}};
  const onlinks = vi.fn();
  const ui = mount(Fields, {target:document.body, props: {module:{module:"vca"}, at:"amp",
    sound:{modules:{dial:{module:"macro"}},links:[link]}, onchange:vi.fn(),onlinks}});
  try {
    flushSync();
    document.querySelector<HTMLButtonElement>('[aria-label="Cables for gain"]')!.click();
    flushSync();
    document.querySelector<HTMLButtonElement>('[role="switch"][aria-label="Range"]')!.click();
    expect(onlinks).toHaveBeenCalledWith([{...link,range:[0,1]}]);
  } finally { await unmount(ui); }
});

it("keeps the sampler volume within its schema bounds when the Inspector steps it up", async () => {
  const { default: Fields } = await import("../panels/SoundModuleFields.svelte");
  const onchange = vi.fn();
  const ui = mount(Fields, { target: document.body, props: { module: { module: "sampler", values: { volume: 1 } }, onchange } });
  try {
    flushSync();
    const input = document.querySelector<HTMLElement>('[role="slider"][aria-label="volume"]')!;
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    expect(onchange).toHaveBeenCalledWith({ volume: 1 });
  } finally { await unmount(ui); }
});

it.each(["sampler", "bookInstrument"])("selects a Library audio asset on the existing %s instance", async type => {
  const { pluginSoundSpecs } = await import("@shared/types/sound");
  pluginSoundSpecs.set("bookInstrument", {
    description: "Book instrument", interface: {}, src: "audio",
  });
  const key = type === "sampler" ? "sample" : "clip";
  const { default: Fields } = await import("../panels/SoundModuleFields.svelte");
  const { library } = await import("../library.svelte");
  const old = library.assets;
  const asset = { id: "a", kind: "audio" as const, name: "Tide.wav", url: "/a/v1.wav", mime: "audio/wav",
    size: 123, width: null, height: null, durationMs: 500, version: 1, imported: false, usages: 0, credits: null, createdAt: "", updatedAt: "" };
  library.assets = [asset, { ...asset, id: "b", name: "Bell.wav", url: "/b/v1.wav" }];
  const onchange = vi.fn();
  const onsrc = vi.fn();
  const onpickfile = vi.fn();
  const ui = mount(Fields, { target: document.body, props: { module: { module: type, src: asset.url, values: { [key]: asset.url, volume: .5 } }, onchange, onpickfile, onsrc } });
  try {
    flushSync();
    const picker = document.querySelector<HTMLSelectElement>('select[aria-label="Sample"]')!;
    expect(Array.from(picker.options, o => o.textContent)).toEqual(["Tide.wav", "Bell.wav"]);
    const browse = document.querySelector<HTMLButtonElement>('[aria-label="Choose Sample from Library"]');
    expect(browse).toBeTruthy();
    browse!.click();
    const request = onpickfile.mock.calls[0][0];
    expect(request).toMatchObject({ subject: { for: "src", kind: "audio" }, current: asset.url });
    request.onpick({ ...asset, url: "/uploaded.wav" });
    if (type === "bookInstrument") expect(onsrc).toHaveBeenCalledWith("/uploaded.wav");
    else expect(onchange).toHaveBeenCalledWith({ [key]: "/uploaded.wav", volume: .5 });
    picker.value = "/b/v1.wav";
    picker.dispatchEvent(new Event("change", { bubbles: true }));
    if (type === "bookInstrument") expect(onsrc).toHaveBeenCalledWith("/b/v1.wav");
    else expect(onchange).toHaveBeenCalledWith({ [key]: "/b/v1.wav", volume: .5 });
  } finally { await unmount(ui); library.assets = old; pluginSoundSpecs.delete("bookInstrument"); }
});
