import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CompressedTexture, Group, ImageLoader, Mesh, MeshBasicMaterial, PlaneGeometry, RGBA_S3TC_DXT1_Format, Texture, UnsignedByteType } from "three";
import { ktx2For, type VariantMap } from "@shared/types/variants";

/** The configuration's variants (#302) as the test sets them */
let variants: VariantMap = {};
vi.mock("../../content/game-config", async importOriginal => ({
  ...await importOriginal<typeof import("../../content/game-config")>(),
  getKtx2File: (src: string, wanted: number, flipY: boolean) => ktx2For(variants, src, wanted, flipY),
}));
vi.mock("../media", async importOriginal => ({ ...await importOriginal<typeof import("../media")>(), playMedia: vi.fn(async () => {}) }));

const { holdFileLoads } = await import("../file-hold");
const { ktx2Enabled, ktx2InitFailed, registerKtx2Renderer, resetKtx2Switch, setKtx2Mode, setWebglTextureSize, webglFile } = await import("../ktx2-switch");
const { WebglTextureFile, loadWebglTexture, setWebglTextureLoaders } = await import("../webgl-texture-file");
const { AssetStore } = await import("../assets");
const { useTexture, refreshTextureFiles } = await import("../textures");

const level = (size: number, name = "a") => ({ level: size, src: `/k/${name}.${size}.ktx2` });
const plane = (name = "a") => ({ ktx2: { flipY: true, levels: [level(512, name), level(1024, name), level(2048, name)] } });
const PLANE = plane();

/** A transcoded texture as KTX2Loader returns it: compressed mipmaps of a 2:1 picture */
const compressed = (width = 64, height = 32) => {
  const mip = (w: number, h: number) => ({ data: new Uint8Array((w * h) / 2), width: w, height: h });
  const texture = new CompressedTexture([mip(width, height), mip(width / 2, height / 2)], width, height, RGBA_S3TC_DXT1_Format, UnsignedByteType);
  return texture;
};

/** Loaders the test drives: every request recorded, each answered (or failed) by the test */
const fakeLoaders = () => {
  const requests: string[] = [];
  const pending = new Map<string, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  const wait = (url: string) => new Promise<never>((resolve, reject) => {
    requests.push(url);
    pending.set(url, { resolve: resolve as (value: unknown) => void, reject });
  });
  setWebglTextureLoaders({ ktx2: url => wait(url), image: url => wait(url) });
  const settle = async (url: string, value: unknown) => {
    pending.get(url)!.resolve(value);
    for (let i = 0; i < 6; i++) await Promise.resolve();
  };
  const fail = async (url: string) => {
    pending.get(url)!.reject(new Error("broken"));
    for (let i = 0; i < 6; i++) await Promise.resolve();
  };
  return { requests, settle, fail };
};

const image = (width = 64, height = 32) => Object.assign(new Image(), { width, height });

beforeEach(() => {
  variants = {};
  resetKtx2Switch();
  setKtx2Mode("auto");
  registerKtx2Renderer({ transcoderPath: "/assets/basis/", renderer: {} });
  setWebglTextureSize(() => 1024);
});
afterEach(() => {
  setWebglTextureLoaders(null);
  vi.restoreAllMocks();
});

describe("ktx2For: the KTX2 file of a WebGL use (schema 7.1, #302)", () => {
  it("takes the largest level not above the wanted size, else the smallest", () => {
    const map: VariantMap = { "/a.webp": PLANE };
    expect(ktx2For(map, "/a.webp", 1024, true)).toBe("/k/a.1024.ktx2");
    expect(ktx2For(map, "/a.webp", 4096, true)).toBe("/k/a.2048.ktx2");
    expect(ktx2For(map, "/a.webp", 256, true)).toBe("/k/a.512.ktx2");
  });

  it("no variant, or one of the other orientation: the original (undefined)", () => {
    expect(ktx2For({ "/a.webp": PLANE }, "/b.webp", 1024, true)).toBeUndefined();
    expect(ktx2For({ "/a.webp": PLANE }, "/a.webp", 1024, false)).toBeUndefined();
    expect(ktx2For(undefined, "/a.webp", 1024, true)).toBeUndefined();
  });
});

describe("ktx2-switch: one choice for the preloader and the engine", () => {
  it("a variant only with a registered renderer – none registered means the original, not a failure", () => {
    variants = { "/a.webp": PLANE };
    resetKtx2Switch();
    expect(webglFile("/a.webp", 1024, true)).toEqual({ url: "/a.webp", ktx2: false });
    expect(ktx2Enabled()).toBe(true);
    registerKtx2Renderer({ transcoderPath: "/assets/basis/", renderer: {} });
    expect(webglFile("/a.webp", 1024, true)).toEqual({ url: "/k/a.1024.ktx2", ktx2: true });
    expect(webglFile("/a.webp", 1024, true, false)).toEqual({ url: "/a.webp", ktx2: false }); // the landing (gpuVariants)
  });

  it("the debug switch off, or a failed transcoder init, turn it off for the page", () => {
    variants = { "/a.webp": PLANE };
    setKtx2Mode("off");
    expect(webglFile("/a.webp", 1024, true).ktx2).toBe(false);
    setKtx2Mode("auto");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    ktx2InitFailed(new Error("no wasm"));
    ktx2InitFailed(new Error("again"));
    expect(ktx2Enabled()).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(webglFile("/a.webp", 1024, true).ktx2).toBe(false);
  });

  it("the latest renderer registration wins; a disposed renderer unregisters; the loader asks the new one and warns once on RGBA32", async () => {
    vi.resetModules();
    const asked: unknown[] = [];
    const disposed: unknown[] = [];
    vi.doMock("three/examples/jsm/loaders/KTX2Loader.js", () => ({
      KTX2Loader: class {
        renderer: unknown = null;
        setTranscoderPath() { return this; }
        setCrossOrigin() { return this; }
        detectSupport(renderer: unknown) { this.renderer = renderer; asked.push(renderer); return this; }
        init() { return Promise.resolve(); }
        loadAsync() { return Promise.resolve({ format: 1023 }); } // RGBAFormat: no compressed format offered
        dispose() { disposed.push(this.renderer); }
      },
    }));
    const switches = await import("../ktx2-switch");
    const { loadKtx2 } = await import("../ktx2");
    const first = { name: "first" };
    const second = { name: "second" };
    const unregisterFirst = switches.registerKtx2Renderer({ transcoderPath: "/assets/basis/", renderer: first });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await loadKtx2("/k/a.ktx2");
    const unregisterSecond = switches.registerKtx2Renderer({ transcoderPath: "/assets/basis/", renderer: second });
    unregisterFirst(); // an older renderer's teardown does not drop the newer one
    expect(switches.ktx2Support()?.renderer).toBe(second);
    await loadKtx2("/k/b.ktx2");
    expect(asked).toEqual([first, second]);
    expect(disposed).toEqual([first]);
    expect(warn).toHaveBeenCalledTimes(1);
    unregisterSecond();
    expect(switches.ktx2Support()).toBeNull();
    expect(switches.webglFile("/a.webp", 1024, true).ktx2).toBe(false);
    vi.doUnmock("three/examples/jsm/loaders/KTX2Loader.js");
  });

  it("the transcoder's failed init (ktx2.ts) turns KTX2 off; a renderer-less page never starts it", async () => {
    vi.resetModules();
    vi.doMock("three/examples/jsm/loaders/KTX2Loader.js", () => ({
      KTX2Loader: class {
        setTranscoderPath() { return this; }
        setCrossOrigin() { return this; }
        detectSupport() { return this; }
        init() { return Promise.reject(new Error("404 basis_transcoder.wasm")); }
        dispose() {}
      },
    }));
    const switches = await import("../ktx2-switch");
    const { loadKtx2 } = await import("../ktx2");
    await expect(loadKtx2("/k/a.1024.ktx2")).rejects.toThrow(/no renderer/);
    expect(switches.ktx2Enabled()).toBe(true);
    switches.registerKtx2Renderer({ transcoderPath: "/assets/basis/", renderer: {} });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(loadKtx2("/k/a.1024.ktx2")).rejects.toThrow(/404/);
    await Promise.resolve();
    expect(switches.ktx2Enabled()).toBe(false);
    vi.doUnmock("three/examples/jsm/loaders/KTX2Loader.js");
  });
});

describe("WebglTextureFile: the object a use holds stays (plan 3a)", () => {
  it("with a variant: a compressed placeholder at once, filled in place (size, format, no flip)", async () => {
    variants = { "/a.webp": PLANE };
    const { requests, settle } = fakeLoaders();
    const file = new WebglTextureFile("/a.webp", { flipY: true, wanted: 1024 });
    const held = file.texture;
    expect((held as CompressedTexture).isCompressedTexture).toBe(true);
    expect(held.version).toBe(0); // three uploads nothing at version 0
    expect(requests).toEqual(["/k/a.1024.ktx2"]);
    await settle("/k/a.1024.ktx2", compressed(64, 32));
    expect(await file.ready).toBe(true);
    expect(file.texture).toBe(held);
    expect(held.image).toEqual({ width: 64, height: 32 });
    expect(held.mipmaps).toHaveLength(2);
    expect(held.format).toBe(RGBA_S3TC_DXT1_Format);
    expect(held.flipY).toBe(false);
    expect(held.version).toBeGreaterThan(0);
  });

  it("a broken .ktx2 morphs the placeholder into the original, in place", async () => {
    variants = { "/a.webp": PLANE };
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { requests, settle, fail } = fakeLoaders();
    const file = new WebglTextureFile("/a.webp", { flipY: true, wanted: 1024 });
    const held = file.texture;
    await fail("/k/a.1024.ktx2");
    expect(requests).toEqual(["/k/a.1024.ktx2", "/a.webp"]);
    const picture = image();
    await settle("/a.webp", picture);
    expect(await file.ready).toBe(true);
    expect(file.texture).toBe(held);
    expect((held as CompressedTexture).isCompressedTexture).toBe(false);
    expect(held.image).toBe(picture);
    expect(held.flipY).toBe(true);
    expect(held.generateMipmaps).toBe(true);
    expect(held.mipmaps).toEqual([]);
  });

  it("a level swap loads the next level fresh, disposes the GPU copy and refills the same object", async () => {
    variants = { "/a.webp": PLANE };
    const { requests, settle } = fakeLoaders();
    const file = new WebglTextureFile("/a.webp", { flipY: true, wanted: 1024 });
    await settle("/k/a.1024.ktx2", compressed(64, 32));
    const dispose = vi.spyOn(file.texture, "dispose");
    const swapped = file.swap("/a.webp", 512);
    await settle("/k/a.512.ktx2", compressed(32, 16));
    await swapped;
    expect(requests.at(-1)).toBe("/k/a.512.ktx2");
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(file.texture.image).toEqual({ width: 32, height: 16 });
    const back = file.swap("/a.webp", 1024);
    await settle("/k/a.1024.ktx2", compressed(64, 32));
    await back;
    expect(file.texture.image).toEqual({ width: 64, height: 32 });
  });

  it("the placeholder has one transparent 1 × 1 level (a needsUpdate before the fill uploads that, never an empty list)", () => {
    variants = { "/a.webp": PLANE };
    fakeLoaders();
    const file = new WebglTextureFile("/a.webp", { flipY: true, wanted: 1024 });
    expect(file.texture.mipmaps).toEqual([{ data: new Uint8Array(4), width: 1, height: 1 }]);
  });

  it("a failed swap keeps what the texture shows, and the same level can be asked again", async () => {
    variants = { "/a.webp": PLANE };
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { requests, settle, fail } = fakeLoaders();
    const file = new WebglTextureFile("/a.webp", { flipY: true, wanted: 1024 });
    await settle("/k/a.1024.ktx2", compressed(64, 32));
    const failing = file.swap("/a.webp", 512);
    await fail("/k/a.512.ktx2");
    await failing;
    expect(file.texture.image).toEqual({ width: 64, height: 32 });
    expect(file.url).toBe("/k/a.1024.ktx2");
    const again = file.swap("/a.webp", 512);
    await settle("/k/a.512.ktx2", compressed(32, 16));
    await again;
    expect(requests.filter(url => url === "/k/a.512.ktx2")).toHaveLength(2);
    expect(file.texture.image).toEqual({ width: 32, height: 16 });
  });

  it("a plain texture's level swap frees its GPU copy when the size changes (immutable storage), not when it stays", async () => {
    const { settle } = fakeLoaders();
    const file = new WebglTextureFile("/b-1024.webp", { flipY: true, wanted: 1024 });
    await settle("/b-1024.webp", image(64, 32));
    const dispose = vi.spyOn(file.texture, "dispose");
    const smaller = file.swap("/b-512.webp", 512);
    await settle("/b-512.webp", image(32, 16));
    await smaller;
    expect(dispose).toHaveBeenCalledTimes(1);
    const same = file.swap("/b-512b.webp", 512);
    await settle("/b-512b.webp", image(32, 16));
    await same;
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it("without a variant: a plain texture of the original, as before", async () => {
    const { requests, settle } = fakeLoaders();
    const file = new WebglTextureFile("/b.webp", { flipY: true, wanted: 1024 });
    expect((file.texture as CompressedTexture).isCompressedTexture).toBeFalsy();
    const picture = image();
    await settle("/b.webp", picture);
    expect(requests).toEqual(["/b.webp"]);
    expect(file.texture.image).toBe(picture);
  });

  it("held: nothing fetched (no .ktx2, so no transcoder); the release fetches each once; disposed while held never", async () => {
    variants = { "/a.webp": PLANE, "/c.webp": PLANE };
    const { requests } = fakeLoaders();
    const release = holdFileLoads();
    const kept = new WebglTextureFile("/a.webp", { flipY: true, wanted: 1024 });
    const gone = new WebglTextureFile("/c.webp", { flipY: true, wanted: 1024 });
    const original = new WebglTextureFile("/plain.webp", { flipY: true, wanted: 1024 }); // no variant: today's load, not held
    expect(requests).toEqual(["/plain.webp"]);
    gone.dispose();
    release();
    expect(requests).toEqual(["/plain.webp", "/k/a.1024.ktx2"]);
    kept.dispose();
    original.dispose();
  });

  it("loadWebglTexture: a texture-set map arrives filled, or rejects when even the original fails", async () => {
    variants = { "/m.webp": { ktx2: { flipY: false, levels: [level(1024, "m")] } } };
    const { settle, fail } = fakeLoaders();
    const loading = loadWebglTexture("/m.webp", { flipY: false, wanted: 1024 });
    await settle("/k/m.1024.ktx2", compressed());
    const map = await loading;
    expect(map.mipmaps).toHaveLength(2);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const broken = loadWebglTexture("/x.webp", { flipY: false, wanted: 1024 });
    await fail("/x.webp");
    await expect(broken).rejects.toThrow();
  });
});

describe("the uses take the variant (#302 step 2b)", () => {
  it("an image asset with a variant does not block the first scene while held; it fills on release", async () => {
    variants = { "/img.webp": plane("img") };
    const { requests, settle } = fakeLoaders();
    const store = new AssetStore(() => 1024);
    const release = holdFileLoads();
    await store.load([{ id: "pic", assetType: "image", src: "/img.webp" }]);
    const asset = store.get("pic");
    expect(asset?.assetType).toBe("image");
    expect(requests).toEqual([]);
    release();
    expect(requests).toEqual(["/k/img.1024.ktx2"]);
    await settle("/k/img.1024.ktx2", compressed());
    expect(asset?.assetType === "image" && asset.texture.image).toEqual({ width: 64, height: 32 });
    store.release();
  });

  it("an image asset with a variant, not held: the load waits for the fill (a found plane never draws unfilled)", async () => {
    variants = { "/img.webp": plane("img") };
    const { settle } = fakeLoaders();
    const store = new AssetStore(() => 1024);
    let done = false;
    const loading = store.load([{ id: "pic", assetType: "image", src: "/img.webp" }]).then(() => (done = true));
    await Promise.resolve();
    expect(done).toBe(false);
    await settle("/k/img.1024.ktx2", compressed());
    await loading;
    expect(done).toBe(true);
    store.release();
  });

  it("an image asset's level file takes its own variant (#331 levels × KTX2)", async () => {
    variants = { "/img-512.webp": { ktx2: { flipY: true, levels: [level(512, "img")] } } };
    const { requests } = fakeLoaders();
    const store = new AssetStore(() => 1024, () => "/img-512.webp");
    void store.load([{ id: "pic", assetType: "image", src: "/img.webp", levels: [{ level: 512, src: "/img-512.webp" }, { level: 1024, src: "/img.webp" }] }]);
    await Promise.resolve();
    expect(requests).toEqual(["/k/img.512.ktx2"]);
    store.release();
  });

  it("the landing's store (gpuVariants: false) loads originals only and never the transcoder", async () => {
    variants = { "/img.webp": plane("img") };
    const { requests } = fakeLoaders();
    const store = new AssetStore(() => 1024, undefined, { gpuVariants: false });
    void store.load([{ id: "pic", assetType: "image", src: "/img.webp" }]);
    await Promise.resolve();
    expect(requests).toEqual(["/img.webp"]);
    store.release();
  });

  it("a texture parameter takes the variant at the Model detail level, swaps in place, and keeps its object", async () => {
    variants = { "/assets/content/p/flip.webp": PLANE };
    const { requests, settle } = fakeLoaders();
    const use = useTexture("/assets/content/p/flip.webp", "test");
    const texture = use.texture!;
    expect(requests).toEqual(["/k/a.1024.ktx2"]);
    await settle("/k/a.1024.ktx2", compressed());
    setWebglTextureSize(() => 512);
    refreshTextureFiles();
    await settle("/k/a.512.ktx2", compressed(32, 16));
    expect(use.texture).toBe(texture);
    expect(texture.image).toEqual({ width: 32, height: 16 });
    // A second use of the same file with the same choice shares it
    const second = useTexture("/assets/content/p/flip.webp", "test");
    expect(second.texture).toBe(texture);
    second.dispose();
    use.dispose();
  });

  it("a texture parameter without a renderer registered (the landing) loads the original – the map is keyed by the choice", () => {
    variants = { "/assets/content/p/flip.webp": PLANE };
    resetKtx2Switch();
    const load = vi.spyOn(ImageLoader.prototype, "load").mockImplementation(() => new Image());
    setWebglTextureLoaders(null);
    const landing = useTexture("/assets/content/p/flip.webp", "landing");
    expect(load).toHaveBeenCalledTimes(1);
    expect(String(load.mock.calls[0][0])).toMatch(/flip\.webp$/);
    landing.dispose();
  });

  it("texture sets: the material keeps its map until the KTX2 map is filled", async () => {
    variants = { "/set-1024.webp": { ktx2: { flipY: false, levels: [level(1024, "set")] } } };
    const { settle } = fakeLoaders();
    const old = new Texture();
    old.image = { width: 512, height: 512 };
    old.flipY = false;
    const material = new MeshBasicMaterial({ map: old });
    const root = new Group().add(new Mesh(new PlaneGeometry(), material));
    const { applyTextureSets } = await import("../model-textures");
    const applying = applyTextureSets(root, [{ sizes: [{ size: 512, src: "/set-512.webp" }, { size: 1024, src: "/set-1024.webp" }] }], 1024,
      (src, size) => loadWebglTexture(src, { flipY: false, wanted: size ?? 1024 }));
    await Promise.resolve();
    expect(material.map).toBe(old);
    await settle("/k/set.1024.ktx2", compressed(1024, 1024));
    await applying;
    expect(material.map).not.toBe(old);
    expect((material.map as CompressedTexture).isCompressedTexture).toBe(true);
    expect(material.map!.flipY).toBe(false);
  });
});
