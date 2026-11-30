# Performance: the reader's baseline

The "before" numbers of epic #305 (loading window #300, frame rate #40): a cold start of the reader on staging under
Lighthouse's mobile settings, measured by a script anyone can run again. This page only reports. Nothing here has been
fixed yet; the fixes are the epic's later stages.

## Running it

```
cd scripts
npm run perf:baseline                       # 3 runs against https://osct.porschuetz.de/osct/scene, 20 scene steps
npm run perf:baseline -- --runs 1 --scenes 5 --url https://osct.porschuetz.de/osct/scene --out <dir>
npm run perf:baseline -- --rescore          # kinds and totals again from the stored runs, into <out>/rescored/
```

`scripts/perf/baseline.ts` drives a headless Edge over the DevTools protocol with plain Node (22 or newer, run with
`--experimental-strip-types`). It uses no npm package and no Lighthouse. The pure helpers are in `scripts/perf/kinds.ts`
(request kind, totals up to a boundary, median; tested in `scripts/test/perf-kinds.test.ts`). The tool lives outside
`scripts/src/` because that folder is part of the content build's hash. Raw JSON per run (`run-N.json`, every request
with its timing), `summary.json` and three screenshots per run (app ready, scan ready, after the steps) go to `--out`.
The default is `%TEMP%\osct-shots\305-baseline`, outside the repository. Edge takes the first free port of 9333–9399
(`agents/ORCHESTRATION.md`; `--port` picks one, and a port outside that range is refused) with a new profile per run in
`%TEMP%\osct-perf-305\`. The script closes Edge and removes the profile after each run, also when the run fails or is
stopped with Ctrl+C (SIGINT, SIGTERM). `--rescore` reclassifies and totals the stored runs again without a browser and
writes the result to `<out>/rescored/`; the recorded runs stay as they were.

## Method

**Device and network (Lighthouse mobile).** 412×823 CSS px at DPR 1.75, mobile, touch, a moto g power user agent, 4×
CPU slowdown (`Emulation.setCPUThrottlingRate`, on the page only: its workers and the service worker run at full
speed). Slow 4G is 150 ms RTT, 1.6 Mbit/s down and 750 kbit/s up, applied with `Network.emulateNetworkConditions` to
the page, its workers and the service worker. Lighthouse's default instead
*simulates* throttling from an unthrottled trace. The two methods give different numbers, so the 2026-09-26 Lighthouse
figures below compare in direction and order of magnitude only, not to the decimal.

**Cold start.** Every run uses a new browser profile with an empty cache, no service worker, no stored progress and no
onboarding state. The URL is `/osct/scene`, a link into scan mode. A link skips the onboarding, and the reader starts AR
on the initial scene `s2-3`.

**Camera.** `--use-fake-device-for-media-stream --use-fake-ui-for-media-stream` give Chromium's test-pattern camera
with permission granted. The 8th Wall engine asks for `facingMode: { exact: "environment" }`, and the fake device has
no facing mode, so the request fails with *Camera unavailable* (OverconstrainedError: the first probe run on
2026-11-30, before the shim existed, logged `[ArScene] AR could not start: Camera unavailable` and the probe's
`backCameraExact: error: OverconstrainedError`). Headless only (not with `--cdp` or `--device real`), the script
injects a shim that turns `exact` into `ideal`. The run records it (`environment.cameraShim`) and asks the camera
again through the original `getUserMedia`, so `environment.backCameraExact` keeps showing the error the shim works
around (the three stored runs predate both fields). Nothing else in the request changes. No printed
page is in front of the fake camera, so **no target is ever tracked** (see "What headless cannot measure").

**Boundaries.** The script reads the reader's store (`window.READER`, `client/src/main.ts`) every 50 ms, in the page:

| Boundary | Definition |
|---|---|
| FCP | `first-contentful-paint` paint entry |
| LCP | the last `largest-contentful-paint` entry at or before scan ready (no input happens before it). The three stored runs kept only the last entry; it came before scan ready in each |
| App ready | `READER.state.loading === "loaded"`: `finishLoading()` in `main.ts`, the splash fades |
| Scan ready | the first `READER.state.arStatus === "running"`: the 8th Wall tracker runs on the first scene (`ArScene.startTracking()`, `engine/src/scene/ar-scene.ts`) |
| Loading window | requests started from 300 ms before scan ready to 10 s after it. `startTracking()` calls `prepareWindow()` (the neighbours' targets) 110–130 ms before the status turns "running", so the window opens slightly early and "→ scan ready" ends there |
| TBT-like | the sum of (long task − 50 ms) for long tasks between FCP and the boundary (`longtask` entries, 4× CPU) |

**Bytes.** For each boundary, the totals count requests **started** by then, each with its full size even when it
finished later: the downloads the boundary set in motion. *Transfer* is `encodedDataLength` (headers and the
compressed body). An aborted request (a video range request the element stopped) counts what arrived until the abort:
the encoded bytes received, or its decoded bytes in the three stored runs, which predate that field (a video has no
content encoding, so the two match). *Decoded* is the body after decoding. Kinds: `js`, `css`, `font`, `image`,
`target` (the experience's target images and recognition frames from `game.config.json`, and `.mind`), `model`,
`video`, `audio`, `plugin` (`/plugins/…js` of the content), `config` (`latest.json`, `game.config.json`,
`files.json`), `other` (the document, the manifest).

**Not downloads (the `local` row).** The browser also records requests that move nothing over the network. They stay
out of every kind and out of `all`, and are shown in their own row: `data:` URLs (the engine's WASM, 0.4 MB and
2.6 MB, inlined as base64 in `xr-tracking.js`), `blob:` URLs (the grey frames the reader makes from target images),
and repeats of a URL with no transfer (the second request for `xr.js`, the tracker reading a target the preloader
fetched). One exception keeps a body counted once: CDP reports `xr-tracking.js`'s download (the engine's loader
fetches it) with 0 decoded bytes and its 3.9 MB body on the repeat that runs it, so that body is moved to the
download.

**Scene steps and memory.** After the window, the script calls `READER.scenes.switchScene()` on the next 20 scenes in
experience order (`s4-5` … `s42-43`). For each scene it waits until the network is quiet for 0.8 s, or 8 s at most.
Then it forces a garbage collection (`HeapProfiler.collectGarbage`) and reads `Runtime.getHeapUsage` (the main
thread's JS heap) and the live WebGL objects: the injected script counts `create*` minus `delete*` for textures,
buffers, vertex arrays, framebuffers and programs on every WebGL context of the page, three.js and the 8th Wall
engine together. The same reading is taken at scan ready.

**Loading-policy fields (#300).** Each step keeps the page time its `switchScene()` was called (`start`) and the index of
its first request (`first`); runs recorded before that are counted back from the end of the request list (nothing was
recorded after the steps). From these, per run and as the median:

| Field | Definition |
|---|---|
| `xrJsStart` | start of the first request of `…/assets/xr8/xr.js` (the prefetch or the script tag, whichever came first) |
| `firstWindowContent` | the first `model` / `image` / `video` / `audio` download (no local one: `blob:`, a repeat without transfer) that started after scan ready and before the first scene step, relative to scan ready; none = null |
| `stepsWithContent` | steps whose scene has content of its own: one of its entries' targets shows an entity with an asset (model, image, video, sound) anywhere in its node tree, shared entities resolved – read from the run's `game.config.json` (`contentScenes` in the run) |
| `stepsFoundLoaded` | **among the steps with content**, those during which no `model` / `image` / `video` / `audio` request moved bytes (transfer > 0; an aborted video counts what arrived). Targets are excluded – the new window's targets load by design. A scene without content is left out: it would count as found loaded by definition. Without `contentScenes` (runs recorded before it, rescored without `--config`) all steps are counted |

Stored runs before #300 (rescored with `--config` = the runs' own `game.config.json`, version `e9454f955815`):
`xrJsStart` 8.07 / 9.04 / 8.89 s (median 8.89 s), `firstWindowContent` none in all three, `stepsFoundLoaded` 0 / 0 / 0
of 11 steps with content (the 9 of 20 counted at first were the 9 scenes without content).

**Runs.** Three runs, one after the other. Every figure is the median of the three, per cell.

## Today's numbers

Staging `https://osct.porschuetz.de/osct/scene`, reader and content 6.31.0 (content build `e9454f955815`, schema 7.0),
git `7a21930e` (develop, 6.31.0). Measured 2026-11-30 between 15:30 and 15:42 UTC on the Windows workstation (Edge,
ANGLE on the RTX 2070 SUPER, Direct3D 11).

| Metric | Run 1 | Run 2 | Run 3 | **Median** | S22 Chrome |
|---|---|---|---|---|---|
| FCP | 1.02 s | 1.46 s | 1.68 s | **1.46 s** | pending phone session |
| LCP | 7.60 s | 8.51 s | 8.34 s | **8.34 s** | pending phone session |
| App ready | 6.97 s | 7.67 s | 7.48 s | **7.48 s** | pending phone session |
| AR "starting" (camera, engine loading) | 8.09 s | 9.05 s | 8.92 s | **8.92 s** | pending phone session |
| Scan ready | 22.58 s | 25.21 s | 24.13 s | **24.13 s** | pending phone session |
| TBT-like, FCP → app ready | 0.89 s | 0.79 s | 1.11 s | **0.89 s** | pending phone session |
| TBT-like, FCP → scan ready | 3.13 s | 3.53 s | 4.00 s | **3.53 s** | pending phone session |
| Long tasks in total → scan ready | 3.93 s | 4.48 s | 5.21 s | **4.48 s** | pending phone session |
| JS heap at scan ready | 10.1 MB | 9.9 MB | 10.1 MB | **10.1 MB** | pending phone session |
| JS heap after 20 scene steps | 11.45 MB | 10.95 MB | 10.90 MB | **10.95 MB** | pending phone session |
| WebGL textures / buffers / vertex arrays, scan ready and after steps | 26 / 10 / 3 | 26 / 10 / 3 | 26 / 10 / 3 | **26 / 10 / 3** (no change) | pending phone session |
| Bytes of the 20 scene steps (downloads started after the window, transfer) | 13.75 MB | 13.81 MB | 13.82 MB | **13.81 MB** (59 requests) | pending phone session |
| Time per scene step until quiet (median of 20) | 4.9 s | 4.7 s | 5.0 s | **4.9 s** | pending phone session |

Requests · transfer · decoded per kind (median per cell; `npm run perf:baseline -- --rescore` from the stored runs):

| Kind | → app ready | → scan ready | Loading window (−0.3 s … +10 s) | Whole run (with the 20 steps) |
|---|---|---|---|---|
| js | 22 · 382.1 KB · 1.38 MB | 24 · 1.68 MB · 6.06 MB | 0 | 24 · 1.68 MB · 6.06 MB |
| css | 1 · 2.4 KB · 7.2 KB | 1 · 2.4 KB · 7.2 KB | 0 | 1 · 2.4 KB · 7.2 KB |
| font | 1 · 196.4 KB · 195.5 KB | 1 · 196.4 KB · 195.5 KB | 0 | 1 · 196.4 KB · 195.5 KB |
| image | 6 · 157.4 KB · 155.9 KB | 7 · 994.7 KB · 992.1 KB | 0 | 18 · 5.55 MB · 5.54 MB |
| target | 0 | 2 · 305.9 KB · 304.5 KB | 5 · 774.5 KB · 770.9 KB | 41 · 6.50 MB · 6.47 MB |
| model | 0 | 0 | 0 | 12 · 1.74 MB · 2.28 MB |
| video | 0 | 0 | 0 | 2 · 2.04 MB · 2.04 MB |
| audio | 0 | 0 | 0 | 0 |
| plugin | 17 · 179.9 KB · 368.0 KB | 17 · 179.9 KB · 368.0 KB | 0 | 17 · 179.9 KB · 368.0 KB |
| config | 3 · 146.3 KB · 1.30 MB | 3 · 146.3 KB · 1.30 MB | 0 | 3 · 146.3 KB · 1.30 MB |
| other | 2 · 9.4 KB · 34.4 KB | 2 · 9.4 KB · 34.4 KB | 0 | 2 · 9.4 KB · 34.4 KB |
| **all (downloads)** | **52 · 1.05 MB · 3.43 MB** | **57 · 3.47 MB · 9.22 MB** | **5 · 774.5 KB · 770.9 KB** | **121 · 18.04 MB · 24.29 MB** |
| local (not downloaded) | 0 | 6 · 0 B · 3.02 MB | 5 · 0 B · 321.7 KB (grey frames) | 57 · 0 B · 5.54 MB |

The loading window's first 10 s hold only the target images of the neighbouring scenes (`p004-1`, `p004-2`, `p005-3`,
`p006-2` and one WebP target, ±2 around `s2-3`) and their grey frames. The neighbours' content (models, images)
starts at about +11.9 s.

## Compared with 2026-09-26 (Phase 9)

| | 2026-09-26, Lighthouse mobile on staging after the A-Frame removal | 2026-11-30, this script |
|---|---|---|
| FCP | 1.3 s | 1.46 s |
| LCP | 1.5 s | 8.34 s |
| TTI / app ready | TTI 1.5 s | app ready 7.48 s |
| TBT | 70 ms | 0.89 s (FCP → app ready) |
| First paint needs | `main.js` (66 KB gz) + CSS | `main.js` (68 KB) + CSS. The first paint still comes early; what follows it changed |
| Lighthouse score | 99 | not computed (no Lighthouse) |

FCP held. Everything after it moved by an order of magnitude. In September the app was ready right after `main.js`,
the MindAR tracker was a lazy 290 KB chunk, and the content was the small demo. Today the experience's configuration
and all 17 plugins load before the first view, and the tracker (8th Wall) is 1.37 MB over the wire. The content is the
real book: 135 scenes, 1,446 entries, 178 of them with an active target. Part of the gap is the method (applied versus
simulated throttling, which weighs every request's RTT fully). The waterfall below does not depend on the method.

## The five biggest costs (ranked)

1. **The tracking engine loads only when scanning starts: a median 12.4 s of the 24.1 s to scan ready.** `xr.js`
   (309 KB brotli, 1.0 MB decoded) and `xr-tracking.js` (1.0 MB brotli, 3.9 MB decoded, carrying 3.0 MB of WASM as
   base64) are requested when AR starts and finish 12.2 / 13.3 / 12.4 s later on Slow 4G (runs 1–3: 8.07 → 20.27,
   9.04 → 22.37, 8.89 → 21.29 s). The engine is fetched only at the first start: `ArScene.startTracking()`
   (`engine/src/scene/ar-scene.ts:943`) → `ImageTracker.startCamera()` (`engine/src/scene/tracker.ts:168`) →
   `loadXr8()` (`tracker.ts:170`, `engine/src/scene/xr8.ts`). The TBT-like time also grows by 2.6 s between app ready
   and scan ready (0.89 → 3.53 s). That covers everything on the main thread in between, not the engine's compile
   alone. The warm-up (`LazyArScene.warmUp()` →
   `prefetchXr8()`, `client/src/components/ar-bridges/lazy-ar-scene.ts`, idle time after startup, `ar-bridge.ts`) does
   not help a reader who arrives by a link straight into scan, and it starts only after app ready (7.5 s) anyway.
2. **App ready waits for the configuration and every plugin: a chain of four round trips before the first view
   (FCP 1.5 s → app ready 7.5 s; LCP 8.3 s follows it).** The chain: `main.js` (done at 2.6 s) → `latest.json`
   (2.8 s) → `game.config.json` (104 KB, 1.0 MB decoded) and `files.json` (45 KB) until 4.1 s → the plugins chunk and
   three.js (182 KB), 4.4–5.5 s → 17 plugin modules (180 KB, `pushwave` alone 99 KB), 5.6–7.0 s → render. The code:
   `ReaderApp.connectedCallback()` in `client/src/main.ts` awaits `prepareReaderVisits()`
   (`client/src/services/reader-visits.ts` → `loadPlugins()`, `engine/src/scene/plugins.ts`) before `render()`, and
   the configuration chain is `loadGameConfiguration()` (`engine/src/content/game-config.ts`). The LCP element is
   not identified: the LCP entries carried neither an element (the reader renders in shadow DOM) nor a URL, so the claim
   that it is drawn after app ready rests on timing alone: LCP came 0.6–0.9 s after app ready in every run.
3. **Pictures at 2048 px: one plugin parameter of 837 KB at scan start, and 2048 px model texture maps, 3.95 MB over
   the 20 steps.** Checked against staging's `game.config.json` (build `e9454f955815`), the nine images over 300 KB
   of each run are:
   - **one plugin parameter**: entry `p3-2` on the initial scene `s2-3` has a `flipCard` entity whose `reveal`
     parameter (`entries[9].target.entity.params.reveal`) is a 2048×2048 WebP (`/assets/osct/956af966-…/v1.webp`,
     837 KB). It is requested when AR starts, alongside the engine files and on the same 1.6 Mbit/s, so it delays
     scan ready. Media levels (#331) and the reader's quality setting choose a level for *assets* only
     (`getSceneContent()` in `client/src/services/PreloaderService.ts`, `GraphicsService.mediaSrc()`), so a plugin's
     picture parameter (content plugin `flipcard`) reaches the reader at its uploaded size.
   - **eight model texture maps, not plugin parameters**: the 2048 size (`textures[0].sizes[2]`) of the texture sets
     of the models on `p5-3`, `p8-5`, `p10-3`, `p19-3`, `p21-2`, `p33-4`, `p38-4` and `p41-4`: 309–724 KB each,
     3.95 MB together. `wantedTextureSize()` (`engine/src/scene/texture-size.ts`) picks 2048 on *auto* unless the device
     reports 4 GB or less (`navigator.deviceMemory`); headless Edge reports the workstation's memory (device emulation
     does not change it), and the S22 has 8 GB, so the phone takes the same maps. A 4 GB phone would take 1024.
   All images together, `blob:` frames excluded, are 18 requests and 5.55 MB over the run.
4. **Target images are the printed pages at full size: 41 requests, 6.5 MB.** The tracker uses only a 480×640 grey
   frame of each (`makeImageTarget()`, `engine/src/scene/xr8.ts`, the *Original* path). It still downloads the
   printed image: `p041-4` 618 KB, `p005-3` 399 KB (in the first window), `p015-1` 306 KB. The *Prepared* path (#306,
   `targetRecognition()`, `engine/src/utils/recognition-setting.ts`, `getTargetImages()` in `PreloaderService`) would
   fetch frames made ahead, but no target of the staging content has one (`recognition`) and the experience runs on
   *Original*. The first window alone is 775 KB for 5 targets.
5. **Scene switches load their content on demand: 13.8 MB for 20 scenes, a median 4.9 s per scene until quiet.** The
   ±2 window holds the neighbours' *targets* (`prepareTargets()`, `engine/src/scene/tracker.ts`; content
   `getPreparedWindow()`, `engine/src/utils/prepared-scenes.ts`). Their content is preloaded by
   `PreloaderService.preloadScenes()` once the scene is "ready" (`client/src/components/ar-bridges/ar-bridge.ts`), one
   scene at a time after all target images. On Slow 4G its first content file starts ~12 s after scan ready, so
   stepping faster than that hits the network on every switch. Only 3 of the 20 steps found everything loaded already.
   `GROUP_WINDOW_TARGETS = 20` (`shared/api/editor.ts`) is still the unmeasured first guess (#300).

Smaller, for later: the variable font `ABCArealVariable.woff2` (196 KB, on the first paint's path, done at 3.7 s), and
`game.config.json` at 1.0 MB decoded (1,446 entries) parsed before anything renders.

## What headless cannot measure

- **Entity GPU memory.** No printed page is in front of the fake camera, so no target is found, no anchor is shown and
  three.js uploads no entity texture or geometry (it uploads on first render). The WebGL counts (26 textures, 10
  buffers, 3 vertex arrays, the same at scan ready and after 20 steps) are the engine's and the camera pipeline's
  own. A tracked run needs a camera on a page: the phone, or a fake video file of a target
  (`--use-file-for-fake-video-capture`, one target per file). That only works for one scene at a time, so it was not
  tried here.
- **Frame rate (#40).** Without tracked content the render loop draws nothing (`frames only while an entity is
  visible`, Phase 9), and a headless frame rate on a desktop GPU says nothing about the S22. This needs the phone.
- **The whole heap.** `Runtime.getHeapUsage` is the main thread's JS heap. The engine's WASM memory, workers, decoded
  images and media buffers are not in it.
- **A Lighthouse score.** No Lighthouse is installed, by design.

## On the S22

The same script against the phone's Chrome. Run it with the phone connected, the screen on and unlocked, and the
camera pointed at the book open at pages 2–3.

1. USB debugging on, the phone connected: `adb devices` lists it.
2. `adb forward tcp:9444 localabstract:chrome_devtools_remote` (Chrome must be open; for Brave the socket name differs,
   see `adb shell cat /proc/net/unix | findstr devtools`).
3. Check: `curl http://127.0.0.1:9444/json/version` names the phone's Chrome.
4. Before **each** run, clear the site's data on the phone (Chrome → Settings → Site settings → All sites →
   `osct.porschuetz.de` → Delete data). The script clears the HTTP cache (`Network.clearBrowserCache`), but it cannot
   remove the phone's service worker, stored progress or camera permission.
5. Run once per measurement (no fresh profile is possible on the phone), numbering the runs:

   ```
   cd scripts
   npm run perf:baseline -- --cdp 127.0.0.1:9444 --device real --runs 1 --scenes 20 --out %TEMP%\osct-shots\305-s22
   # clear the site's data, then the second and third run, continuing the series:
   npm run perf:baseline -- --cdp 127.0.0.1:9444 --device real --runs 2 --first 2 --out %TEMP%\osct-shots\305-s22
   npm run perf:baseline -- --cdp 127.0.0.1:9444 --device real --runs 3 --first 3 --out %TEMP%\osct-shots\305-s22
   ```

   `--device real` applies no device emulation and no CPU slowdown, since the phone measures itself. Slow 4G stays on
   for comparison with the column above, and `--no-throttle` measures the phone's own network instead. With `--cdp`
   the script opens a new tab, injects no camera shim (the real back camera answers `exact`) and closes only that tab.
6. With the book in front of the camera the first scene is tracked, so the WebGL counts include the entities, and the
   heap after the steps shows what scene switches leave behind. The frame rate (#40) is a separate measurement in
   that session (stage 4 of #305).
7. Fill in the **S22 Chrome** column above, and stop the forward: `adb forward --remove tcp:9444`.
