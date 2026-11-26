import { expect, it, vi } from "vitest";
import { SceneSound } from "../scene-sound";

it("releases all four stage pointer listeners using their original callbacks", () => {
  const target = new EventTarget();
  const add = vi.spyOn(target, "addEventListener");
  const remove = vi.spyOn(target, "removeEventListener");
  const sound = new SceneSound({
    content: null, view: null, found: new Set(), clockHeld: false, running: false,
    container: {} as HTMLElement, asset: () => undefined, soundEnabled: () => true,
    entityOf: () => undefined, passesOf: () => [],
  });
  sound.listen(target);
  expect(add.mock.calls.map(([name]) => name)).toEqual(["pointerdown", "pointermove", "pointerup", "pointercancel"]);
  sound.unlisten(target);
  expect(remove.mock.calls).toEqual(add.mock.calls);
});
