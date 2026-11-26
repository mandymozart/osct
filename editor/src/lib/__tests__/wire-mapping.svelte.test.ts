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
