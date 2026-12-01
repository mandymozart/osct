import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { ktx2For, type VariantMap } from "@shared/types/variants";

/**
 * #302 step 3: the preloader and the whole-book download take the file the AR scene loads – a picture or map WebGL draws
 * as its KTX2 variant (same `ktx2For` choice), entry pictures and target images as the originals the HTML and the tracker
 * read; the download adds the card's `.ktx2` files and the transcoder once.
 */
const PICTURE = "/assets/content/entries/studio-picture/picture.jpg";
let variants: VariantMap = {};
let enabled = true;
vi.mock("@engine/content/game-config", async importOriginal => {
  const real = await importOriginal<typeof import("@engine/content/game-config")>();
  return {
    ...real,
    getKtx2File: (src: string, wanted: number, flipY: boolean) => ktx2For(variants, src, wanted, flipY),
    getVariantCount: () => Object.keys(variants).length,
  };
});
vi.mock("@engine/scene/ktx2-switch", async importOriginal => ({
  ...await importOriginal<typeof import("@engine/scene/ktx2-switch")>(),
  ktx2Enabled: () => enabled,
}));
vi.mock("@/utils/book-cover", () => ({ bookCoverUrl: async () => "/assets/content/layout/sheets/cover-front.jpg" }));

const { PreloaderService } = await import("@/services/PreloaderService");
const { getScenes, getAssets, getTargets, getEntry } = await import("@/utils/game-config");

const sceneOf = (src: string) => getScenes().find(s => getAssets(s.id).some(a => a.src === src))!;

describe("PreloaderService with KTX2 variants (#302)", () => {
  let fetchMock: Mock<(url: string, init?: RequestInit) => Promise<Response>>;
  const fetched = () => fetchMock.mock.calls.map(([url]) => url);

  beforeEach(() => {
    enabled = true;
    fetchMock = vi.fn(async () => new Response(new ArrayBuffer(8), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    variants = {};
  });

  it("a scene's image asset comes as the .ktx2 the scene loads, its targets as the originals", async () => {
    variants = { [PICTURE]: { ktx2: { flipY: true, levels: [{ level: 1024, src: "/assets/content/entries/studio-picture/picture.1024.ktx2" }] } } };
    const scene = sceneOf(PICTURE);
    await new PreloaderService().preloadScene(scene.id);
    expect(fetched()).toContain("/assets/content/entries/studio-picture/picture.1024.ktx2");
    expect(fetched()).not.toContain(PICTURE);
    getTargets(scene.id).forEach(t => expect(fetched()).toContain(t.imageSrc));
  });

  it("KTX2 off: today's list", async () => {
    variants = { [PICTURE]: { ktx2: { flipY: true, levels: [{ level: 1024, src: "/assets/content/entries/studio-picture/picture.1024.ktx2" }] } } };
    enabled = false;
    await new PreloaderService().preloadScene(sceneOf(PICTURE).id);
    expect(fetched()).toContain(PICTURE);
    expect(fetched().filter(u => u.endsWith(".ktx2"))).toEqual([]);
  });

  it("the whole-book download takes the card's .ktx2 files and the transcoder once; the tracker's targets stay originals", async () => {
    const card = getScenes().flatMap(s => getTargets(s.id)).find(t => !t.entity && getEntry(t.entryId)?.category === "glossary")!;
    variants = {
      [card.imageSrc]: { ktx2: { flipY: true, levels: [{ level: 1024, src: "/assets/content/k/front.1024.ktx2" }] } },
      "/assets/content/layout/sheets/cover-front.jpg": { ktx2: { flipY: true, levels: [{ level: 1024, src: "/assets/content/k/back.1024.ktx2" }] } },
    };
    await new PreloaderService().downloadExperience();
    const urls = fetched();
    expect(urls).toContain("/assets/content/k/front.1024.ktx2");
    expect(urls).toContain("/assets/content/k/back.1024.ktx2");
    expect(urls).toContain(card.imageSrc); // the tracker's original
    expect(urls.filter(u => u.includes("/assets/basis/basis_transcoder"))).toHaveLength(2);
  });

  it("no variants: no card files and no transcoder in the download", async () => {
    await new PreloaderService().downloadExperience();
    expect(fetched().filter(u => u.endsWith(".ktx2") || u.includes("assets/basis/"))).toEqual([]);
  });
});
