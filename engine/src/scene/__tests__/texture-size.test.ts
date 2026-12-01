import { afterEach, describe, expect, it, vi } from "vitest";
import { deviceHints, isPhone, wantedTextureSize } from "../texture-size";

/** #300 step 7: on *auto* a phone loads 1024 maps; a phone is a touch screen with a short side under 600 px */
describe("the phone hint by device class", () => {
  const device = (coarse: boolean, width: number, height: number, mobile?: boolean) => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(pointer: coarse)" && coarse }) as MediaQueryList);
    vi.spyOn(window.screen, "width", "get").mockReturnValue(width);
    vi.spyOn(window.screen, "height", "get").mockReturnValue(height);
    if (mobile !== undefined) vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { userAgentData: { mobile } }));
  };

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("a phone (S22, iPhone): touch and a short side under 600 px → 1024 on auto", () => {
    device(true, 360, 780);
    expect(isPhone()).toBe(true);
    expect(wantedTextureSize("auto", { ...deviceHints(), memory: 8 })).toBe(1024);
    device(true, 844, 390); // landscape
    expect(isPhone()).toBe(true);
  });

  it("a tablet or a desktop stays at 2048 on auto", () => {
    device(true, 820, 1180); // tablet
    expect(isPhone()).toBe(false);
    expect(wantedTextureSize("auto", { ...deviceHints(), memory: 8 })).toBe(2048);
    device(false, 390, 844); // a narrow desktop window: no touch
    expect(isPhone()).toBe(false);
  });

  it("the browser saying it is a mobile counts", () => {
    device(false, 1024, 1366, true);
    expect(isPhone()).toBe(true);
  });
});
