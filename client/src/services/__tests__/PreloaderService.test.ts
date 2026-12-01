import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi, type Mock } from "vitest";
import { PreloaderService, WINDOW_BYTE_CAP } from "@/services/PreloaderService";
import { getPreparedWindow } from "@engine/utils/prepared-scenes";
import { getAssets, getScene, getScenes, getTargets } from "@/utils/game-config";
import { compressedUrl } from "@/utils/compressed"; // .glb
import { targetWithVideo } from "@/test/content-fixtures";

describe("PreloaderService", () => {
  const scenes = getScenes();
  let preloader: PreloaderService;
  let fetchMock: Mock<(url: string, init?: RequestInit) => Promise<Response>>;

  beforeEach(() => {
    preloader = new PreloaderService();
    fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(new ArrayBuffer(8), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const fetchedUrls = () => fetchMock.mock.calls.map(([url]) => url);
  /** A scene's target images – what the tracker needs to start (the preloader fetches them first) */
  const targetsOf = (sceneId: string) => getTargets(sceneId).map(t => t.imageSrc);

  it("fetches a file once, even when asked twice", async () => {
    const src = targetsOf(scenes[0].id)[0];
    await Promise.all([preloader.preload({ src, type: "image" }), preloader.preload({ src, type: "image" })]);
    await preloader.preload({ src, type: "image" });

    expect(fetchedUrls()).toEqual([src]);
    expect(preloader.isPreloaded(src)).toBe(true);
  });

  const contentOf = (sceneId: string) =>
    // models: their gzip copy – the same URL the AR scene loads (utils/compressed.ts)
    [...getAssets(sceneId).map(a => compressedUrl(a.src)), ...getScene(sceneId)!.entries.map(e => e.image)]
      .filter((src): src is string => !!src && !/^https?:\/\//.test(src));

  it("preloads the neighbouring scenes (target images first, then their content), never the active one", async () => {
    await preloader.preloadNeighbours(scenes[1].id);
    const urls = fetchedUrls();
    const targets = [...targetsOf(scenes[0].id), ...targetsOf(scenes[2].id)];

    expect(urls.slice(0, targets.length)).toEqual(targets);
    expect(new Set(urls)).toEqual(new Set([...targets, ...contentOf(scenes[0].id), ...contentOf(scenes[2].id)]));
    expect(urls).not.toContain(targetsOf(scenes[1].id)[0]);
    expect(urls.filter(url => /^https?:\/\//.test(url))).toEqual([]);
  });

  it("preloads a scene's videos after its other content", async () => {
    const { target, restore } = targetWithVideo();
    onTestFinished(restore);
    const scene = scenes.find(s => s.id === target.sceneId)!;
    const neighbour = scenes[scenes.indexOf(scene) - 1] ?? scenes[scenes.indexOf(scene) + 1];
    await preloader.preloadNeighbours(neighbour.id);

    const videos = new Set(getAssets(scene.id).filter(a => a.assetType === "video").map(a => a.src));
    const own = fetchedUrls().filter(url => contentOf(scene.id).includes(url));
    const firstVideo = own.findIndex(url => videos.has(url));
    expect(firstVideo).toBeGreaterThan(-1);
    expect(own.slice(firstVideo).every(url => videos.has(url))).toBe(true);
  });

  /** What the window takes of a scene: its assets without videos (#300, 2026-12-01: no videos, no entry pictures) */
  const windowContentOf = (sceneId: string) =>
    getAssets(sceneId).filter(a => a.assetType !== "video").map(a => compressedUrl(a.src)).filter(src => !/^https?:\/\//.test(src));

  it("preloads a window: the content scene by scene in the given order, not the target images (the tracker loads those)", async () => {
    const withContent = scenes.filter(s => windowContentOf(s.id).length && targetsOf(s.id).length).slice(0, 2);
    const window = [withContent[1].id, withContent[0].id];
    await preloader.preloadScenes(window);
    const urls = fetchedUrls();
    const targets = window.flatMap(targetsOf).filter(src => !window.some(id => windowContentOf(id).includes(src)));
    expect(urls.filter(url => targets.includes(url))).toEqual([]);
    const firstOf = (id: string) => urls.findIndex(url => windowContentOf(id).includes(url));
    expect(firstOf(window[0])).toBe(0);
    expect(firstOf(window[0])).toBeLessThan(firstOf(window[1]));
    expect(await new PreloaderService().preloadScenes(["unknown"])).toEqual([]);
  });

  describe("the window's policy (#300 step 5)", () => {
    const withTargets = scenes.filter(s => targetsOf(s.id).length);
    const from = withTargets[0].id;
    /** Give a scene's first target an entity of these assets for the test */
    const withAssets = (sceneId: string, assets: { assetType: "video" | "glb" | "image"; src: string }[]) => {
      const target = getTargets(sceneId)[0];
      const before = target.entity;
      target.entity = { type: "group", assets: assets.map((a, i) => ({ id: `t${i}`, ...a })) } as typeof target.entity;
      onTestFinished(() => { target.entity = before; });
    };

    it("takes no videos and no entry pictures (decided 2026-12-01); the whole-book download keeps both", async () => {
      const window = getPreparedWindow(from, 2).map(scene => scene.id);
      const [near, far] = window;
      withAssets(near, [{ assetType: "video", src: "/assets/content/entries/near/clip.mp4" }, { assetType: "glb", src: "/assets/content/entries/near/model.glb" }]);
      withAssets(far, [{ assetType: "image", src: "/assets/content/entries/far/still.webp" }]);
      const entry = getScene(near)!.entries[0];
      const picture = entry.image;
      entry.image = "/assets/content/entries/near/image.jpg";
      onTestFinished(() => { entry.image = picture; });
      await preloader.preloadScenes(window);
      const urls = fetchedUrls();
      expect(urls).toContain(compressedUrl("/assets/content/entries/near/model.glb"));
      expect(urls).toContain("/assets/content/entries/far/still.webp");
      expect(urls).not.toContain("/assets/content/entries/near/clip.mp4");
      expect(urls).not.toContain("/assets/content/entries/near/image.jpg");
      expect(urls.filter(url => window.some(id => getScene(id)!.entries.some(e => e.image === url)))).toEqual([]);
      await preloader.downloadExperience();
      expect(fetchedUrls()).toContain("/assets/content/entries/near/clip.mp4");
      expect(fetchedUrls()).toContain("/assets/content/entries/near/image.jpg");
    });

    it("a newer window does not wait for an older run's file still on its way (#300)", async () => {
      const [first, second] = withTargets.slice(1, 3).map(scene => scene.id);
      withAssets(first, [{ assetType: "glb", src: "/assets/content/entries/slow/a.glb" }, { assetType: "image", src: "/assets/content/entries/later/c.webp" }]);
      withAssets(second, [{ assetType: "image", src: "/assets/content/entries/fast/b.webp" }]);
      let releaseSlow: () => void = () => {};
      const slow = new Promise<void>(resolve => { releaseSlow = resolve; });
      fetchMock.mockImplementation(async url => {
        if (url.includes("/slow/")) await slow;
        return new Response(new ArrayBuffer(8), { status: 200 });
      });
      // The older run: its scene's files hang on the line
      const older = preloader.preloadScenes([first]);
      await vi.waitFor(() => expect(fetchedUrls()).toContain(compressedUrl("/assets/content/entries/slow/a.glb")));
      // The newer run's window starts with the same scene: its files are on their way, so it goes on to the next scene
      const newer = preloader.preloadScenes([first, second]);
      let done = false;
      void newer.then(() => { done = true; });
      await vi.waitFor(() => expect(done).toBe(true));
      expect(fetchedUrls()).toContain("/assets/content/entries/fast/b.webp");
      expect(fetchedUrls().filter(url => url.includes("/slow/"))).toHaveLength(1); // not fetched twice
      releaseSlow();
      await older;
    });

    it("Library files of the app's or the CDN's origin are preloaded; other hosts' files are not", async () => {
      const library = `${location.origin}/assets/osct/ba7c9f19/v1.webp`;
      withAssets(withTargets[1].id, [{ assetType: "image", src: library }, { assetType: "image", src: "https://elsewhere.example/assets/x.webp" }]);
      await preloader.preloadScenes([withTargets[1].id]);
      expect(fetchedUrls()).toContain(library);
      expect(fetchedUrls()).not.toContain("https://elsewhere.example/assets/x.webp");
    });

    it("stops at the byte cap (bytes as they arrive without files.json); cached files cost nothing", async () => {
      const big = Math.ceil(WINDOW_BYTE_CAP * 0.7);
      fetchMock.mockImplementation(async url => new Response(new Uint8Array(url.includes("/cap/") ? big : 8), { status: 200 }));
      const capped = () => fetchedUrls().filter(url => url.includes("/cap/"));
      const window = withTargets.slice(1, 4).map(scene => scene.id);
      window.forEach((id, i) => withAssets(id, [{ assetType: "image", src: `/assets/content/entries/cap/${i}.webp` }]));
      await preloader.preloadScenes(window);
      expect(capped()).toEqual(["/assets/content/entries/cap/0.webp", "/assets/content/entries/cap/1.webp"]);
      // A new window: what is cached is free, so the next scene still gets its turn
      await preloader.preloadScenes(window.slice(1));
      expect(capped()).toEqual(["/assets/content/entries/cap/0.webp", "/assets/content/entries/cap/1.webp", "/assets/content/entries/cap/2.webp"]);
    });

    it("binds the cap inside a scene: files of unknown size load one after another until it is reached", async () => {
      const part = Math.ceil(WINDOW_BYTE_CAP * 0.4);
      let inFlight = 0;
      let most = 0;
      fetchMock.mockImplementation(async url => {
        if (!url.includes("/many/")) return new Response(new Uint8Array(8), { status: 200 });
        most = Math.max(most, ++inFlight);
        await new Promise(resolve => setTimeout(resolve, 1));
        inFlight--;
        return new Response(new Uint8Array(part), { status: 200 });
      });
      const sceneId = withTargets[1].id;
      withAssets(sceneId, Array.from({ length: 5 }, (_, i) => ({ assetType: "glb" as const, src: `${location.origin}/assets/osct/many/${i}.glb` })));
      await preloader.preloadScenes([sceneId]);
      const many = fetchedUrls().filter(url => url.includes("/many/"));
      expect(many).toEqual([0, 1, 2].map(i => `${location.origin}/assets/osct/many/${i}.glb`)); // 0.4 + 0.4 + 0.4 ≥ the cap
      expect(most).toBe(1);
    });

    it("the whole-book download takes Library files too", async () => {
      const library = `${location.origin}/assets/osct/whole/v1.glb`;
      withAssets(withTargets[1].id, [{ assetType: "glb", src: library }]);
      await preloader.downloadExperience();
      expect(fetchedUrls()).toContain(library);
    });
  });

  it("handles the first scene and unknown scenes", async () => {
    await preloader.preloadNeighbours(scenes[0].id);
    expect(fetchedUrls()[0]).toBe(targetsOf(scenes[1].id)[0]);
    expect(fetchedUrls()).not.toContain(targetsOf(scenes[2].id)[0]);
    expect(await preloader.preloadNeighbours("unknown")).toEqual([]);
  });

  it("reports a failed request and allows a retry", async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 404, statusText: "Not Found" }));
    const src = targetsOf(scenes[0].id)[0];

    const first = await preloader.preload({ src, type: "image" });
    expect(first.success).toBe(false);
    expect(preloader.isPreloaded(src)).toBe(false);

    expect((await preloader.preload({ src, type: "image" })).success).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  describe("whole-book download", () => {
    it("reports the book's size before, then downloads every content file once with progress", async () => {
      const before = await preloader.getExperienceDownload();
      expect(before.state).toBe("idle");
      expect(before.total).toBeGreaterThan(0); // sizes from the build
      expect(before.loaded).toBe(0);

      const states: string[] = [];
      let lastLoaded = 0;
      preloader.onExperienceDownload(d => {
        states.push(d.state);
        expect(d.loaded).toBeGreaterThanOrEqual(lastLoaded); // never goes back
        lastLoaded = d.loaded;
      });
      const [first, second] = await Promise.all([preloader.downloadExperience(), preloader.downloadExperience()]); // one run
      expect(first).toEqual(second);
      expect(first).toMatchObject({ state: "done", loaded: before.total, total: before.total, failed: 0 });
      expect(states[0]).toBe("running");
      expect(states.at(-1)).toBe("done");

      const urls = fetchedUrls();
      expect(new Set(urls).size).toBe(urls.length);
      for (const scene of scenes) for (const src of targetsOf(scene.id)) expect(urls).toContain(src);
      expect((await preloader.getExperienceDownload()).state).toBe("done");
    });

    it("skips what is on the device already and reports failed files", async () => {
      await preloader.preloadScene(scenes[0].id);
      const already = fetchedUrls().length;
      fetchMock.mockResolvedValueOnce(new Response(null, { status: 500 }));

      const result = await preloader.downloadExperience();
      expect(result).toMatchObject({ state: "failed", failed: 1 });
      expect(result.loaded).toBeLessThan(result.total);
      expect(fetchedUrls().slice(already)).not.toContain(targetsOf(scenes[0].id)[0]);

      expect((await preloader.downloadExperience()).state).toBe("done"); // try again: the rest
    });
  });
});
