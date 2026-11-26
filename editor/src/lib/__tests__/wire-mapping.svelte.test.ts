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
    const input = document.querySelector<HTMLInputElement>('input[aria-label="volume"]')!;
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    expect(onchange).toHaveBeenCalledWith({ volume: 1 });
  } finally { await unmount(ui); }
});
