# Performance: the reader's baseline

The numbers of epic #305 (loading window #300, frame rate #40): a cold start of the reader on staging under
Lighthouse's mobile settings, measured by a script anyone can run again. "Today's numbers" are the baseline (6.31.0,
before any fix); "After #300 (6.32.0)" is the same measurement after stage 3, with every target marked met or missed and
the reasons for the misses; "Loading policy" is what the reader loads when. The S22 columns wait for the phone session.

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

**CPU probe (since 6.33.1).** The 4× CPU throttle is not always as strong as set: two of the three 6.32.1 runs
(2026-12-01) ran the same code markedly faster (see "6.33.0 against 6.32.1"). Each run now times a fixed loop
(`CPU_PROBE` in `kinds.ts`, the fastest of five rounds) in the page's target before the throttle is set and again in the
page at the end of the run; the ratio is the run's measured slowdown (`cpu` in `run-N.json`, "CPU ×4.0" per run, a row in
the table). A run under ×3 gets a note: its CPU-bound figures (TBT-like, app ready, LCP) do not compare with other runs.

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
| `stepsFoundLoaded` | **among the steps with content**, those whose **own** `model` / `image` / `video` / `audio` downloads moved no bytes (transfer > 0; an aborted video counts what arrived). A step's own downloads are those that started within **300 ms of its `switchScene()`** (`STEP_OWN_MS`; a run recorded without step starts takes the step's first request): the AR scene asks for the scene's files at once, while the next window's preload starts at ≈ +0.4 s and falls inside the step's wait for a quiet line. Targets are excluded – the new window's targets load by design. A scene without content is left out: it would count as found loaded by definition. Without `contentScenes` (runs recorded before it, rescored without `--config`) all steps are counted. (Before 2026-12-01 every download during the step counted – see "Why the four misses" (b).) The CDP data has no request priority recorded, so the 300 ms rule is the one used |

Stored runs before #300 (rescored with `--config` = the runs' own `game.config.json`, version `e9454f955815`):
`xrJsStart` 8.07 / 9.04 / 8.89 s (median 8.89 s), `firstWindowContent` none in all three, `stepsFoundLoaded` 0 / 0 / 0
of 11 steps with content (the 9 of 20 counted at first were the 9 scenes without content); with the step's own downloads
only (2026-12-01; these runs have no step starts, so the first request stands for it) still 0 / 0 / 0.

**Runs.** Three runs, one after the other. Every figure is the median of the three, per cell.

## Today's numbers (baseline, 6.31.0)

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

## After #300 (6.32.0)

The same script, the same method, against staging after `develop` 6.32.0 deployed (reader and content 6.32.0, content
build `e9454f955815`, schema 7.0). Measured 2026-11-30 (23:01 UTC onwards) on the same Windows workstation, three runs,
20 steps, `--url https://osct.porschuetz.de/osct/scene`. Raw runs and screenshots: `%TEMP%\osct-shots\300-after\`; the
baseline they compare with: `%TEMP%\osct-shots\305-baseline\` (and its `rescored/`). "MB" on this page is MiB
(1,048,576 B), as in the baseline table; the stored `summary.json` files show decimal bytes (14.62 MB there is 13.94 MB
here).

| Metric | Run 1 | Run 2 | Run 3 | **Median** | Baseline median (6.31.0) | S22 Chrome |
|---|---|---|---|---|---|---|
| FCP | 1.38 s | 1.50 s | 1.24 s | **1.38 s** | 1.46 s | pending phone session |
| LCP | 7.57 s | 7.07 s | 7.47 s | **7.47 s** | 8.34 s | pending phone session |
| App ready | 6.63 s | 6.10 s | 6.67 s | **6.63 s** | 7.48 s | pending phone session |
| AR "starting" | 11.28 s | 11.13 s | 10.47 s | **11.13 s** | 8.92 s | pending phone session |
| `xr.js` request start | 3.06 s | 2.69 s | 2.45 s | **2.69 s** | 8.89 s | pending phone session |
| Scan ready | 17.36 s | 18.23 s | 16.79 s | **17.36 s** | 24.13 s | pending phone session |
| TBT-like, FCP → app ready | 0.98 s | 0.72 s | 1.56 s | **0.98 s** | 0.89 s | pending phone session |
| TBT-like, FCP → scan ready | 2.56 s | 2.43 s | 3.29 s | **2.56 s** | 3.53 s | pending phone session |
| Long tasks in total → scan ready | 3.31 s | 3.38 s | 4.09 s | **3.38 s** | 4.48 s | pending phone session |
| Transfer → scan ready | 2.66 MB (56 req.) | 2.66 MB (56) | 2.66 MB (56) | **2.66 MB (56 req.)** | 3.47 MB (57) | pending phone session |
| First window content request, after scan ready | +4.21 s | +3.96 s | +3.99 s | **+3.99 s** | none | pending phone session |
| Steps found loaded (of the 11 with content; the step's own downloads, rescored 2026-12-01) | 10 | 10 | 10 | **10 of 11** (1 by the first, strict definition) | 0 of 11 | pending phone session |
| JS heap at scan ready | 10.13 MB | 10.36 MB | 10.27 MB | **10.27 MB** | 10.1 MB | pending phone session |
| JS heap after 20 steps | 11.50 MB | 10.96 MB | 11.24 MB | **11.24 MB** | 10.95 MB | pending phone session |
| WebGL textures / buffers / vertex arrays | 26 / 10 / 3 | 26 / 10 / 3 | 26 / 10 / 3 | **26 / 10 / 3** (no change) | 26 / 10 / 3 | pending phone session |
| Bytes of the 20 scene steps | 13.94 MB | 13.94 MB | 13.94 MB | **13.94 MB** (73 requests) | 13.81 MB (59) | pending phone session |
| Loading window, −0.3 … +10 s | 2.15 MB (11 req.) | 2.15 MB | 2.15 MB | **2.15 MB (11 req.)** | 0.77 MB (5) | pending phone session |
| Whole run | 18.74 MB | 18.75 MB | 18.74 MB | **18.74 MB** (140 req.) | 18.04 MB (121) | pending phone session |
| Target images over the run | 6.50 MB | 6.50 MB | 6.50 MB | **6.50 MB** (41 req.) | 6.50 MB (41) | pending phone session |
| Time per scene step until quiet (median of 20) | 4.8 s | 4.7 s | 4.7 s | **4.7 s** | 4.9 s | pending phone session |

Requests · transfer · decoded per kind (median per cell, from the run's `summary.json`):

| Kind | → app ready | → scan ready | Loading window (−0.3 s … +10 s) | Whole run (with the 20 steps) |
|---|---|---|---|---|
| js | 24 · 1.68 MB · 1.39 MB | 24 · 1.68 MB · 6.06 MB | 0 | 24 · 1.68 MB · 6.06 MB |
| css | 1 · 2.4 KB · 7.2 KB | 1 · 2.4 KB · 7.2 KB | 0 | 1 · 2.4 KB · 7.2 KB |
| font | 1 · 196.4 KB · 195.5 KB | 1 · 196.4 KB · 195.5 KB | 0 | 1 · 196.4 KB · 195.5 KB |
| image | 6 · 157.4 KB · 155.9 KB | 6 · 157.4 KB · 155.9 KB | 4 · 1.11 MB · 1.10 MB | 36 · 5.21 MB · 5.19 MB |
| target | 0 | 2 · 305.9 KB · 304.5 KB | 5 · 774.5 KB · 770.9 KB | 41 · 6.50 MB · 6.47 MB |
| model | 0 | 0 | 2 · 288.4 KB · 410.6 KB | 13 · 1.86 MB · 2.42 MB |
| video | 0 | 0 | 0 | 2 · 2.97 MB · 2.97 MB |
| audio | 0 | 0 | 0 | 0 |
| plugin | 0 | 17 · 180.0 KB · 368.0 KB | 0 | 17 · 180.0 KB · 368.0 KB |
| config | 3 · 146.3 KB · 1.30 MB | 3 · 146.3 KB · 1.30 MB | 0 | 3 · 146.3 KB · 1.30 MB |
| other | 2 · 9.4 KB · 34.4 KB | 2 · 9.4 KB · 34.4 KB | 0 | 2 · 9.4 KB · 34.4 KB |
| **all (downloads)** | **37 · 2.18 MB · 3.08 MB** | **56 · 2.66 MB · 8.41 MB** | **11 · 2.15 MB · 2.26 MB** | **140 · 18.74 MB · 25.01 MB** |
| local (not downloaded) | 0 | 8 · 0 B · 3.32 MB | 5 · 0 B · 321.7 KB (grey frames) | 83 · 0 B · 10.53 MB |

"→ app ready" now holds the engine's first 1.1 MB (it is requested before the first view), and no plugin: the 17 plugin
modules load after the first render. The flip-card picture (857 KB) left "→ scan ready" and is the largest download of
the window.

### Targets of #300 against the measurement

Targets from `agents/research/300-loading-policy-plan.md` section 2 (median of 3, scan link). **10 of 14 met, 4 missed**
(app ready, LCP, steps found loaded, bytes of the steps).

| Metric | Baseline | Target | After | Result |
|---|---|---|---|---|
| FCP | 1.46 s | ≤ 1.6 s | 1.38 s | **met** |
| App ready | 7.48 s | ≤ 5.5 s | 6.63 s | **missed** (−0.85 s of the −1.98 s planned) |
| LCP | 8.34 s | ≤ 6.3 s | 7.47 s | **missed** (−0.87 s of −2.04 s) |
| `xr.js` request start | 8.89 s | ≤ 3.0 s | 2.69 s | **met** |
| Scan ready | 24.13 s | ≤ 18 s | 17.36 s | **met** (run 2 18.23 s is over; spread 16.79–18.23 s) |
| Transfer → scan ready | 3.47 MB, 57 req. | ≤ 2.7 MB, ≤ 57 req. | 2.66 MB, 56 req. | **met** |
| TBT-like, FCP → app ready | 0.89 s | ≤ 1.0 s | 0.98 s | **met** (runs 0.72–1.56 s) |
| TBT-like, FCP → scan ready | 3.53 s | ≤ 3.5 s | 2.56 s | **met** |
| First window content request | none | ≤ +4 s | +3.99 s | **met** (run 1: +4.21 s) |
| Steps found loaded, of 11 with content | 0 of 11 | ≥ 6 of 11 | 1 of 11; **10 of 11** rescored with the step's own downloads | **missed** as measured; **met** by the corrected definition (2026-12-01, see (b)) |
| Bytes of the 20 steps | 13.81 MB | ≤ 11.5 MB (decision 1 yes) | 13.94 MB | **missed** (window + steps together: 14.58 → 16.09 MB) |
| Target transfer over the run | 6.50 MB | ≤ 6.5 MB (≤ 2.0 MB with *Prepared*) | 6.50 MB | **met**, unchanged; the 2.0 MB line waits for decision 2 (S22 session) |
| JS heap after 20 steps | 10.95 MB | ≤ 12 MB | 11.24 MB | **met** |
| WebGL textures / buffers / VAOs | 26 / 10 / 3 | unchanged | 26 / 10 / 3 | **met** |

What the numbers say. The engine now crosses the line from 2.7 s on, so scan ready fell by 6.8 s and the first window
content arrives on time. The price: the configuration shares the line with the engine, and config done moved from
3.9 s to 5.2 s. Nothing in the preload is broken (see (b)), but the plan's byte target did not count what a working
preload adds.

### Why the four misses

Read from `run-1..3.json` of both measurements (requests with start / end, steps with start time); timelines quote run
2, the other runs differ by the same pattern. Sizes: S = under an hour, M = a few hours.

**(a) App ready 6.63 s (target 5.5 s) and LCP 7.47 s (target 6.3 s).** Plugins left the critical path as planned: in
the baseline the 17 plugin modules and three.js sat between config done (3.87 s median) and app ready (7.48 s: 3.5 s
after config); now the first render comes 1.05 / 0.86 / 1.69 s after config done (runs 1–3, median 1.05 s) and the plugins
(8.97–11.02 s in run 2) are not waited for. What is left is two things:
1. **The engine competes with the configuration for the line.** `xr.js` (317 KB) and `xr-tracking.js` (1.05 MB) start
   at 2.69 s, the same moment as `latest.json`, `game.config.json` (104 KB) and `files.json` (45 KB). The 104 KB file
   took 3.01 → 5.24 s (2.2 s; baseline 2.97 → 4.14 s, 1.2 s). Config done is **5.24 s** (runs 5.58 / 5.24 / 4.99 s;
   baseline 3.70 / 4.14 / 3.87 s): +1.4 s at the median, not the plan's +0.5 s. The plan assumed the engine "shares"
   the line; on a fair-shared 200 KB/s with five streams a small file gets a fifth of it. three.js (182 KB) went the same
   way: 5.53 → 8.90 s (baseline 4.37 → 5.50 s).
2. **The tail after config done is about 1 s** (run 2): parsing the 1.3 MB configuration at 4× CPU (config done 5.24 s,
   the next request 5.53 s: 0.29 s), the 12 KB `plugins` chunk (5.53 → 5.93 s, 0.4 s on the shared line), the render
   (6.10 s). Then the AR chunk (21 KB) is requested only at 5.98 s, behind the engine, and ends at 6.66 s.
**LCP** is app ready + 0.80–0.97 s and ends 0.38 / 0.41 / 0.42 s after the AR chunk's last byte (baseline 0.51–0.76 s):
the biggest paint comes when the scan view is drawn, which needs that chunk. The LCP element is still not identified (the
reader renders in shadow DOM; the entry has neither element nor URL), so this rests on timing alone.
**Next fix (S):** order the line by need. Keep `xr.js` at `main.js` (xrJsStart stays ≈ 2.7 s), but request
`xr-tracking.js` (the 1.05 MB part) when `files.json` and `game.config.json` have finished (`prefetchXr8` takes the
two files apart; the line stays full – `xr.js` and the config together are ≈ 2.3 s of it – so scan ready should not
move). Expected config done ≈ 4.1–4.4 s, app ready ≈ 5.1–5.4 s. In the same change request `files.json` after the first
render (the first view does not read it) and import the AR chunk at `main.js` on a scan link so it is there when the
route needs it; LCP should then follow app ready by ≈ 0.4 s (≈ 5.6 s). An estimate; one `--runs 1` on staging proves it.

**(b) Steps found loaded: 1 of 11 (target ≥ 6).** What the window preload fetches (run 2, relative to scan ready): the
window's five targets, the current scene's two files and the flip-card picture (857 KB) start at −0.12 s; the preloader's three content files are fetched
one after another at +3.96 s (110 KB image), +5.92 s (182 KB model) and +8.50 s (80 KB image), done +9.43 s, 373 KB in
all, the whole content of the two scenes ahead (`s4-5`, `s6-7`; the scene behind has none). The flip-card picture ends at
+10.8 s and step 1 starts at +11.74 s, so the harness is **not** faster than the preload on the first window; the 6 MB
cap (0.37 MB spent) and the distance order did not stop anything. The preload is why the steps find their own
content: step 1 asks for `ba7c9f19.glb` and `8fbfc51a.webp` at +0.04 / +0.40 s with **0 B** transfer, step 2 for
`1e4cca88.glb` and `09157009.webp` (0 B), step 3 for four files fetched during step 1 (0 B).
**Why the count is still 1: the definition counts the next window's preload as the step's bytes.** Every step ends with
`ready`, which starts `preloadScenes()` for the new window at about +0.4 s (`Fetch` requests, low priority), and the
harness waits until the line is quiet (or 8 s), so those downloads fall inside the step. In 10 of the 11 steps every
byte that moved started at +0.39 s or later and is a cache hit in the following step (step 1's `9070c2e8.glb`,
`ad604f16.webp`, `3aaaf563.glb`, `9ecef53d.webp`: 0 B in step 3; step 2's `18f8e17a.glb`, `9e320a94.jpg`: 0 B in step
4); the only step that downloaded content of its own in its first 300 ms is **step 5** (`s12-13`: `p014-1/image.jpg`
99 KB, `p015-1/image.jpg` 363 KB, `df353432.glb` 102 KB, a 3 KB model). Re-counted by that rule (not computed by the
harness; the same in all three runs) the scene's own content was found loaded in **10 of 11 steps**, and the strict
definition gives 1 (step 19, whose new window had nothing left to fetch).
**Why step 5 missed: one whole-video download blocks the queue.** In step 4 the window's ±1 video, `p099-1/video.mp4`
(2.09 MB), was fetched as a whole: `Fetch` +0.45 → +21.65 s (21 s on Slow 4G), with step 5 starting at +8.0 s. Step 5's
own images were requested at +0.02 s and `p015-1/image.jpg` (363 KB, 1.8 s alone) took 6.3 s on the shared line. The
preload never reached the scenes after the video's, and step 6's new window began its first download at +5.54 s – the
moment the video ended (50.79 s page time against the step's start at 45.33 s) – as if the new run waited on the in-flight
video: `preloadScenes()` puts a file that is already `loads.has(src)` into the scene's `Promise.all`, so a download
in flight from an older run holds the whole scene loop. That reading is from the timing; the code to look at is the
`loads.push(this.preload(options))` branch in `client/src/services/PreloaderService.ts`.
**Next fixes: (1) S** – the in-flight or cached branch must not be awaited by a newer run (`allSettled` over the files
the run started itself), and a video moves to a second pass after the images and models of all window scenes (or is not
fetched whole at all, below). **(2) S** – the harness's `stepsFoundLoaded` counts the scene's own content: a download
that starts within 300 ms of `switchScene()` is the step's, later ones are the next window's (or records
`initialPriority` per request – `Low` is the preloader – and drops those). Both need a new measurement; the strict number
moves only with (1) and (2) together.
**Done (2026-12-01, after 6.32.0):** (1) a file cached or still on its way is skipped by a newer window run, never
awaited, and the window takes no videos at all (decision, (c)) – no second pass needed; (2) by the 300 ms rule (the runs
record no request priority). `--rescore` of the stored runs: **10 of 11** in each after-run (the hand count above), 0 of
11 in each baseline run. A new measurement on staging is still to come.

**(c) Bytes of the 20 steps: 13.94 MB, up from 13.81 MB (target ≤ 11.5 MB).** *Did 1024 maps apply?* **Yes.** The eleven
files only the baseline downloads after scan ready (the eight 2048 model maps, 741,849 / 645,421 / 640,608 / 501,186 /
481,895 / 460,704 / 358,339 / 316,145 B, and three more of 245,194 / 212,383 / 201,040 B – 4.58 MB together, all the
baseline's step images) are not requested in any form in the after run: other file ids of ≈ 60–190 KB take their
place (the 1024 variants). `isPhone()` is true under the harness's emulation (412 px wide, touch, `mobile: true` gives
`userAgentData.mobile` and a coarse pointer), so step 7 works as built. What replaced it (run 2, decimal MB, steps
phase = downloads started after the window):

| | Baseline | After | Change |
|---|---|---|---|
| model maps and other images (the 11 files above → 11 smaller ones) | 4.80 MB (11 req.) | 1.46 MB | **−3.34 MB** |
| **entry pictures** (`…/entries/pNNN-N/image.jpg`, 16 files, 2.79 MB; never downloaded before) | 0 | 2.68 MB in the steps | **+2.68 MB** |
| models | 1.83 MB | 1.65 MB | −0.18 MB |
| **videos** (`p099-1` 1.33 → 2.09 MB, `p106-1` 0.81 → 1.02 MB) | 2.14 MB | 3.12 MB | **+0.98 MB** |
| targets | 5.71 MB | 5.71 MB | 0 |
| **total** (decimal; 14.48 → 14.62) | 14.48 MB | 14.62 MB | **+0.14 MB** |

The maps saved what the plan said (≈ 3.3 MB, the plan's 2.85 MB), and the working preload added more than that back:
(1) **entry pictures**: the plan's policy preloads "window scenes' entry pictures after their assets", and
`getSceneContent()` lists every entry's picture – 16 jpgs of 50–363 KB the baseline never loaded in the headless run,
because nothing opens an entry there; on a phone a reader opens a few; (2) **whole videos**: the baseline's element
streamed a range of the video and stopped it on scene change (1.33 MB, 0.81 MB); the preloader `Fetch`es the file
completely (2.09 MB, 1.02 MB) and the element then reads it from the cache with 0 B. The plan's rule "compare window
and steps together" gives 14.58 → 16.09 MB, +1.51 MB, and 0.82 MB of that is the flip card moving from before scan
ready into the window (no new byte). The decision-1 line (≤ 11.5 MB) assumed the preloader only moves bytes; it also adds
them. **Next fix (S, a decision for Tilman):** take videos out of the window preload (the element streams a video itself, as
before; or keep a video only when the file is ≤ 1 MB) and keep entry pictures out of it, or limit them to the scenes at
distance 1 and to what is left under the cap, after the scene's models and images. Without both, the run returns to
14.62 − 2.68 − 0.98 = 10.96 MB decimal (10.45 MB in this page's units), under the 11.5 MB line; with distance-1 pictures
it lands between.
**Decided (2026-12-01):** the window preload takes **no videos and no entry pictures**; the whole-book download (Info)
keeps both. Built after 6.32.0 (the table below).

## After the #300 fixes (6.32.1)

Same harness and settings (`npm run perf:baseline`, 3 runs against staging 6.32.1, 2026-12-01; raw runs
`%TEMP%\osct-shots\300-fixes\`). What changed since 6.32.0 (see "Why the four misses"): `xr-tracking.js` starts only
once `game.config.json` and `files.json` are in, `files.json` waits for the first render, the AR chunk starts at config
done when the book has plugins; a newer window run no longer waits for an older run's download; the window preloads no
videos and no entry pictures (Tilman, 2026-12-01 – the whole-book download keeps them); `stepsFoundLoaded` counts only a
step's own downloads (started ≤ 300 ms after its switch).

**All 13 targets headless can confirm are met**; target transfer waits for *Prepared* (S22 session).

| Metric | Baseline 6.31.0 | 6.32.0 | **6.32.1** | Target | Result |
|---|---|---|---|---|---|
| FCP | 1.46 s | 1.38 s | **1.33 s** | ≤ 1.6 s | met |
| App ready | 7.48 s | 6.63 s | **4.89 s** | ≤ 5.5 s | met |
| LCP | 8.34 s | 7.47 s | **5.76 s** | ≤ 6.3 s | met |
| `xr.js` request start | 8.89 s | 2.69 s | **2.47 s** | ≤ 3.0 s | met |
| Scan ready | 24.13 s | 17.36 s | **17.61 s** | ≤ 18 s | met (thin margin) |
| Transfer → scan ready | 3.47 MB, 57 req. | 2.66 MB, 56 | **2.66 MB, 56** | ≤ 2.7 MB, ≤ 57 | met |
| Transfer → app ready | – | 2.18 MB, 37 | **1.18 MB, 36** | – | the engine no longer before app ready |
| TBT-like, FCP → app ready | 0.89 s | 0.98 s | **0.35 s** | ≤ 1.0 s | met |
| TBT-like, FCP → scan ready | 3.53 s | 2.56 s | **2.16 s** | ≤ 3.5 s | met |
| First window content request | none | +3.99 s | **+3.45 s** | ≤ +4 s | met |
| Steps found loaded, of 11 with content | 0 | 10 (rescored) | **8** (runs 8 / 10 / 6) | ≥ 6 | met |
| Bytes of the 20 steps | 13.81 MB | 13.94 MB | **9.33 MB** (57 req.) | ≤ 11.5 MB | met |
| Whole run | 18.04 MB | 18.74 MB | **14.03 MB** (123 req.) | – | – |
| Target transfer over the run | 6.50 MB | 6.50 MB | 6.50 MB | ≤ 2.0 MB with *Prepared* | waits for decision 2 |
| JS heap after 20 steps | 10.95 MB | 11.24 MB | **11.23 MB** | ≤ 12 MB | met |
| WebGL textures / buffers / VAOs | 26 / 10 / 3 | 26 / 10 / 3 | **26 / 10 / 3** | unchanged | met |

Left for the S22 session: the phone column, the 1024 maps by eye, the *Prepared* recognition test, `GROUP_WINDOW_TARGETS`
(#480). Not covered by a decision: the warm-up `preloadScene()` of the current scene still fetches its videos and entry
pictures in idle time after app ready.

**Correction (2026-12-01, #302):** the medians above for app ready, LCP and both TBT-like rows are flattered. Runs 1 and 3
ran with a weaker CPU throttle than the 4× set (see the next section); run 2, at full throttle, had app ready 5.44 s and
TBT-like 1.14 s to app ready – in line with 6.32.0 and 6.33.0.

### 6.33.0 against 6.32.1 (2026-12-01, #302)

Staging 6.33.0 measured app ready 5.36 / 5.45 s and TBT-like ≈ 1.03 s to app ready against 6.32.1's 4.89 s and 0.35 s,
with the same bytes. **That is not a regression of 6.33.0. It is two 6.32.1 runs whose CPU throttle was weaker.**

- **Same build setup, both versions:** each version was built against the staging content CDN (`vite build`) and served by
  `vite preview`. Each had three runs with a CPU profile (`Profiler`, 250 µs) from navigation to app ready.
  - 6.32.1 (`0a887f6a`): app ready 5.38 / 5.33 / 5.34 s, TBT-like 1.04 / 1.08 / 1.09 s.
  - 6.33.0: app ready 5.21 / 5.23 / 5.22 s, TBT-like 0.97 / 1.09 / 1.02 s.
- **Profiles:** both versions spend the same main-thread time before app ready (1.30–1.38 s of throttled samples). The
  largest item in both is the credits page's `getCredits()`, at 415–457 ms. 6.33.0's new code (`ktx2-switch`, the
  preloader's variant lookups) costs about 20 ms there, and with no `variants` in the content it returns early.
  `getExperienceDownload()` takes 74–92 ms in 6.33.0 and 82 ms in 6.32.1.
- **The CPU-bound step:** the gap between the end of `game.config.json` and the request for the plugins chunk is the same
  code in both versions (parse, guard, first state).
  - 170–290 ms in all 17 other runs: 6.32.0 staging, 6.33.0 staging, and both local builds.
  - 6.32.1 staging run 2: 196 ms.
  - 6.32.1 staging runs 1 and 3: **122 and 52 ms**.

  Those two runs also had 2.9 and 1.6 s of long tasks up to scan ready, against 3.1–4.1 s in every other run.

The harness now measures the slowdown of each run ("CPU probe" under Method). The first staging run with it (6.33.0) had
×4.0, app ready 5.43 s and TBT-like 1.06 s to app ready. The largest main-thread cost before app ready is
`getCredits()`: it serialises every entry once per credited file. Making it cheaper (or rendering the credits page only
when it opens) is the next lever for TBT and LCP. That is not part of #302.

## Loading policy

What the reader loads when, as built in 6.32.0 and the fixes after it (#300, epic #305 stage 3; the plan and its reasoning:
`agents/research/300-loading-policy-plan.md`). This page owns the policy (RULES #31); change the table with the code.
The principle: *what the first scan needs starts as soon as it is known; everything else waits for scan ready and then
loads nearest-first; nothing in the background competes with the current scene.* **Differences from the plan:** step 6
(scene groups as loading windows) moved to #480, so the window is still ±2 scenes; step 7 (1024 maps on phones) is built;
the last column of two rows says where the measurement above disagrees with the plan.

| Kind | Trigger (starts when) | Priority | Deferred | Quality by device | Cache / eviction |
|---|---|---|---|---|---|
| **App shell** (`main.js`, CSS, font, config `latest.json` → `game.config.json`) | page load | as before | `files.json` (sizes, the print layout's folder, the impulses' digests) after the first render (`deferFiles`, `loadContentFiles()`): nothing before it reads it | – | HTTP cache + service worker app shell |
| **Plugins** (the experience's modules, three.js with them) | right after the configuration, in parallel with the first render | as before | the first render no longer waits; the rule visits and every AR scene load wait for them (`whenVisitsReady`, `ArBridge`) | – | module cache |
| **AR chunk** (`ar-*.js`, the scene's code; it imports three.js) | scan link: with plugins as soon as the configuration is in, beside them (they bring three.js at the same moment); without plugins at the first render (three.js would be an extra 785 KB against app ready); any other start: the warm-up, in idle time after app ready | as before | – | – | module cache |
| **Tracking engine** (`xr.js`, `xr-tracking.js`) | scan link (`/<experience>/scene…`, read from `location`; the folder is a build constant): `xr.js` when `main.js` runs (measured 2.69 s), `xr-tracking.js` (1.05 MB) at app ready, once `files.json` (requested then) and `game.config.json` are in (`prefetchTrackingEngineAfter`). Any other start: both at app ready, no 1.5 s delay | scan link: default; the idle prefetch: `low` | evaluation (`loadXr8`) stays at the first scan | – | HTTP cache (the prefetch, the script tag and `loadChunk` hit one download); service worker as before. **Measured in 6.32.0:** both files at once took the line from the configuration (config done 3.9 → 5.2 s, see "Why the four misses" (a)) – hence the split |
| **Camera** | the first RUNNING request, beside the scene's assets (before: after them) | – | – | – | one stream (RULES #12); `startCamera()` is one memoised start with a cancel path |
| **Recognition targets**, current scene | the scene's load | default (`Image`) | – | *Original* (printed image) until *Prepared* passed the phone test (MEMORY 2026-11-20), then the 480×640 frames (#306) | the engine holds current + window; beyond it unloaded |
| **Recognition targets**, window | scan ready: the tracker's `prepareTargets()` | default, all at once | – | as above | as above |
| **Textures / images in WebGL** (model maps, texture parameters such as `flipCard.reveal`, image planes, video textures, the sky, the card flight), current scene | first start: at scan ready (held while the engine and the current targets load, `holdFileLoads()` in `file-hold.ts` – texture parameters always, image planes and maps when they take a KTX2 variant, #302); a scene switch: at once | default | the first start's picture and video-texture downloads wait for scan ready; an image plane with a KTX2 variant no longer blocks the first scene (it fills on release) | maps on *auto*: **1024 on a phone** (a touch screen under 600 CSS px, or the browser says mobile; any memory), 2048 on larger screens, 512 when slow or saving data; a size set by hand stays the reader's. Texture parameters and the sky follow the same size through their KTX2 levels (#302a; none without a variant) | GPU: released on scene switch, ref-counted (`assets.ts`, `textures.ts`); HTTP + SW content cache |
| **Images in the HTML interface** (entry pictures, landing, credits) | when shown; **not** by the window preload (decided 2026-12-01 – in 6.32.0 it fetched them: 16 pictures, 2.8 MB over the 20 steps, never opened in the harness, "Why the four misses" (c)); the whole-book download (Info) takes them | low | – | media levels (#331): covers the screen | HTTP + SW content cache |
| **Scene content of the window** (models, images, subtitles – content and Library files, `isPreloadableUrl`; no videos, no entry pictures) | scan ready, per scene, nearest first, one scene at a time (`preloadScenes()`); again on every `ready` | `low` | a newer window stops the older run between scenes, and skips what is cached or still on its way – an older run's download is never awaited (6.32.0 awaited it, (b)); **stops at a byte cap of 6 MB per window** (not reached: 0.37 MB at the first window) | as the textures / media levels | HTTP + SW content cache |
| **Video** | current scene: its element (`preload="auto"`), which streams what it plays; **not** by the window preload (decided 2026-12-01 – 6.32.0 fetched the scenes at distance 1 whole: 2.09 MB, 21 s on Slow 4G, where the element streamed a range, (c)); the whole-book download (Info) takes them | – | – | media levels (#331): ≤ 720p with ≤ 4 GB | the element is released on scene switch with its position (`assets.ts`) |
| **Sound** | the sound engine's chunk only for content with sound (#477); a sound asset with the scene's content | low | first use / streaming of long sounds is #301 | audio levels (#331) | as scene content |
| **Scene groups** | **not built here (#480):** the loading window is the tracker's ±2 scenes; `GROUP_WINDOW_TARGETS` stays 20 until the S22 load test (plan section 3) gives the number | default | – | – | the tracker drops what leaves the window |

What stays as it is: preloading into the browser cache only (RULES #4), the debug overlay's window settings (±n, grow,
the load-test budget, the trial's ±1 override), the media-quality and model-detail settings (an explicit choice always
wins over *auto*), the release of assets on scene switch.

## KTX2 (#302a)

Built in 6.33.0, dormant until content has variants (#302b encodes them; the staging measurement follows then – plan
`agents/research/302-ktx2-plan.md` §5). What the reader does with a configuration's `variants` (schema 7.1): every
WebGL texture – image planes and their levels, texture-set maps, texture parameters, the sky, the card flight's front,
back and reveal, the editor stage's prints – loads its `.ktx2` at the wanted level where there is one (`ktx2-switch.ts`,
`webgl-texture-file.ts`); the tracker and the HTML interface keep the originals; the desktop landing never loads the
transcoder. The transcoder (`assets/basis/`, ≈ 260 KB gzip) and its loader chunk come at the first KTX2 texture, which
the first start holds until scan ready. The debug overlay's *KTX2 Off* gives today's files.

**Encoder settings** (step 0, 2026-12-01, `ktx2-encoder` 0.6.0 on one core, Node 24, staging's files; `KTX2_SETTINGS` in
`shared/api/images.ts`): **ETC1S quality 128**, effort 2, mipmaps, sRGB. Every file gave the same bytes twice and
transcodes with three 0.174's transcoder to ETC1, ETC2, BC1, BC3, BC7, ASTC 4×4 and RGBA32; alpha is kept (a 512² PNG
icon: max alpha error 61 at edges).

| Files | Source (WebP) | ETC1S q 96 | **q 128** | q 160 | Encoding, one core (q 128) |
|---|---|---|---|---|---|
| 8 texture-set maps at 1024 (the phone's size) | 925 KB | 1.10 MB (1.19 ×) | **1.19 MB (1.29 ×)** | 1.41 MB (1.52 ×) | 3.0–7.4 s each, 40 s |
| the same 8 maps at 2048 | 2.71 MB | 3.62 MB (1.34 ×) | **3.85 MB (1.42 ×)** | 4.46 MB (1.65 ×) | 9.7–20 s each, 120 s |
| flip-card picture (`p3-2`, WebP 2048, 836 KB) at 512 / 1024 / 2048 | – | 36 / 109 / 364 KB | **43 / 122 / 400 KB** | 52 / 148 / 492 KB | 1.3 / 4.9 / 20.6 s |
| a 2048 × 1024 sky (no sky on staging: a stand-in), no mipmaps | – | – | 147 KB | – | 5.9 s |

**Text-carrying pictures** (the card's front and back, the stage's prints): side by side at 4× (cover sheet title,
two printed pages), ETC1S 128 keeps the letters; UASTC (RDO λ 1, Zstandard) is sharper only under the zoom and costs
4–8× the bytes (cover 63 → 281 KB, a page 133 → 792 KB at 1024) and 5× the time. So ETC1S for them too; UASTC is not
written. **GLB-embedded maps** of the 20 steps' models: 12, each a 512² base-colour map (no normal, roughness or
emissive maps) – the texture sets replace them, so model files stay originals (decision 6).

**Bytes against the target.** On the maps ETC1S 128 is **1.29 × the WebP at 1024** – above the plan's ≤ 1.10 × (the WebPs
are already small, ≈ 115 KB per 1024 map); the flip card goes from 836 KB (WebP 2048) to 122 KB (KTX2 1024 on a phone).
Both together, the bench's nine files: 1.72 MB → 1.29 MB. Whether the maps keep KTX2 at this cost (GPU an eighth / a
quarter, upload ≈ 50× faster), drop to q 96, or stay WebP on the wire is for the #302b measurement.

**Headless bench** (`npm run perf:textures -- --files <dir>`, Edge, ANGLE / D3D11 on the RTX 2070 SUPER, 4× CPU, median
of 10): every `.ktx2` transcoded to **BC7** (Edge offers S3TC and BPTC; three's loader prefers BC7 there – 1 B per pixel);
`renderer.initTexture()` took 1.4–1.9 ms per 1024 map against 77–118 ms for the decoded WebP, and 2.2 ms against
499 ms for the flip card (2048 WebP vs 1024 KTX2); GPU bytes 12.0 of 64.0 MiB (18.8 %), 28.0 of 80.0 MiB (35 %) with the
GLB-embedded maps. Direction only – the phone gets ETC2 / ASTC and its own driver (the S22 session). `--check` passes:
the parameter's object stays while its KTX2 fills it and draws, a 1024 → 512 → 1024 swap keeps it, a corrupted `.ktx2`
turns it into the original, no WebGL error.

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
