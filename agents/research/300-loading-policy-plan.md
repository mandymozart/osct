# #300 – The reader's loading policy: plan (epic #305, stage 3)

Status: **plan, revised after the independent review (FIX)** – the changes per item are in "Review fixes" at the end.
**Decided 2026-11-30 (Tilman):** decision 1 yes → step 7 is built; decision 3 → step 6 (groups) **moved to #480**.
Decision 2 waits for the S22 session.
Nothing here is built yet. Base: `develop` at `a0757815` (6.31.1, stage 1's baseline merged). Numbers:
`docs/performance.md` (staging 6.31.0, headless Edge, Slow 4G, 4× CPU, median of 3) and the stored runs
(`%TEMP%\osct-shots\305-baseline\run-{1,2,3}.json`).

## Where we start

| Boundary | Today | What holds it |
|---|---|---|
| FCP | 1.46 s | `main.js` + CSS – fine |
| App ready | 7.48 s | `main.ts` awaits `prepareReaderVisits()` → `loadPlugins()` (17 modules + three.js) after the config chain (config done 4.1 s) |
| LCP | 8.34 s | follows app ready by 0.6–0.9 s |
| AR "starting" | 8.92 s | the AR chunk, then `changeScene()` awaits the scene's assets before `startTracking()` |
| Scan ready | 24.13 s | `xr.js` + `xr-tracking.js` (1.31 MB) requested at ≈ 8.9–9.0 s (the warm-up's prefetch and `loadXr8` together), done 21.29 s (run 3); then ≈ 2.8 s of engine evaluation, WASM, camera and target extraction |
| → scan ready | 57 req · 3.47 MB | of it: engine 1.31 MB, flip-card picture 0.84 MB, current targets 0.31 MB |
| Window content | first content request +11.7 / +11.9 / +11.7 s after scan ready | **not the preloader** – see "Root cause of +11.9 s" |
| 20 scene steps | 13.81 MB | 2048 model maps (3.95 MB), printed pages as targets (6.5 MB over the run) |

On Slow 4G one megabyte costs about 5 s (1.6 Mbit/s ≈ 200 KB/s). Two levers: **fewer bytes before the first scan**, and
**no idle line** while the reader waits.

### Root cause of "+11.9 s" (from the stored runs)

Read from `run-1..3.json` (`requests`, `resourceType`, start / end relative to navigation):
- The window's five targets are requested 0 s after scan ready as `Image` requests – the tracker's own
  `makeImageTarget()` loads – and are done at **+3.8 / +3.9 / +3.9 s**. Then the line is **idle for ≈ 8 s**.
- The first content request after that (+11.7 / +11.9 / +11.7 s) is a `Fetch` of `…/ba7c9f19…/v1.glb`, a model of
  `s4-5`: it is the **harness's first scene step** (10 s window, then the scan-ready snapshot, then `switchScene("s4-5")`),
  loaded by the AR scene, not preloaded. Step 1 then moves 1.25 MB in 11 requests.
- **`PreloaderService` issued no request in any run.** There is no `Fetch` request of kind `target` in any of the three
  runs, although the warm-up (`ArBridge.scheduleWarmUp` → `preloadScene()`, it ran: its `prefetchXr8` `Fetch` of `xr.js`
  is at 8.98 s) and the `ready` event (`preloadScenes()`) both call it. Why is not visible in the stored data (no
  console line was kept) – step 5 starts by finding it.
- Even when it runs, **`getSceneContent()` drops Library files**: it filters with `isContentUrl()`, which accepts only
  `/assets/content/…`; 24 of the run's 32 model / image / video requests are Library URLs (`/assets/osct/<id>/v1.*`).
  The same filter feeds the whole-book download (`getExperienceContent()`), so Info's "download everything" misses them
  too.

So finding 5 is not "the window is slow", it is "the window preloads nothing". The 3 of 20 steps that found their
content loaded were scenes sharing files with an earlier one.

## 1. The policy per kind

The principle: *what the first scan needs starts as soon as it is known; everything else waits for scan ready and then
loads nearest-first; nothing in the background competes with the current scene.*

| Kind | Trigger (starts when) | Priority | Deferred | Quality by device | Cache / eviction |
|---|---|---|---|---|---|
| **App shell** (`main.js`, CSS, font, config `latest.json` → `game.config.json`, `files.json`) | page load | as today | – | – | HTTP cache + service worker app shell (unchanged) |
| **Plugins** (the experience's modules, three.js with them) | right after the configuration, **in parallel with the first render** | as today | the first render no longer waits; the visits (`startReaderVisits()`) and every AR `load()` wait for them | – | module cache (unchanged) |
| **Tracking engine** (`xr.js`, `xr-tracking.js`) | **scan link** (the address opens scan mode, read from `location` – no configuration needed, the engine's folder is a build constant): **when `main.js` runs** (≈ 2.6 s, the line is idle until 4.1 s apart from the small config); **any other start**: at app ready, without today's 1.5 s delay and idle wait | scan link: **default** (it is the critical path); idle prefetch: `low` | evaluation (`loadXr8`) stays at the first scan | – | HTTP cache (prefetch → the script tag and `loadChunk` hit it); service worker as today |
| **Camera** | the first RUNNING request, **in parallel with the scene's assets** (today after them) | – | – | – | one stream (RULES #12) |
| **Recognition targets**, current scene | the scene's load (as today) | default (`Image`) | – | the experience's path: *Original* (printed image) until *Prepared* passed the phone test (MEMORY 2026-11-20), then the 480×640 frames (#306) | the engine holds current + window; beyond the window unloaded (unchanged) |
| **Recognition targets**, window | scan ready: the tracker's `prepareTargets()` loads them (as today – in the stored runs these `Image` loads were the only downloads of them) | default, all at once (`Promise.all`) | – | as above | as above |
| **Textures / images in WebGL** (model maps, texture parameters such as `flipCard.reveal`, image planes, video textures), current scene | **first start: at scan ready** (held while the engine and the current targets load); a scene switch: at once | default | the first start's picture and video-texture downloads wait for scan ready | maps: `wantedTextureSize()` – today 2048 on *auto* with > 4 GB; **proposed 1024 on a phone** (decision 1); a texture parameter has no levels yet (→ #302) | GPU: released on scene switch, ref-counted (`assets.ts`, `textures.ts`, unchanged); HTTP + SW content cache |
| **Images in the HTML interface** (entry pictures, landing, credits) | when shown; ~~window scenes' entry pictures after their assets~~ **not by the window preload** (decided 2026-12-01; the whole-book download keeps them) | low | – | media levels (#331): covers the screen (unchanged) | HTTP + SW content cache |
| **Scene content of the window** (models, images, subtitles – **content and Library files**; no videos, no entry pictures – 2026-12-01) | scan ready, **per scene, nearest first** | `low` (as today) | a newer window stops the older run between scenes (unchanged); **stops at a byte cap of 6 MB per window** (≈ 30 s of Slow 4G) | as the textures / media levels | HTTP + SW content cache |
| **Video** | current scene: its element (`preload="auto"`, as today); ~~window: only the nearest scene ahead and behind (±1), last in that scene's list, inside the byte cap~~ **window: none** (decided 2026-12-01: the preloader fetched a video whole where the element streams a range; the whole-book download keeps them) | low | the window downloads no videos | media levels (#331, unchanged): ≤ 720p with ≤ 4 GB | the element is released on scene switch with its position (`assets.ts`, unchanged) |
| **Sound** | the sound engine's chunk only for content with sound (#477, unchanged); a sound asset with the scene's content | low | first use / streaming of long sounds is #301 | audio levels (#331, unchanged) | as scene content |
| **Scene groups** | the current scene's group is the loading window when its other scenes' targets fit `GROUP_WINDOW_TARGETS`, filled up nearest-first to that number; a scene without a group: the ±2 window as today | default | a group over the budget is cut by order (SCENES.md) | – | the tracker drops what leaves the window (unchanged) |

**`GROUP_WINDOW_TARGETS` – its unit:** the targets the engine holds **besides the current scene's**, the same unit as
the load test's budget (`getTargetBudget()`, "other scenes' targets"). The current scene (≤ 10, RULES #3) comes on top.

What stays as it is: preloading into the browser cache only (RULES #4), the debug overlay's window settings (±n, grow,
the load-test budget, the trial's ±1 override), the media-quality and model-detail settings (an explicit choice always
wins over *auto*), the release of assets on scene switch.

## 2. Targets

Measured with `cd scripts && npm run perf:baseline` (3 runs, 20 steps, the scan link `/osct/scene`) against staging
after the deploy (step 8b), compared cell by cell with `docs/performance.md`. Three rows need fields the script does not
emit yet; **step 0 adds them** (marked †). Until step 0 has landed, headless cannot confirm those three.

| Metric (headless, median of 3, scan link) | Today | Target | Why this number |
|---|---|---|---|
| FCP | 1.46 s | ≤ 1.6 s | no regression: nothing new before the first paint (the engine fetch starts after `main.js` ran) |
| App ready | 7.48 s | **≤ 5.5 s** | config done 4.1 s; on a scan link the engine (default priority) now shares the line with the config files (≈ 150 KB) → ≈ +0.5 s; render ≈ 0.5 s; plugin evaluation shares the main thread at 4× CPU. A start without a scan link (not measured by the harness) should reach ≈ 5.0 s |
| LCP | 8.34 s | **≤ 6.3 s** | app ready + 0.6–0.9 s, as in every stored run |
| † `xr.js` request start | 8.98 s | **≤ 3.0 s** | requested when `main.js` runs (done 2.6 s) |
| **Scan ready** | 24.13 s | **≤ 18 s** | ≈ 2.4 MB still to cross the line after 2.6 s at 200 KB/s ≈ 12 s → wire done ≈ 14.6 s, plus the ≈ 2.8 s tail after the engine (evaluation, WASM, camera, extraction) that cannot overlap the engine's own download ≈ 17.4 s |
| Transfer → scan ready | 3.47 MB (57 req.) | **≤ 2.7 MB**, ≤ 57 req. | minus the 837 KB flip-card picture (held to scan ready); everything else is needed |
| TBT-like FCP → app ready | 0.89 s | ≤ 1.0 s | plugin evaluation may now land before app ready on the main thread – no more than its own ≈ 0.1 s |
| TBT-like FCP → scan ready | 3.53 s | ≤ 3.5 s | the same work, earlier – no more of it |
| † First window content request (before the first harness step) | none (the preloader requested nothing) | **≤ +4 s** after scan ready | after the window's targets (+3.9 s); a content request from the preloader before the harness's first `switchScene` |
| † Steps found loaded, among the steps with content | 0 of 11 (rescored; first counted 3 of 20 by hand, then 9 of 20 with the scenes without content) | **≥ 6 of 11** (more than half of the steps with content) | *found loaded* = a step during which no `model`, `image`, `video` or `audio` request moved bytes (transfer > 0); targets are excluded (the new window's targets load by design). Counted only over `stepsWithContent` – steps whose scene has content of its own; a scene without content would count as found loaded by definition (corrected 2026-11-30) |
| Bytes of the 20 steps | 13.81 MB | ≤ 13.8 MB; **≤ 11.5 MB** if decision 1 is yes | 8 maps 3.95 MB at 2048 → ≈ 1.1 MB at 1024 (−2.85 MB) with ≈ 0.5 MB margin. The preloader may move bytes from the steps into the window – compared as window + steps together |
| Target transfer over the run | 6.50 MB (41 req.) | ≤ 6.5 MB; **≤ 2.0 MB** if decision 2 switches to *Prepared* | 41 frames × ≈ 40 KB ≈ 1.6 MB; headless measures it once the frames exist on staging |
| JS heap after 20 steps | 10.95 MB | ≤ 12 MB | no regression (assets still released) |
| WebGL textures / buffers / VAOs | 26 / 10 / 3 | unchanged | nothing new may stay on the GPU |

**Headless can confirm** every row above once step 0 has landed. **Only the phone (S22 session with Tilman) can confirm**:
scan ready and first find on the phone's own network (`--device real`, with and without Slow 4G), the S22 column of
`docs/performance.md`, GPU memory with tracked entities, whether 1024 maps look right in AR (decision 1), whether
*Prepared* frames recognise as well as *Original* (decision 2), and `GROUP_WINDOW_TARGETS` (section 3). The frame rate
is #40, not this stage.

## 3. How `GROUP_WINDOW_TARGETS` is measured and chosen

Unit: other scenes' targets held besides the current scene's (section 1). Holding more costs preparation and extraction
time, bytes, and – the real limit – recognition: with the whole experience held, printed pages were no longer found
(`prepared-scenes.ts`, grow mode). Frame rate did not move with 2 → 131 targets (load test 2026-10-27), so it is not the
deciding column.

Method (the existing engine load test, `docs/tracking.md` "Load test" – its budget is the same unit, no new tooling):
1. S22 Chrome on staging, scan mode, the *Original* path (and *Prepared* again if decision 2 switches it). Two pages: a
   large colour target and a small black-and-white one (the hardest case, MEMORY 2026-11-20).
2. Load test with budgets 0, 5, 10, 20, 40, 80 and *covers 3*.
3. Per step read: *Found*, *Lost*, *Re-find* median / max, *Misses*, *Prepare s* + *Extract s*.
4. **Candidate** = the largest budget where, on both pages: Found ≥ 95 % of step 0's, re-find median ≤ 1.25 × step 0's
   and no miss, Prepare + Extract of that step ≤ 3 s.
5. **Noise check:** the thresholds come from one phone and one pass. Run the load test **twice more** with only step 0,
   the candidate and the next budget up. The candidate holds if it passes in all three passes; otherwise take the next
   budget down and check it the same way. Note the spread of Found and re-find between passes in the table.
6. Bytes check: budget × the median target size against Slow 4G (Original ≈ 158 KB → 20 targets ≈ 3.2 MB ≈ 16 s;
   Prepared ≈ 40 KB → 0.8 MB ≈ 4 s). If recognition allows more than the bytes do on *Original*, the value stays at the
   recognition budget and the bytes are the argument for decision 2.
7. Repeat on an iPhone when one is at hand; the smaller value wins. The table goes into `docs/tracking.md`, the value
   into the constant (step 8b).

Until then the constant stays 20.

## 4. Build steps

One branch `feature/300-loading-policy`, merged once into `develop` (step 8a) with one version bump (RULES #23: MINOR –
visible reader behaviour changes). Every step ends with `npx tsc --noEmit` and `npx vitest run` in the packages it
touches (`editor/` too when engine code the stage uses changed).

**Before the merge the only performance proof is the local A/B**: a production build of the client against staging's
content (`VITE_CONTENT_BASE_URL`, `VITE_EXPERIENCE=osct`), `vite preview`, then `npm run perf:baseline -- --runs 1
--scenes 5 --url http://localhost:<port>/osct/scene --out %TEMP%\osct-shots\300-<step>`, before and after the step – a
direction check, not the target. The worker stops the preview afterwards (ORCHESTRATION: no stray servers). If the CDN
refuses `localhost` (CORS), the A/B falls back to unit tests, and the numbers wait for 8b. The targets of section 2 are
measured on staging in step 8b, after the merge deploys `develop`.

| # | Step | Files | Risk | Proof | Visible? | Est. |
|---|---|---|---|---|---|---|
| 0 | **The harness emits the missing fields.** `summarize()` gets `xrJsStart` (first request of `/assets/xr8/xr.js`), `firstWindowContent` (first `model` / `image` / `video` / `audio` request after scan ready that started before the first scene step, relative to scan ready; null when none), `stepsFoundLoaded` (steps without such a request moving bytes – the definition of section 2); `steps[]` records each step's start time. `--rescore` computes them from the stored runs (expect `xrJsStart` 8.98 s, `firstWindowContent` null, `stepsFoundLoaded` 3). | `scripts/perf/baseline.ts`, `scripts/perf/kinds.ts`, `scripts/test/perf-kinds.test.ts`, `docs/performance.md` (method) | low | unit tests of the pure helpers; `--rescore` on the stored runs gives the values above | no | 35 |
| 1 | **Engine fetch by trigger.** The engine's folder and file list and `prefetchXr8` move out of the AR chunk into a three-free module (`engine/src/scene/xr8-files.ts`: `XR8_FILES`, `prefetchXr8(base, priority)`; `xr8.ts` imports three and `client/src/components/ar-bridges/ar/index.ts` holds `XR8_BASE` today, so `main.ts` could not call them without loading three.js). The reader's base (`${BASE_URL}assets/xr8/`) goes to a small client module next to `lazy-ar-scene.ts`. A pure `isScanLink(location)` (the same rule `LinkService.openIncomingLink` uses to open scan mode) decides: scan link → fetch at default priority when `main.js` runs; else → `low` at app ready, without the 1.5 s delay (the AR chunk and the current scene keep the idle warm-up). Check that the script tag and `loadChunk` hit the prefetched bodies (same URL, CORS mode) and that the warm-up does not fetch them a third time. Known risk: a reader who taps Scan while the idle `low` prefetch is in flight waits on it at low priority – acceptable, the line has nothing else to do then. | `engine/src/scene/xr8-files.ts` (new), `engine/src/scene/xr8.ts`, `client/src/main.ts`, `client/src/components/ar-bridges/ar/index.ts`, `lazy-ar-scene.ts`, `ar-bridge.ts`, a client util for `isScanLink`, tests | low – a second download if the cache misses (watch the `local` row) | unit tests of `isScanLink` and the trigger; `main.ts`' static imports contain no three.js (build check: the entry chunk does not import the AR chunk); local A/B: `xrJsStart` ≤ 3 s, no second transfer of `xr-tracking.js` | no | 45 |
| 2 | **Camera and engine in parallel with the scene's assets.** On the first RUNNING request `ArScene` starts `tracker.startCamera()` while `changeScene()` awaits the assets; `startTracking()` awaits the same promise, then `loadTargets()`. `ImageTracker.startCamera()` becomes one memoised promise with a **cancel path**: `stop()` (and a pause before `started`) during an in-flight start marks it cancelled; after `await started` it stops the engine and rejects with a cancel error instead of setting `started = true`; the scene treats that as "stopped", not `AR_START_FAILED`. Errors keep today's path (`startFailed`). | `engine/src/scene/ar-scene.ts`, `engine/src/scene/tracker.ts`, engine tests; the editor's stage (`editor/src/lib/stage/mock-tracker.ts`, `MockTracker.startCamera`) – its test run | medium – the reconcile queue; a scene change or stop during the start | engine tests: a slow asset load no longer delays `startCamera`; stop during start leaves `started` false and no running engine; a failing camera reports the error once; the editor stage's tests pass; local A/B: "starting" → scan ready shorter | the camera picture can appear before the scene's content – the scanning indicator shows meanwhile | 60 |
| 3 | **First render without waiting for plugins.** `ReaderApp.connectedCallback()` renders and runs `setupGameState()` at once; `prepareReaderVisits()` runs alongside and resolves a `visitsReady` promise; `startReaderVisits()` after the plugins as today (it calls `enter(currentScene)` once). **`ArBridge` holds every `arScene.load()` until `visitsReady`, remembering only the latest scene, then replays that one with its visit's generation** – today a load before the visit exists goes out without a generation and `changeScene()` drops it (`staleVisit()` with `visits && !visit`), and nothing replays it. Audit of what now runs before the plugins registered (each gets a test or a note): `setupGameState()` → `LinkService.openIncomingLink` / router / `switchScene` (scene changes before visits are only recorded, replayed by the hold); `sceneVariables()` in `entry-page.ts` (already null until the AR chunk – entry texts with `{…}` show their fallback, as today before the first scan); `reader-sound.ts` (`readerVisits.current` null – no scene sound until visits start); rule `goto` (`setNavigator` is set in `startReaderVisits()`, rules do not run before it). The plugin API's `ui` is not used by the reader (no reader import). | `client/src/main.ts`, `client/src/services/reader-visits.ts`, `client/src/components/ar-bridges/ar-bridge.ts`, client tests | medium – the order of startup | client tests: the app renders before a never-resolving plugin import; no AR load leaves before `visitsReady`; a scene switched twice before it replays only the last, with its generation; local A/B: app ready ≈ config done + render | the reader's pages appear ≈ 2–3 s earlier; the scan view waits for the plugins as before | 60 |
| 4 | **The first start's pictures wait for scan ready.** `textures.ts` gets a hold (`holdFileLoads()` → release function): while held, `useFile` creates the texture without a source and queues the file; on release the queue starts. Images: the `TextureLoader` request starts on release. **Video file textures**: the element is created without `src`; `src` is set on release (today `loadFile` sets it at creation). Disposed while held: never fetched, no `src`. `ArScene` holds **only in the reader** (an option; the editor's stage never holds) from the first `changeScene()` until the first of: `ready`, `startFailed`, teardown / dispose – never on later switches. Covers texture parameters (the 837 KB `flipCard.reveal`). | `engine/src/scene/textures.ts`, `engine/src/scene/ar-scene.ts`, engine tests; the editor stage's test run | low–medium – a plugin that reads `texture.image` at creation gets it later (as with any async load today) | engine tests: no request while held, one on release, disposed-while-held never fetched, a video's `src` only after release, release on `startFailed` and on teardown; editor stage tests pass; local A/B: transfer → scan ready −0.8 MB | a picture shown at the very first find may appear a moment later | 40 |
| 5 | **Make the window preload work, nearest-first.** (a) First find why `PreloaderService` requested nothing in the stored runs: one local `--runs 1` with a console line per `preload()` / `preloadScenes()` call (kept by the harness's console capture), fix the cause, and add a test that pins it. (b) `getSceneContent()` takes Library files (`/assets/<experience>/…` of the app's origin) besides `/assets/content/…` – the same filter feeds the whole-book download, which then includes them. (c) `preloadScenes()` no longer fetches all window targets up front: the tracker's `prepareTargets()` loads them anyway (in the stored runs its `Image` loads were the only downloads; dropping the preloader's copy saves no bytes, it only stops the content from waiting for the slowest target). It loads each scene's content in distance order, videos only at distance 1 (counted like `getPreparedWindow`, scenes with targets), and stops at **6 MB per window** (sizes from `files.json` where known, else the bytes as they arrive). `preloadScene()` (warm-up) unchanged. | `client/src/services/PreloaderService.ts`, `engine/src/content/game-config.ts` (a `isPreloadableUrl` next to `isContentUrl`), tests | medium – (a) is unknown until found | unit tests on order, the video rule, the byte cap, Library URLs; local A/B: `firstWindowContent` ≤ +4 s, `stepsFoundLoaded` up | the whole-book download (Info) gets bigger: it now counts Library files | 60 |
| 6 | ~~**Groups as loading windows.**~~ **Moved to #480** (decision 3, 2026-11-30) – kept here as that ticket's starting point. `GROUP_WINDOW_TARGETS` moves to the engine (`engine/src/utils/prepared-scenes.ts` – `shared/api/` is for the instance API, and the engine must not import `@shared/api/editor`; `shared/` proper is the locked contract), the editor imports it from there. `getPreparedWindow()`: the current scene's group's other scenes with targets first (nearest first) while their targets fit the constant, then the nearest other scenes up to the ±range; a group over the budget is cut by order. Without groups the result is today's. The preloader's byte cap of step 5 bounds a large group's content. The debug overlay's settings still win when stored on the device (grow, ±n, the load test's budget, the trial's ±1). The editor's warning uses the same unit: a group warns when its targets minus its largest scene's exceed the constant (`scene-strip.ts` `runCounts`, `GroupView.svelte`, `SceneCards.svelte`). | `engine/src/utils/prepared-scenes.ts`, `engine/src/content/game-config.ts` (group lookup if missing), `shared/api/editor.ts` (constant removed), `editor/src/lib/scene-strip.ts`, `GroupView.svelte`, `SceneCards.svelte`, tests, `docs/tracking.md` | medium – the window decides which pages switch by themselves | engine tests: group fits, too big, no group = today's, overrides win; editor test of `runCounts` with the new unit | **reader**: a page of the same group switches the scene by itself beyond ±2. **editor**: the group warning's threshold changes (other scenes' targets) | 50 |
| 7 | **Texture size on *auto* for phones** – only if decision 1 is yes. `wantedTextureSize()` on *auto*: 1024 on a phone (coarse pointer / mobile, any memory), 2048 on larger screens; slow / data-saving 512 as today; a size set by hand (2048, 4096) stays the reader's choice. The preloader and the AR scene already call the same function. | `engine/src/scene/texture-size.ts`, `client/src/services/GraphicsService.ts` (the hint), tests, the settings text | low | unit tests per device class; local A/B: steps' bytes −2.8 MB | yes: model maps at half resolution on phones on *auto* | 30 |
| 8a | **Merge.** Merge `origin/develop`, the version bump (MINOR), CHANGELOG entry, CI green, merge into `develop` → staging deploys. | version files, `docs/CHANGELOG.md` | low | CI; `/api/health` shows the version | – | 20 |
| 8b | **Measure and write it down** – docs only, no bump. `npm run perf:baseline` on staging (3 runs): an "After #300" column in `docs/performance.md`, every target row marked met / missed, the policy table of section 1 as `docs/performance.md` "Loading policy" (the doc owner for performance, RULES #31). After the S22 session: the S22 column, the load-test table in `docs/tracking.md`, and `GROUP_WINDOW_TARGETS` (that last one is a code line in the engine → it rides with the next shipped change, or its own PATCH). | `docs/performance.md`, `docs/tracking.md` | low | the table itself | – | 45 |

**Total: 445 min (7 h 25 m)**; 415 min without step 7. Not counted: the S22 session with Tilman (≈ 60 min: S22 column,
load test with its two repeats, the *Prepared* test of decision 2, a look at 1024 maps) and the independent build review.

Order: 0 first (it measures the rest); 1 → 2 → 4 are the scan-ready chain; 3 is independent; 5 → 6 build on each other;
7 waits for decision 1; 8a, then 8b.

**This is over the calibrated 5 h 30 m.** Ways to fit: move step 6 (groups, 50 min – it changes behaviour in reader and
editor and needs the phone value anyway) to its own ticket → 395 min; also step 7 if decision 1 is open → 365 min. The
rest is the scan-ready chain and the preloader that today does nothing – recommended to keep together.

**Contract changes: none.** No content schema change, no API change. `GROUP_WINDOW_TARGETS` leaves `shared/api/` (the
instance API, outside the schema lock) for the engine. The *Prepared* switch (decision 2) is existing content data
(`experience.recognition`, schema 4.2) set in the editor.

## 5. What this stage does not do

| Left to | What | Why not here |
|---|---|---|
| #302 KTX2 | GPU-compressed textures, and **levels for texture parameters** (the flip card's picture has one uploaded size: 2048, 837 KB) | #302 must give the card flip's picture a KTX2 variant per texture quality anyway; adding levels there is one contract change instead of two |
| #303 AVIF | the HTML interface's pictures in AVIF | format, not timing |
| #301 sound codec | compressed sounds, decode on first use, streaming long ones | the sound engine's chunk is already lazy (#477); 0 B of audio in today's run |
| #40 frame rate (+ #86) | base frame rate on the S22 | needs the phone; loading does not change it |
| #304 release step | re-encoding the catalog, making missing recognition frames on the book | the bulk run; this stage uses what exists |
| #278 font | the 196 KB variable font on the first-paint path | its own ticket |
| (small, noted only) | `files.json` (45 KB) fetched with the configuration although only the download page, the preloader's byte cap and sound impulses read it; `game.config.json` 1.0 MB decoded parsed before anything renders | ≈ 0.2 s each; this stage's numbers show whether they matter |

## 6. Open decisions for Tilman

1. **Decided 2026-11-30: yes** (step 7 built). **On *auto*, should a phone load model maps at 1024 instead of 2048?** An S22 has 8 GB, so today it takes 2048 (eight
   maps 3.95 MB over 20 scenes); 1024 would be ≈ 1.1 MB and a quarter of the GPU memory, at half the resolution on a
   card-sized object in AR. Model detail set by hand to 2048 or 4096 still gets that size. **Recommendation: yes**
   (step 7), checked by eye on the S22; if it looks worse, step 7 is reverted.
2. **Switch the book to *Prepared* recognition after the phone test?** Targets are the printed pages today (6.5 MB over
   the run, ≈ 158 KB each); the 480×640 frames are ≈ 40 KB. Your rule (2026-11-20): no frames on the book's targets
   without a test run on the S22 and an iPhone. **Recommendation: run that test in the same S22 session**
   (`docs/tracking.md` "Comparing Original and Prepared"); if it passes, `osct targets prepare` on staging's `osct`
   (dry run first), then the experience's switch to *Prepared*. No code in this stage.
3. **Decided 2026-11-30: own ticket, #480.** **Do the scene groups become loading windows in this stage (step 6), or in their own ticket after the phone value?**
   **Recommendation: own ticket** if the stage must fit 5 h 30 m; otherwise now, with 20 until the load test gives the
   number.

## 7. Size

| Step | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8a | 8b | Total |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Minutes | 35 | 45 | 60 | 60 | 40 | 60 | 50 | 30 | 20 | 45 | **445** (7 h 25 m) |

Without 6: 395 min. Without 6 and 7: 365 min. Calibrated for the whole stage: 5 h 30 m (330 min) – the plan is over it
by 35–115 min; the review found work the first estimate did not see (the harness fields, the broken preloader, the
cancel path, the load replay).

## Review fixes (independent review 1: FIX)

Must-fix:
1. **Scan ready ≤ 15 s was below my own arithmetic.** The scan-link engine fetch now starts when `main.js` runs (≈ 2.6 s,
   default priority, base is a build constant, the link is read from `location`), and the target is ≤ 18 s with the
   arithmetic written out (wire ≈ 14.6 s + the ≈ 2.8 s tail that cannot overlap).
2. **App ready / LCP contradicted each other.** App ready ≤ 5.5 s (the scan link's engine shares the line with the
   config; ≈ 5.0 s without a scan link), LCP ≤ 6.3 s (= app ready + 0.6–0.9 s).
3. **Three targets had no tool.** New step 0 adds `xrJsStart`, `firstWindowContent` and `stepsFoundLoaded` to
   `summarize()` and `--rescore`; "found loaded" is defined (section 2).
4. **Step 8 could not run before the merge.** Split into 8a (merge, bump, CHANGELOG → staging deploys) and 8b (measure,
   docs only, no bump). The pre-merge proof is the local A/B only, stated above the step table.
5. **Step 3 missed the replay.** `ArBridge` holds every load until `visitsReady` and replays the latest scene with its
   generation; the audit list of what runs before the plugins (router / links, `sceneVariables()` in `entry-page.ts`,
   `reader-sound.ts`, rule `goto`) is in the step.
6. **Step 1's hidden dependency.** `prefetchXr8` / `XR8_BASE` move into a three-free engine module and a small client
   module; a build check proves `main.ts` does not pull the AR chunk.

Should-fix:
1. Step 2 has a cancel path for `stop()` / pause during an in-flight `startCamera()`, with a test; steps 2 and 4 run the
   editor stage's tests (`MockTracker`).
2. Step 4's hold releases on `ready`, `startFailed` and teardown, only in the reader; video file textures get their `src`
   on release, never when disposed while held.
3. Scan link: the engine at default priority; `low` only for the idle prefetch at app ready (its risk is stated).
4. **+11.9 s root-caused from the stored runs** (new section "Root cause of +11.9 s"): the preloader requested nothing in
   any run; +11.7–11.9 s is the harness's first scene step; `getSceneContent()` drops Library URLs (24 of 32 media). The
   remaining "why it requested nothing" is step 5's first sub-step.
5. Corrected: in the stored runs the tracker's `Image` loads were the targets' only downloads, not the preloader's
   fetch. Dropping the preloader's target fetch saves no bytes; the reason is that content no longer waits for all
   window targets.
6. `GROUP_WINDOW_TARGETS` has one unit: other scenes' targets besides the current scene's, as the load test's budget;
   step 6 no longer subtracts.
7. A 6 MB byte cap per window in `preloadScenes()` (step 5) also bounds a large group's content.
8. The decision-1 bytes target is ≤ 11.5 MB (≈ 0.5 MB margin) and compared as window + steps; finding 4 has a headless
   target (target transfer ≤ 6.5 MB, ≤ 2.0 MB with *Prepared*).
9. Step 6 marks the editor's group-warning change; the constant moves to the engine, not to a locked `shared/` module and
   not imported from `@shared/api/editor`.
10. Section 3 adds two repeats at the candidate and the next budget up, with the spread recorded.

Nits: "headless can confirm every row" now holds only after step 0, and says so; steps 2 and 3 are 60 min each; "found
loaded" is defined. All estimates and the total are redone (445 min).
