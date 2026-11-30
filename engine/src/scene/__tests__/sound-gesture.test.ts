import { expect, it, vi } from "vitest";
import { createSoundGesture } from "../sound-gesture";

it.each([
  ["slide", [0.5]], ["pull", [-0.25]], ["turn", [0.25]], ["tilt", [0.5,-0.25]]
] as const)("maps pointer movement for %s and springs back to both original axes", (gesture, expected) => {
  const send = vi.fn();
  const axes = expected.map(() => ({value:0,min:-1,max:1}));
  const drag = createSoundGesture(gesture, axes, true, send);
  drag.move(35, 17.5);
  expect(send).toHaveBeenLastCalledWith(expected);
  drag.move(10000, -10000);
  expect(send).toHaveBeenLastCalledWith(expected.map(() => 1));
  drag.end();
  expect(send).toHaveBeenLastCalledWith(expected.map(() => 0));
});

it("leaves a non-spring control at its clamped value on release", () => {
  const send = vi.fn();
  const drag = createSoundGesture("slide", [{value:3,min:1,max:4}], false, send);
  drag.move(140,0); drag.end();
  expect(send.mock.calls).toEqual([[[4]]]);
});
