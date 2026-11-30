# #300 – The reader's loading policy: plan (epic #305, stage 3)

Status: **plan, for an independent review**. Nothing here is built yet. Base: `develop` at `a0757815` (6.31.1, stage 1's
baseline merged). Numbers: `docs/performance.md` (staging 6.31.0, headless Edge, Slow 4G, 4× CPU, median of 3).

## Where we start

| Boundary | Today | What holds it |
|---|---|---|
| FCP | 1.46 s | `main.js` + CSS – fine |
| App ready | 7.48 s | `main.ts` awaits `prepareReaderVisits()` → `loadPlugins()` (17 modules + three.js) after the config chain |
| LCP | 8.34 s | follows app ready by 0.6–0.9 s |
| AR "starting" | 8.92 s | the AR chunk, then `changeScene()` awaits the scene's assets before `startTracking()` |
| Scan ready | 24.13 s | `xr.js` + `xr-tracking.js` (1.31 MB) requested only at `ImageTracker.startCamera()` (≈ 8.9 s), 12.4 s on the wire; the 837 KB `flipCard.reveal` shares the line |
| → scan ready | 57 req · 3.47 MB | of it: engine 1.31 MB, flip-card picture 0.84 MB, targets 0.31 MB |
| Window content | +11.9 s after scan ready | `preloadScenes()` waits for every window target first, then one scene at a time, videos included |
| 20 scene steps | 13.81 MB, 3 of 20 found loaded | 2048 model maps (3.95 MB), printed pages as targets (6.5 MB over the run) |

On Slow 4G one megabyte costs about 5 s (1.6 Mbit/s ≈ 200 KB/s). So the policy has two levers: **fewer bytes before the
first scan**, and **no idle line while the reader waits** (start what the first scan needs as soon as it is known).

## 1. The policy per kind

The principle: *what the first scan needs starts as soon as it is known, at high priority; everything else waits for scan
ready and then loads nearest-first; nothing in the background competes with the current scene.*

| Kind | Trigger (starts when) | Priority | Deferred | Quality by device | Cache / eviction |
|---|---|---|---|---|---|
| **App shell** (`main.js`, CSS, font, config `latest.json` → `game.config.json`, `files.json`) | page load | high (as today) | – | – | HTTP cache + service worker app shell (unchanged) |
| **Plugins** (the experience's modules, three.js with them) | right after the configuration, **in parallel with the first render** | normal | the first render no longer waits; the visits (`startReaderVisits()`) and the AR scene's first `load()` wait for them | – | module cache (unchanged) |
| **Tracking engine** (`xr.js`, `xr-tracking.js`) | **scan link** (the address opens scan mode): as soon as the configuration is loaded; **any other start**: at app ready, without today's 1.5 s delay and idle wait | `low` fetch priority (behind the config and the plugins), evaluated only at the first start | evaluation (`loadXr8`) stays at the first scan | – | HTTP cache (prefetch → the script tag hits it); service worker as today |
| **Camera** | the first RUNNING request, **in parallel with the scene's assets** (today after them) | – | – | – | one stream (RULES #12) |
| **Recognition targets**, current scene | the scene's load (as today) | high (needed for scan ready) | – | the experience's path: *Original* (printed image) until *Prepared* passed the phone test (MEMORY 2026-11-20), then the 480×640 frames (#306) | the engine holds current + window; beyond the window unloaded (unchanged) |
| **Recognition targets**, window | scan ready (`ready`), fetched by the tracker itself (`prepareTargets()`), nearest first | normal | the preloader no longer fetches them a second time ahead of the content | as above | as above |
| **Textures / images in WebGL** (model maps, texture parameters such as `flipCard.reveal`, image planes), current scene | **first start: at scan ready** (held while the engine and the current targets load); a scene switch: at once | normal | the first start's picture downloads wait for scan ready | maps: `wantedTextureSize()` – today 2048 on *auto* with > 4 GB; **proposed 1024 on a phone** (open decision 1); a texture parameter has no levels yet (→ #302) | GPU: released on scene switch, ref-counted (`assets.ts`, `textures.ts`, unchanged); HTTP + SW content cache |
| **Images in the HTML interface** (entry pictures, landing, credits) | when shown; window scenes' entry pictures after their assets | low | – | media levels (#331): covers the screen (unchanged) | HTTP + SW content cache |
| **Scene content of the window** (models, images, subtitles) | scan ready, **per scene nearest first** (next, previous, next-but-one …), no wait for all targets first | `low` (as today) | a newer window stops the older run between scenes (unchanged) | as the textures / media levels | HTTP + SW content cache |
| **Video** | current scene: its element (`preload="auto"`, as today); **window: only the nearest scene ahead and behind (±1)**, last in that scene's list | low | ±2 scenes no longer download whole videos | media levels (#331, unchanged): ≤ 720p with ≤ 4 GB | the element is released on scene switch with its position (`assets.ts`, unchanged) |
| **Sound** | the sound engine's chunk only for content with sound (#477, unchanged); a sound asset with the scene's content | low | first use / streaming of long sounds is #301 | audio levels (#331, unchanged) | as scene content |
| **Scene groups** | the current scene's group is the loading window when it fits the budget (`GROUP_WINDOW_TARGETS`), filled up nearest-first to the budget; a scene without a group: the ±2 window as today | normal | a group over the budget is split by order (SCENES.md) | – | the tracker drops what leaves the window (unchanged) |

What stays as it is: preloading into the browser cache only (RULES #4), the whole-book download (Info), the debug
overlay's window settings (±n, grow, load-test budget, the trial's ±1 override), the media-quality and model-detail
settings (an explicit choice always wins over *auto*), the release of assets on scene switch.

## 2. Targets

Measured with `cd scripts && npm run perf:baseline` (3 runs, 20 steps) against staging once the build is deployed,
compared cell by cell with `docs/performance.md`.

| Metric (headless, median of 3) | Today | Target | Why this number |
|---|---|---|---|
| FCP | 1.46 s | ≤ 1.6 s | no regression: nothing new on the first-paint path |
| App ready | 7.48 s | **≤ 4.5 s** | the plugin hop (5.6–7.0 s) leaves the critical path; config is done at 4.1 s, render follows |
| LCP | 8.34 s | ≤ 5.0 s | follows app ready (0.6–0.9 s in every run) |
| `xr.js` request start | 8.9 s | ≤ 4.5 s (scan link) | the prefetch starts when the configuration arrives (≈ 4.1 s) |
| **Scan ready** | 24.13 s | **≤ 15 s** | ≈ 2.7 MB must cross a 200 KB/s line ≈ 13.5 s; with the engine started at ≈ 4 s and the camera in parallel, the line stays busy instead of idle |
| Transfer → scan ready | 3.47 MB (57 req.) | **≤ 2.7 MB**, ≤ 57 req. | minus the 837 KB flip-card picture (after scan ready); the rest is needed |
| TBT-like FCP → app ready | 0.89 s | ≤ 0.9 s | plugin evaluation moves after the first render, not onto it |
| TBT-like FCP → scan ready | 3.53 s | ≤ 3.5 s | the same work, earlier – no more of it |
| First window content request after scan ready | +11.9 s | ≤ +3 s | content no longer waits for all window targets |
| Scene steps found loaded | 3 of 20 | ≥ 10 of 20 | nearest-first, no whole videos for ±2 |
| Bytes of the 20 steps | 13.81 MB | ≤ 13.8 MB; **≤ 11 MB** if decision 1 is yes | 8 maps 3.95 MB at 2048 → ≈ 1.1 MB at 1024 |
| JS heap after 20 steps | 10.95 MB | ≤ 12 MB | no regression (assets still released) |
| WebGL textures / buffers / VAOs | 26 / 10 / 3 | unchanged | the policy must not keep anything on the GPU |

**Headless can confirm** every row above. **Only the phone (S22 session with Tilman) can confirm**: scan ready and first
find on the phone's own network (`--device real`, with and without Slow 4G), the S22 column of `docs/performance.md`,
GPU memory with tracked entities, whether 1024 maps look right in AR (decision 1), whether *Prepared* frames recognise
as well as *Original* (decision 2), and `GROUP_WINDOW_TARGETS` (section 3). The frame rate is #40, not this stage.

## 3. How `GROUP_WINDOW_TARGETS` is measured and chosen

It is the number of targets the engine holds at once (current scene + window). Holding more costs three things:
the time to prepare and extract them, the bytes to fetch them, and – the real limit – recognition: with the whole
experience held, printed pages were no longer found (`prepared-scenes.ts`, the grow mode). Frame rate did not move with
2 → 131 targets (load test 2026-10-27), so it is not the deciding column.

Method (the existing engine load test, `docs/tracking.md` "Load test", no new tooling):
1. S22 Chrome on staging, scan mode, the *Original* path (and *Prepared* again if decision 2 switches it). Two pages:
   a large colour target and a small black-and-white one (the hardest case, MEMORY 2026-11-20).
2. Load test with budgets 0, 5, 10, 20, 40, 80 and *covers 3* (cover / uncover the lens three times per step).
3. Per step read: *Found* (share of frames found while held still), *Lost*, *Re-find* median / max and *Misses*, and
   *Prepare s* + *Extract s*.
4. **Choose the largest budget where**, on both pages: Found ≥ 95 % of step 0's, re-find median ≤ 1.25 × step 0's and
   no miss, and Prepare + Extract of that step ≤ 3 s (a reader turning the page should find the next one ready).
5. Bytes check: budget × the median target size must fit the time between two page turns on Slow 4G
   (Original ≈ 158 KB/target → 20 targets ≈ 3.2 MB ≈ 16 s; Prepared ≈ 40 KB → 20 targets ≈ 0.8 MB ≈ 4 s). If the
   recognition budget is above what the bytes allow on *Original*, the value stays at the recognition budget and the
   bytes are the argument for decision 2.
6. Repeat on an iPhone when one is at hand; the smaller of the two wins. Write the table into `docs/tracking.md` and the
   value into `shared/api/editor.ts` (step 8), replacing the TODO.

Until then the constant stays 20 and the group window (step 6) uses it.

## 4. Build steps

Each step is one worker turn, on one branch `feature/300-loading-policy` merged once into `develop` at the end (one
version bump, RULES #23: MINOR – visible reader behaviour changes). Every step ends with `npx tsc --noEmit` and
`npx vitest run` in the packages it touches. "Local A/B" means: a production build of the client against staging's
content (`VITE_CONTENT_BASE_URL`, `VITE_EXPERIENCE=osct`), `vite preview`, then `npm run perf:baseline -- --runs 1
--scenes 5 --url http://localhost:<port>/osct/scene --out %TEMP%\osct-shots\300-<step>`, before and after – a
direction check, not the target (the targets are measured on staging in step 8). The worker stops the preview afterwards.

| # | Step | Files | Risk | Proof | Visible? | Est. |
|---|---|---|---|---|---|---|
| 1 | **Engine prefetch by trigger.** `prefetchXr8` gets `priority: "low"`; a small pure `engineTrigger(address, loading)` decides *now* (scan link, after the configuration) or *at app ready*; `main.ts` calls it after `loadGameConfiguration()` for a scan link; `ArBridge.scheduleWarmUp` fetches the engine at app ready without the 1.5 s delay (the AR chunk and the current scene keep the idle warm-up). Check the script tag and `loadChunk` hit the prefetched bodies (same URL, CORS mode). | `engine/src/scene/xr8.ts`, `client/src/main.ts`, `client/src/components/ar-bridges/ar-bridge.ts`, `lazy-ar-scene.ts`, tests | low – a second download if the cache misses (watch the `local` row) | unit test of the trigger; local A/B: `xr.js` start ≤ 4.5 s, no second transfer of `xr-tracking.js` | no | 30 |
| 2 | **Camera and engine in parallel with the scene's assets.** On the first RUNNING request the step starts `tracker.startCamera()` (one memoised promise – today a second call before `started` would run it twice) while `changeScene()` awaits the assets; `startTracking()` awaits the same promise, then `loadTargets()`. Errors keep today's path (`startFailed`, `AR_START_FAILED`). | `engine/src/scene/ar-scene.ts`, `engine/src/scene/tracker.ts`, engine tests | medium – the reconcile queue; a scene change during the start | engine test: a slow asset load no longer delays `startCamera`; a failing camera still reports the error once; local A/B: "starting" → scan ready shorter | the camera picture can appear before the scene's content – the scanning indicator shows meanwhile | 40 |
| 3 | **First render without waiting for plugins.** `ReaderApp.connectedCallback()` renders and sets up the state at once; `prepareReaderVisits()` runs alongside and resolves a `visitsReady` promise; `startReaderVisits()` after the plugins as today; `ArBridge` holds its first `arScene.load()` until `visitsReady` (no load without a visit generation). Abort on disconnect as today. | `client/src/main.ts`, `client/src/services/reader-visits.ts`, `client/src/components/ar-bridges/ar-bridge.ts`, client tests | medium – anything rendered before the plugins that a plugin feeds (a plugin's `ui`, rule variables in texts) must cope with "not yet" | client test: the app renders before a never-resolving plugin import; the AR load waits for it; local A/B: app ready ≈ config done + render | the reader's pages appear ≈ 3 s earlier; the scan view waits for the plugins as before | 40 |
| 4 | **The first start's pictures wait for scan ready.** `textures.ts` gets a hold (`holdFileLoads()` / release): while held, `useFile` queues the request and gives the texture its image when released. `ArScene` holds from the first `changeScene()` until the first `ready`, never on later switches. Covers texture parameters (the 837 KB `flipCard.reveal`). | `engine/src/scene/textures.ts`, `engine/src/scene/ar-scene.ts`, engine tests | low–medium – a plugin that reads `texture.image` at creation must get the image later (as with any async load today) | engine test: no request while held, one on release, disposed-while-held never fetched; local A/B: transfer → scan ready −0.8 MB | a picture shown at the very first find may appear a moment later | 30 |
| 5 | **Window preload nearest-first.** `preloadScenes()` drops the up-front fetch of all window targets (the tracker fetches them in `prepareTargets()`), loads each scene's content in distance order, and adds videos only for scenes at distance 1 (counted like `getPreparedWindow`, scenes with targets). `preloadScene()` (warm-up) and the whole-book download stay as they are. | `client/src/services/PreloaderService.ts`, its tests | low | unit tests on the order and the video rule; local A/B: first window content ≤ +3 s | no | 35 |
| 6 | **Groups as loading windows.** `getPreparedWindow()` takes the current scene's group: every scene of the group with targets first (nearest first) while their targets fit `GROUP_WINDOW_TARGETS` minus the current scene's, then the nearest other scenes up to the ±range as today; a group over the budget is cut by order. Without groups the result is today's. The engine reads the constant from `shared/api/editor.ts` (no contract change; `shared/api/` is outside the schema lock). The debug overlay's settings still override (grow, ±n chosen by hand, the load test's budget, the trial's ±1). | `engine/src/utils/prepared-scenes.ts`, `engine/src/content/game-config.ts` (group lookup if missing), engine tests, `docs/tracking.md` | medium – the window decides which pages switch by themselves | engine tests: group fits, group too big, no group = today's, overrides win | yes: a page of the same group switches the scene by itself even beyond ±2 | 40 |
| 7 | **Texture size on *auto* for phones** – only if decision 1 is yes. `wantedTextureSize()` on *auto*: 1024 on a phone (coarse pointer / mobile, any memory), 2048 on larger screens; slow / data-saving 512 as today; a size set by hand (2048, 4096) stays the reader's choice. The preloader and the AR scene already call the same function. | `engine/src/scene/texture-size.ts`, `client/src/services/GraphicsService.ts` (the hint), tests, `docs/` settings text | low | unit tests per device class; local A/B: steps' bytes −2.8 MB | yes: model maps at half resolution on phones on *auto* | 30 |
| 8 | **Measure, write the policy down, set the window.** Merge `origin/develop`, bump, CHANGELOG; after the deploy `npm run perf:baseline` on staging (3 runs): an "After #300" column in `docs/performance.md`, the policy table of section 1 as `docs/performance.md` "Loading policy" (the doc owner for performance, RULES #31), targets met or not. After the S22 session: the S22 column and `GROUP_WINDOW_TARGETS` from section 3 (a one-line follow-up commit if the session comes later). | `docs/performance.md`, `docs/tracking.md`, `docs/CHANGELOG.md`, version files, `shared/api/editor.ts` | low | the table itself; every target row marked met / missed | – | 45 |

**Total: 290 min (4 h 50 m)**, 260 min without step 7. Not counted: the phone session with Tilman (≈ 45 min: S22 column,
load test of section 3, the *Prepared* test of decision 2, a look at 1024 maps) and the independent build review.

Order: 1 → 2 → 4 are the scan-ready chain and go first; 3 is independent; 5 → 6 build on each other; 7 waits for
decision 1; 8 last. If the stage must shrink, drop 6 (the group window) to its own ticket first – it changes behaviour
and needs the phone value anyway.

**Contract changes: none.** No content schema change, no API change. `GROUP_WINDOW_TARGETS` lives in `shared/api/`
(not part of the schema lock). The *Prepared* switch (decision 2) is existing content data (`experience.recognition`,
schema 4.2) set in the editor, not code.

## 5. What this stage does not do

| Left to | What | Why not here |
|---|---|---|
| #302 KTX2 | GPU-compressed textures, and **levels for texture parameters** (the flip card's picture has one uploaded size: 2048, 837 KB) | #302 must give the card flip's picture a KTX2 variant per texture quality anyway; adding levels there is one contract change instead of two |
| #303 AVIF | the HTML interface's pictures in AVIF | format, not timing |
| #301 sound codec | compressed sounds, decode on first use, streaming long ones | the sound engine's chunk is already lazy (#477); files are 0 B in today's run |
| #40 frame rate (+ #86) | base frame rate on the S22 | needs the phone; loading does not change it |
| #304 release step | re-encoding the catalog, making missing recognition frames on the book | the bulk run; this stage uses what exists |
| #278 font | the 196 KB variable font on the first-paint path | its own ticket |
| (small, noted only) | `files.json` (45 KB) fetched with the configuration although only the download page and sound impulses read it; `game.config.json` 1.0 MB decoded parsed before anything renders | ≈ 0.2 s each; after this stage's numbers show whether they matter |

## 6. Open decisions for Tilman

1. **On *auto*, should a phone load model maps at 1024 instead of 2048?** An S22 has 8 GB, so today it takes 2048 (eight
   maps 3.95 MB over 20 scenes); 1024 would be ≈ 1.1 MB and a quarter of the GPU memory, at half the resolution on a
   card-sized object in AR. Model detail set by hand to 2048 or 4096 still gets that size. **Recommendation: yes** (step 7), checked by eye on the
   S22 in the same session; if it looks worse, step 7 is reverted.
2. **Switch the book to *Prepared* recognition after the phone test?** Targets are the printed pages today (6.5 MB over
   the run, ≈ 158 KB each); the 480×640 frames are ≈ 40 KB. Your rule (2026-11-20): no frames on the book's targets
   without a test run on the S22 and an iPhone. **Recommendation: run that test in the same S22 session** (the steps in
   `docs/tracking.md` "Comparing Original and Prepared"); if it passes, `osct targets prepare` on staging's `osct`
   (dry run first), then the experience's switch to *Prepared*. No code in this stage.
3. **Do the scene groups become loading windows now (step 6), or after the phone value?** **Recommendation: now**, with
   20 until the load test gives the number – without groups nothing changes, and the value is a one-line change.

## 7. Size

| Step | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | Total |
|---|---|---|---|---|---|---|---|---|---|
| Minutes | 30 | 40 | 40 | 30 | 35 | 40 | 30 | 45 | **290** (4 h 50 m) |

Compared with the calibrated 5 h 30 m for the whole stage: 40 min left for this plan, its review and the build review's
fixes – tight. Dropping step 6 to its own ticket gives 250 min.
