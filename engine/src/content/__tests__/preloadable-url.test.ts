import { describe, expect, it } from "vitest";
import { isAssetFileOf, isContentUrl, isPreloadableUrl } from "../game-config";

/**
 * #300 step 5, the root cause of "the window preloads nothing" (the stored baseline on staging): the configuration names
 * its files by absolute URL – targets in an earlier publish's version folder, models in the Library – while the content
 * was loaded from another version folder. `isContentUrl` accepts only `/assets/content/…` of the loaded version, so the
 * preloader dropped every file and sent no request.
 */
const APP = "https://osct.porschuetz.de/osct/scene";
const BASE = "https://buildingfictions.b-cdn.net/osct/staging/osct/e9454f955815";
const TARGET = "https://buildingfictions.b-cdn.net/staging/b2a34c9b8be6/assets/content/entries/p001-1/target.jpg";
const LIBRARY = "https://buildingfictions.b-cdn.net/assets/osct/ba7c9f19-581b-4053-a64f-3cb05b64f20d/v1.glb";

describe("files the reader may preload", () => {
  it("staging's file URLs are no content URLs of the loaded version (what made the preloader drop them)", () => {
    expect(isContentUrl(TARGET)).toBe(false);
    expect(isContentUrl(LIBRARY)).toBe(false);
  });

  it("files under /assets/ of the app's or the content CDN's origin are: Library files, other version folders", () => {
    expect(isAssetFileOf(TARGET, [APP, BASE])).toBe(true);
    expect(isAssetFileOf(LIBRARY, [APP, BASE])).toBe(true);
    expect(isAssetFileOf("https://osct.porschuetz.de/assets/osct/1e4c/v1.webp", [APP, BASE])).toBe(true);
    expect(isAssetFileOf("/assets/osct/1e4c/v1.glb", [APP, BASE])).toBe(true); // relative: the app's origin
  });

  it("external links and other hosts' files are not", () => {
    expect(isAssetFileOf("https://www.youtube.com/watch?v=aqz-KE-bpKQ", [APP, BASE])).toBe(false);
    expect(isAssetFileOf("https://elsewhere.example/assets/a.jpg", [APP, BASE])).toBe(false);
    expect(isAssetFileOf("https://buildingfictions.b-cdn.net/fonts/abc-areal/a.woff2", [APP, BASE])).toBe(false);
    expect(isAssetFileOf("not a url", [""])).toBe(false);
    // nor the app's own build
    expect(isAssetFileOf("https://osct.porschuetz.de/assets/xr8/xr-tracking.js", [APP, BASE])).toBe(false);
    expect(isAssetFileOf("https://osct.porschuetz.de/assets/app/main-abc123.js", [APP, BASE])).toBe(false);
    expect(isAssetFileOf("/assets/index-abc123.css", [APP, BASE])).toBe(false);
  });

  it("content URLs and same-origin Library paths count in the running reader", () => {
    expect(isPreloadableUrl("/assets/content/entries/a/b.jpg")).toBe(true);
    expect(isPreloadableUrl(`${location.origin}/assets/osct/x/v1.glb`)).toBe(true);
    expect(isPreloadableUrl("https://elsewhere.example/assets/a.jpg")).toBe(false);
    expect(isPreloadableUrl(undefined)).toBe(false);
  });
});
