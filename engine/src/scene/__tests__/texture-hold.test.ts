import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";
import { ImageLoader } from "three";

vi.mock("../media", async importOriginal => ({ ...await importOriginal<typeof import("../media")>(), playMedia: vi.fn(async () => {}) }));

const { holdFileLoads, textureMedia, useTexture } = await import("../textures");

/** #300 step 4: while held, a file texture is made but its file is not fetched; the release starts it */
describe("held file loads (textures.ts)", () => {
  let load: MockInstance<(...args: unknown[]) => unknown>;

  beforeEach(() => {
    load = vi.spyOn(ImageLoader.prototype, "load").mockImplementation(() => new Image()) as unknown as MockInstance<(...args: unknown[]) => unknown>;
  });

  afterEach(() => vi.restoreAllMocks());

  const requested = () => load.mock.calls.map((call: unknown[]) => String(call[0]).replace(/^.*\/assets\//, "/assets/"));

  it("no request while held, one on release; without a hold the request starts at once", () => {
    const release = holdFileLoads();
    const use = useTexture("/assets/content/entries/a/held.jpg", "test");
    expect(use.texture).not.toBeNull();
    expect(load).not.toHaveBeenCalled();
    release();
    expect(requested()).toEqual(["/assets/content/entries/a/held.jpg"]);
    release(); // once
    expect(load).toHaveBeenCalledTimes(1);
    const free = useTexture("/assets/content/entries/a/free.jpg", "test");
    expect(load).toHaveBeenCalledTimes(2);
    use.dispose();
    free.dispose();
  });

  it("a texture disposed while held is never fetched; one still in use is", () => {
    const release = holdFileLoads();
    const gone = useTexture("/assets/content/entries/a/gone.jpg", "test");
    const kept = useTexture("/assets/content/entries/a/kept.jpg", "test");
    gone.dispose();
    release();
    expect(requested()).toEqual(["/assets/content/entries/a/kept.jpg"]);
    kept.dispose();
  });

  it("the files wait until every hold is released", () => {
    const first = holdFileLoads();
    const second = holdFileLoads();
    const use = useTexture("/assets/content/entries/a/two.jpg", "test");
    first();
    expect(load).not.toHaveBeenCalled();
    second();
    expect(load).toHaveBeenCalledTimes(1);
    use.dispose();
  });

  it("a video texture's element gets its src only on release, never when disposed while held", () => {
    const release = holdFileLoads();
    const video = useTexture("/assets/content/entries/a/loop.mp4", "test");
    const element = textureMedia().at(-1)!;
    expect(element.getAttribute("src")).toBeNull();
    const dropped = useTexture("/assets/content/entries/a/dropped.mp4", "test");
    const droppedElement = textureMedia().at(-1)!;
    dropped.dispose();
    release();
    expect(element.getAttribute("src")).toMatch(/\/assets\/content\/entries\/a\/loop\.mp4$/);
    expect(droppedElement.getAttribute("src")).toBeNull();
    video.dispose();
  });
});
