import { expect, it, vi } from "vitest";
import { SceneSound } from "../scene-sound";

it("unlocks sound on a click consumed by editor UI and releases all its listeners", () => {
  const target = document.createElement("div");
  const button = target.appendChild(document.createElement("button"));
  button.addEventListener("click", event => event.stopPropagation());
  const add = vi.spyOn(target, "addEventListener");
  const remove = vi.spyOn(target, "removeEventListener");
  const sound = new SceneSound({
    content: null, view: null, found: new Set(), clockHeld: false, running: false,
    container: {} as HTMLElement, asset: () => undefined, soundEnabled: () => true,
    entityOf: () => undefined, passesOf: () => [],
  });
  const unlock = vi.spyOn(sound, "unlockSound").mockResolvedValue();
  sound.listen(target);
  button.click();
  expect(unlock).toHaveBeenCalledOnce();
  expect(add.mock.calls.map(([name]) => name)).toEqual(["click", "pointerdown", "pointermove", "pointerup", "pointercancel"]);
  sound.unlisten(target);
  expect(remove.mock.calls).toEqual(add.mock.calls);
  button.click();
  expect(unlock).toHaveBeenCalledOnce();
});
