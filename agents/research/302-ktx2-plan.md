# #302 – KTX2 / Basis Universal for everything rendered in WebGL: plan (epic #305, stage 5)

Status: **plan, not reviewed yet.** Nothing here is built. Base: `develop` at `5f342865` (6.32.1, content schema 7.0, #300
measured). Numbers: `docs/performance.md` ("After the #300 fixes (6.32.1)", headless Edge, Slow 4G, 4× CPU, median of 3)
and a local encoder spike on 2026-12-01 (below, "What the spike showed").

## The rule this stage follows

Tilman, 2026-11-17 (#302, #305): each format for its own use – **KTX2 for everything inside the WebGL context**, AVIF for
the HTML interface (#303), the image tracker's targets keep a decodable image, videos stay video, sounds compressed
audio; **one source, the configuration names the right file per use.** And on #304 (Tilman, 2026-11-20): *the release
step is where the expensive encoding belongs* – the browser's WebP files are working copies; the delivery formats are
written "local or CI, not the browser, not the shared host". That second rule decides where encoding runs (section 3).

Why KTX2 at all: a JPEG / PNG / WebP texture is decoded to raw RGBA on the device and uploaded as such (4 B per pixel,
+⅓ for mipmaps). A Basis file is transcoded – in a worker – to a format the GPU keeps compressed: ETC2 / ETC1 on Android
(0.5 B per pixel), BC1 on desktop (0.5 B), ASTC 4×4 / BC7 for UASTC (1 B). A 1024² colour map takes **5.33 MiB** as
RGBA with mips and **0.67 MiB** as ETC1S → ETC2 – an eighth. The flip card's 2048² picture takes **21.3 MiB** today.

## 1. Inventory: every WebGL texture loaded from a file today

From the code at `5f342865`. "Source" is where the file comes from: the **content build** (`/assets/content/…`,
`scripts/src/lib/optimize-media.ts`), an **upload** to the Library (`/assets/<experience>/<asset>/v<n>.<ext>`,
`server/api/src/Assets.php`, image rule #298 → WebP, converted in the browser by `editor/src/lib/browser-webp.ts`, the
server's `Images.php` as fallback), both served from the content CDN. In the 6.31.0 baseline 24 of the run's 32
media requests were Library files.

| # | Use | Code (loader) | Format today | Quality levels | Source |
|---|---|---|---|---|---|
| 1 | **Model files** (glb/gltf assets, `api.loadModel`): their embedded maps | `engine/src/scene/assets.ts` `loadGltf()` → one shared `GLTFLoader` + `MeshoptDecoder`; `plugins.ts` `loadModel()` uses the same `loadGltf` | content build: JPEG/PNG ≤ 1024 px (`MAX_TEXTURE_SIZE`, `optimizeTexture`), meshopt, `.glb.gz` copy; upload: as uploaded (no GLB processing) | none – the texture set (#2) replaces the colour map | content build / upload |
| 2 | **Texture sets** (#260): a model's colour map at 512 / 1024 / 2048 / 4096 | `engine/src/scene/model-textures.ts` `applyTextureSets()` → `TextureLoader`; preloaded by `PreloaderService.getSceneContent()` at the same size | upload: WebP (`fit=texture`, ≤ 4096; smaller levels computed in the browser, `editor/src/lib/texture-levels.ts`); content build: kept as authored (`textureSetFiles()` → `keep`) | `wantedTextureSize()` (`texture-size.ts`): *auto* = 512 slow / saving data, **1024 on a phone** (#300 step 7), 2048 else; *Model detail* set by hand wins | upload / content build |
| 3 | **Image entities** (an `image` node's plane) | `assets.ts` `load()` case `image` → `TextureLoader`; `swapImageSrc()` on a quality change; entity `registerEntity("image")` in `entities.ts` | upload: WebP ≤ 2048 (`default`); content build: JPEG ≤ 1200, or WebP with `OSCT_IMAGE_FORMAT=webp` | #331 media levels `levels` 512 / 1024 / 2048, chosen by *Picture and video quality* (`GraphicsService.mediaSrc` → `chooseMediaSrc`) | upload / content build |
| 4 | **Texture parameters** of plugin specs – among them `flipCard.reveal` (entry `p3-2`, initial scene `s2-3`: a 2048² WebP, **837 KB**) | `engine/src/scene/textures.ts` `useFile()` → `ImageLoader` (shared per file, ref-counted, `holdFileLoads()` from #300) | upload: WebP ≤ 2048; or a content path | **none** – a texture value is a plain string (`shared/types/components.ts` `TextureValue`); #300 deferred levels to here | upload / content build |
| 5 | **Card flight** (#285, built-in): `front` = the target's printed picture, `reveal` = the entry's colour picture, `back` = the book's cover | `engine/src/scene/ar-scene.ts` `flyCard()` → `TextureLoader`; called by `client/src/components/ar-bridges/ar-bridge.ts` (reader) and `editor/src/lib/stage/stage-core.svelte.ts` (stage, front only) | front: the **target image** (WebP ≤ 1200 `fit=target` / content JPEG ≤ 1200); reveal: entry picture (WebP ≤ 2048 `entryImage`); back: the print layout's cover sheet (`client/src/utils/book-cover.ts`, content build) | reveal: `imageLevels` via `mediaSrc`; front / back: none | upload / content build |
| 6 | **Look-around sky** (equirectangular) | `engine/src/scene/look-around/environment-assets.ts` → `TextureLoader`, no mipmaps | upload: WebP ≤ 2048 | none | upload |
| 7 | **Editor stage**: target prints on the boards, ghosts, surface reference images (#314) | `editor/src/lib/stage/mock-stage.ts` – one `TextureLoader` (`target.imageSrc`, `ghost.imageSrc`, `reference.url`) | targets as #5 front; references WebP ≤ 2048 (`fit=reference`, editor-only, never in a reader's configuration) | none | upload / content build |
| 8 | **Editor model preview** (Library / Inspector) | `editor/src/lib/panels/model-preview.ts` – its own `GLTFLoader` + meshopt | as #1 | – | upload / content build |
| – | *Not files, out of scope:* canvas textures (`entities.ts` labels, `card-flight.ts`, `sky-sample.ts`), plugins' procedural textures (`registerTexture`), video textures (`VideoTexture`, #3 / #4 videos), the stage's own desk maps and HDRI (`mock-stage.ts`, editor build assets, `.hdr`), the 8th Wall camera feed | | | | |

**Image tracker targets are not touched (item 6 of the brief, checked in the code).** The tracker reads pixels:
`makeImageTarget(imageSrc)` (`engine/src/scene/xr8.ts:173`, a plain `new Image()`), `preparedImageTarget(recognition)`
(`xr8.ts:216`, the #306 frame), called from `ImageTracker.imageTarget()` (`tracker.ts:525`); the preloader fetches the
same URLs (`PreloaderService.getTargetImages()`: `recognition.imageSrc ?? imageSrc`). None of them goes through the
WebGL loaders this plan changes. The **same target image is also a WebGL texture** in two places – the card's front
(#5) and the stage's print plane (#7); those uses get a KTX2 variant *beside* the target image, looked up by its URL.
`imageSrc` itself, the recognition frames and their preload stay byte-for-byte as they are; step 2 adds a test that pins
it (the tracker and `getTargetImages` never see a `.ktx2`).

**What the existing plumbing already gives.** `api.loadModel` and every asset model share `getGltfLoader()` – one
`setKTX2Loader()` covers both. Texture parameters all pass `textures.ts`, so plugins get KTX2 without a plugin API
change. The hold of #300 (`holdFileLoads`) sits in `makeFile().start()` and covers whatever loader runs there.

## 2. What the spike showed (2026-12-01, local, not in the repository)

`ktx2-encoder@0.6.0` (MIT, `npm view`: published 2026-07-19; bundles Basis Universal `1b33fd50` of 2026-07-05 as a
**non-threaded** WASM, 3.29 MB, Apache-2.0 notice in `THIRD_PARTY_NOTICES.md`), Node 22, on the fixture
`fixtures/demo/layout/sheets/cover-front@sharp.jpg` (862 × 1200, 184 KB JPEG), with mipmaps, sRGB:

| Mode | Time (one core) | Bytes | Same bytes twice | three 0.174's `basis_transcoder` reads it | Level 0 on the GPU |
|---|---|---|---|---|---|
| ETC1S, quality 128, effort 2 | 4.0–4.9 s | **125,925 B** (0.68 × the JPEG) | yes (sha256 equal, 3 runs) | yes – ETC1, BC1, BC7, ASTC 4×4, RGBA32 all transcode | ETC1 / BC1 518 KB (RGBA32: 4.14 MB) |
| UASTC + RDO λ 1 + Zstandard | 45–90 s | 543,206 B (2.9 × the JPEG) | yes | yes | ASTC / BC7 1.04 MB |

So: **deterministic** (CI can compare it), **the July-2026 encoder's files load in the transcoder three 0.174 ships**
(no three upgrade needed), **ETC1S is not bigger than JPEG** on a photographic picture, **UASTC is ≈ 3–4× the bytes
and ≈ 15× the encoding time** – too much for Slow 4G as the default. Not checked: WebP sources (needs `@jsquash/webp`'s
decoder, already a dependency of `scripts/`), a real 2048 model map, quality by eye, the browser build.

## 3. Policy

| Decision | Chosen | Why |
|---|---|---|
| Codec per role | **ETC1S** (quality 128, mipmaps, sRGB) for every colour texture: texture-set maps, image entities, texture parameters, card picture, card back, sky (no mipmaps). **UASTC** (RDO, Zstandard) only for a role marked *detail*: the card's front and the stage's print plane (the printed page with text), **if** step 0 shows ETC1S blocks on text (decision 2) | bytes on Slow 4G ≈ WebP or less; GPU an eighth. No normal / roughness maps travel as separate files today (sets are colour maps only), so no UASTC normal-map role yet |
| Orientation | a variant records how it was encoded: `flipY` = **false** for glTF maps (glTF convention; three sets `flipY = false` on them), **true** (encoded Y-flipped) for every other use. The loader takes a variant only when its orientation matches the use, else the original | a `CompressedTexture` cannot be flipped on upload; a wrongly oriented variant would show upside down |
| Levels | a variant holds one KTX2 file per level. Texture-set sizes and #331 levels are already separate files → one level each. A file without levels (texture parameters, card back, sky) gets **512 / 1024 / 2048** (not above its own size), chosen by `wantedTextureSize()` – *Model detail*, 1024 on a phone | gives the flip card its per-quality variant (deferred from #300) without changing a texture value's shape |
| Embedded maps in model files | **stay as they are** (decision 3) | a GLB with `KHR_texture_basisu` shows without maps in an app without the KTX2 loader (7.0 and the stage's model preview); the bytes are in the texture sets (eight 2048 maps 3.95 MB in the baseline), not in the 512 maps inside the GLBs |
| Where encoding runs | **Node, with the same WASM everywhere**: the content build (content files) and a CLI `osct textures ktx2` (Library files, through the API like `osct targets prepare`) – the CLI is the KTX2 part of #304's release step. **Not on upload** in this stage (decision 1) | Tilman's #304 rule (2026-11-20); the shared host runs no native binaries and PHP has no Basis encoder; the browser could (same `ktx2-encoder` web build, same WASM), but a 2048 ETC1S map is ≈ 15–20 s of one core and UASTC minutes, and the editor's uploads are working copies until the release step |
| Fallback | no variant, a variant for the other orientation, the debug switch *KTX2 off*, or a failed KTX2 load / transcode → the original file, with a warning once per file | an older configuration, a file the CLI has not reached yet, a device without WebAssembly |
| Transcoder | three's `basis_transcoder.js` + `.wasm` (0.174.0: 57 KB + 527 KB, **≈ 218 KB brotli / 260 KB gzip**) served unhashed from **`assets/basis/`** next to `assets/xr8/`, by a Vite plugin like `xr8Engine()` (client and editor). Fetched at the **first KTX2 load** (never before scan ready: the first start's texture loads are held until then, #300 step 4), cached by the service worker on first use (not precached – it would compete with the startup line), included in the whole-book download | lazily, and off the first scan's path |
| Loader instances | **one `KTX2Loader` per page** (three warns on several), `detectSupport()` with the first renderer that registers (the reader's AR view; the stage; the model preview) – the supported formats are the device's | its worker pool is shared |

## 4. Content contract: a schema MINOR (7.1)

**Which compatibility rule applies.** RULES #10 is still the rule: *a MINOR never breaks an older app*; a MAJOR is where
an older app cannot load the book. MEMORY (2026-11-18, #319, and the "no backward compatibility" note) adds that before
the Tokyo release (Feb 2027) **no shims and no compatibility code are owed** – a MAJOR cut, a content migration and
raising `OLDEST_READABLE_SCHEMA_MAJOR` are allowed when a change needs them. The two do not conflict: this change is
additive, so it is a MINOR and costs nothing – a 7.0 app ignores the new field and loads the WebP / JPEG it loads today.
Only decision 3 (KTX2 inside the GLBs) would need a MAJOR.

**New file variant or schema change?** A naming rule alone (`v1.webp` → `v1.ktx2` beside it) does not work: the reader
would have to probe for files (Library files are not in `files.json`), and it cannot say a file's orientation or levels.
Fields beside each `src` would need four shapes (an asset's `src`, `levels[]`, a texture set's `sizes[]`, an entry's
`imageLevels`) and could not reach a texture parameter, whose value is a bare string. So **one map, keyed by the file**,
the same pattern as `credits` (schema 2.33, keyed by the path or URL as the configuration names it, filled by the API):

```ts
// shared/types/variants.ts (new), GameConfiguration.variants?: Readonly<Record<string, FileVariants>>
/** Other encodings of one file the configuration names, per use (schema 7.1, #302). #303 adds `avif` the same way. */
export interface FileVariants {
  /** The file for WebGL: Basis Universal in KTX2, one file per level (longest side, px), each level once, smallest first */
  ktx2?: { flipY: boolean; levels: MediaLevelData[] };
}
/** The KTX2 file for a WebGL use of `src` at `wanted` px – undefined: use `src` (no variant, other orientation) */
export function ktx2For(variants, src, wanted, flipY): string | undefined
```

- Three-free and in `shared/types/` beside `textureSizeFor` / `mediaLevelFor`, so the preloader (entry chunk) and the
  engine call the same function.
- Filled by whoever makes the configuration: the content build for `/assets/content/…` files, `ContentVersion::assemble()`
  for Library files (as `credits` and the sample renditions are) – in a draft and in a publish, so the stage gets them too.
- The guard checks the shape (`variantProblems`), the content build and the editor's API stay strict; `docs/content.md`
  "Schema and app versions" gets the 7.1 row ("a 7.0 app ignores `variants` and loads the originals").
- **The configuration names the right file per use:** the HTML interface keeps reading `src` / `levels` (and #303's
  `variants[src].avif` later); WebGL reads `variants[src].ktx2` – one source file, one key.

## 5. Targets

Measured with `npm run perf:baseline` (3 runs, 20 steps, the scan link) on staging after the merge **and** after the
Library backfill and a publish to staging (step 9b), cell by cell against "After the #300 fixes (6.32.1)" and that run's
stored `summary.json` (`%TEMP%\osct-shots\300-fixes\`). GPU memory and upload time come from the new texture bench
(step 7); headless draws no tracked entity, so the baseline harness cannot see them.

| Metric (headless unless marked) | Today (6.32.1) | Target | Why this number |
|---|---|---|---|
| Transfer → scan ready | 2.66 MB, 56 req. | **≤ 2.7 MB**, ≤ 56 req. | the transcoder is fetched only at the first KTX2 load, which the #300 hold keeps after scan ready |
| Scan ready | 17.61 s | ≤ 18 s | no regression; nothing new before it |
| Transcoder (`assets/basis/`) | – | **≤ 270 KB** transfer, requested **after** scan ready, once per run | 218 KB brotli / 260 KB gzip measured on the files |
| Flip-card picture (`flipCard.reveal`, window) | 857 KB (WebP 2048) | **≤ 300 KB** (ETC1S, 1024 on the phone emulation) | 2048 → 1024 is a quarter of the pixels; ETC1S ≤ the WebP's bytes in the spike |
| WebGL-texture bytes over the 20 steps (`texture` kind + the `image` requests that are WebGL uses, same files) | read from the 6.32.1 runs in step 7 (≈ 1.5 MB of 1024 maps + image planes) | **≤ 1.10 ×** today's bytes for the same files | the spike gave 0.68 × JPEG; WebP is ≈ 25–35 % smaller than JPEG, so ETC1S ≈ WebP ± 10 % |
| Bytes of the 20 steps | 9.33 MB | **≤ 9.6 MB** | the line above, plus the transcoder once |
| **GPU memory of the WebGL textures** (bench: the 20 steps' WebGL files, the phone emulation's sizes, bytes from the GL upload calls) | all RGBA8 + mips | **≤ 25 %** of today's (ETC1S → BC1 on the desktop GPU is 12.5 %, BC3 with alpha 25 %) | BC1 / ETC2 = 0.5 B per pixel against 4 B |
| Main-thread time to put one 1024 map on the GPU (bench, 4× CPU, median of 10: decode + `texImage2D` / `compressedTexImage2D` + mips) | measured in step 7 | **≤ 25 %** of today's | the transcode runs in the loader's workers; a compressed upload carries its mips |
| TBT-like, FCP → scan ready | 2.16 s | ≤ 2.2 s | no regression |
| JS heap after 20 steps / WebGL textures · buffers · VAOs | 11.23 MB / 26 · 10 · 3 | ≤ 12 MB / unchanged | no leak (a compressed texture is disposed like any other) |
| Fallback | – | the debug switch *KTX2 off* gives today's requests and bytes (±1 %) | proof that the originals still work |
| Content build determinism | – | two builds of the fixtures in CI → identical `.ktx2` bytes | CI compares the build |

**Only the phone (S22 session with Tilman, then an iPhone) can confirm:** GPU memory with tracked entities (the baseline
harness with `--cdp`, the book in front of the camera – the same GL hooks count the real uploads), the transcode
format the device gets (ASTC / ETC2, logged by the debug overlay), transcode time per map on the phone, frame time with
an entity in view before / after (#40), and **quality by eye**: 1024 ETC1S maps, the flip card's picture, the card's
front (decision 2). Not measurable anywhere: the GPU driver's real allocation – the bytes are computed from format ×
size per level (WebGL has no memory query; `renderer.info` counts objects only, `WEBGL_debug_renderer_info` only names
the GPU).

## 6. Build steps

One branch `feature/302-ktx2`, merged once (step 9a) with one bump: **MINOR** (schema 7.0 → 7.1 bumps the app MINOR,
RULES #23). Every step ends with `npx tsc --noEmit` and `npx vitest run` in the packages it touches (`editor/` whenever
engine code the stage uses changed; `mcp/` and the PHP tests when the API changes; `npm run schema:lock` in `scripts/`
after a `shared/` change). **Before the merge the only performance proof is local**: unit tests, the content build of
the fixtures, and the texture bench (step 7) against local files; the reader A/B against staging content needs the
staging Library's variants, which exist only after step 8 runs there (step 9b).

| # | Step | Files | Proof / acceptance | Before merge? | Est. |
|---|---|---|---|---|---|
| 0 | **Lock the encoder settings on real files.** Pin `ktx2-encoder` **exact `0.6.0`** in `scripts/` (install with `npx npm@latest install`, local npm 11.4.2 crashes on some installs; `npm ci` is fine). Encode from staging's CDN: the eight 2048 maps of the baseline at 1024 and 2048, the flip-card picture at 1024 and 2048, two target images (one with text), one sky; ETC1S q 96 / 128 / 160 and UASTC+RDO for the target images. Record bytes, time, sha256 twice, and transcode with three 0.174's transcoder (the spike's check). Side-by-side PNGs of each (decoded RGBA32) for decision 2. | `scripts/package.json`, `package-lock.json`, a table in `docs/performance.md` ("KTX2 encoder settings") | the table; same bytes twice; every file transcodes; one setting chosen per role, written as constants (`KTX2_SETTINGS` in `shared/api/images.ts` beside the image rule – not part of the contract) | yes | 40 |
| 1 | **Contract 7.1.** `shared/types/variants.ts` (`FileVariants`, `ktx2For`), `GameConfiguration.variants?`, the guard (`variantProblems`: object of URL → `{ ktx2: { flipY, levels } }`, levels by `MEDIA_LEVELS.image` sizes and 4096), `CONTENT_SCHEMA_VERSION` 7.1 with its history line, `docs/content.md` row, schema lock. | `shared/types/variants.ts`, `shared/types/game-config.ts`, `shared/guards/game-config.ts`, `shared/content-schema.json`, `docs/content.md`, tests | guard tests (valid, wrong shape, unknown key inside `variants` refused, a 7.0-built configuration still valid); `ktx2For` tests (level choice = `mediaLevelFor`, orientation mismatch → undefined, none → undefined); **a configuration with `variants` passes the 7.0 guard as it is on `develop`** (copy of the 7.0 guard in the test, proving the MINOR) | yes | 45 |
| 2 | **Engine: one KTX2 path for every WebGL file load.** `engine/src/scene/ktx2.ts` (three, AR chunk only): the page's one `KTX2Loader`, `setKtx2Support({ transcoderPath, renderer })` called by the view, `loadWebglTexture(src, { use: "gltf" \| "plane", wanted })` – `ktx2For()` first, the original on miss or error (warn once per file). Wired into: `getGltfLoader().setKTX2Loader()` (`assets.ts` – covers `api.loadModel`), `assets.ts` image `load()` and `swapImageSrc()`, `model-textures.ts` `loadFile` (`use: "gltf"`), `textures.ts` `makeFile()` image branch (inside `start()`, so the #300 hold still holds it; levels by `wantedTextureSize()`), `ar-scene.ts` `flyCard()` (front / reveal / back), `environment-assets.ts` sky. The variants come from the loaded configuration (`engine/src/content/game-config.ts` getter). The transcoder: a Vite plugin `basisTranscoder()` in `client/vite.config.js` and `editor/vite.config.ts` serving `three/examples/jsm/libs/basis/*` at `assets/basis/` (dev middleware + `emitFile`, like `xr8Engine()`), `isAssetFileOf` excludes `assets/basis/` like `xr8/`; the SW caches it on first use. Debug overlay row *KTX2: auto / off* (stored per device, as the recognition override). | `engine/src/scene/ktx2.ts` (new), `assets.ts`, `model-textures.ts`, `textures.ts`, `ar-scene.ts`, `look-around/environment-assets.ts`, `engine/src/content/game-config.ts`, `client/vite.config.js`, `client/sw/service-worker.ts`, the debug overlay, `client/src/__tests__/entry-chunk.test.ts`, tests | engine tests with a fake loader: variant chosen at the wanted level; orientation mismatch, missing, failing variant → original; hold: no KTX2 or transcoder request while held, one after release, disposed-while-held never fetched; a plugin texture parameter gets the KTX2 texture; **the tracker's `makeImageTarget` / `getTargetImages` never see a `.ktx2`**; `entry-chunk.test.ts` still passes and asserts no `KTX2Loader` / `three` in the entry graph (`shared/types/variants.ts` is three-free); editor stage tests pass | yes | 75 |
| 3 | **Preloader and whole-book download take the same file.** `getSceneContent()` maps every WebGL file it lists (texture-set size, image asset / level, texture-parameter files, the flip card's reveal) through `ktx2For()` with the same wanted size and orientation as the engine, so the window preloads the `.ktx2` the scene will load – never both. The debug switch *off* → the originals. `isPreloadableUrl` already accepts Library and content files of any extension (checked). the whole-book download (`getExperienceContent()` → `downloadExperience()`) takes the same `.ktx2` files and `assets/basis/` once when the content has variants. Sizes for the byte cap: `files.json` (content files) and the API's renditions (step 5) | `client/src/services/PreloaderService.ts`, tests | tests: a scene with variants preloads only `.ktx2` URLs for its WebGL files and the originals for HTML ones (entry pictures in the whole-book download stay `src` / levels); switch *off* → today's list | yes | 30 |
| 4 | **Encoding on import (content build).** `optimize-media.ts` gets `writeKtx2Variants(dir, config)`: the WebGL uses the configuration names among content files (texture-set sizes; image assets and their levels; string values of texture parameters that are files; entry pictures of glossary entries whose target flies a card; their target images and the layout's cover for the card; the sky), each encoded with the role's settings and levels (≤ its own size), written as `<name>.<level>.ktx2` next to it, `variants` added to the configuration; WebP sources decoded with `@jsquash/webp`'s decoder. Deterministic (non-threaded WASM, pinned version, no timestamps); behind `OSCT_KTX2=1` like `OSCT_IMAGE_FORMAT` until step 9b, then on by default. The build reports the bytes per file and the total encoding time. Fixtures: one model with a texture set, one image node, one texture parameter, one glossary card | `scripts/src/lib/optimize-media.ts`, `scripts/src/index.ts`, `scripts/test/…`, `fixtures/content/…`, `.github/workflows/checks.yml` (build twice, compare) | tests of the use walk (which paths, which orientation, which levels), a fixture build with `variants` that passes the guard; CI: two builds → identical bytes; total encoding time of the fixtures printed (expected < 1 min) | yes | 60 |
| 5 | **Library renditions on the server (no encoding there).** Table `texture_renditions (revision_id, level, flip_y, path, url, size, sha256)` beside `sample_renditions` (both schema files + migration), `POST /editor/experiences/{id}/assets/{asset}/renditions/ktx2?level=&flipY=` (editor token, body = the `.ktx2`, checked: KTX2 magic, Basis supercompression or UASTC, level ≤ the source's longest side, size ≤ `ASSET_MAX_BYTES`), stored at `assets/<exp>/<asset>/v<n>.<level>.ktx2`; a replace makes a new revision, so its renditions go with the old one; delete removes them. `ContentVersion::assemble()` adds `variants` for the URLs the configuration names (draft and publish) and their sizes to `files.json`; `PublishJob` and `Export` carry the files as they carry sample renditions; the asset list shows which levels exist. `Assets::KINDS` does **not** gain `ktx2` – a rendition is never an asset of its own | `server/api/src/Assets.php` (or a new `TextureRenditions.php`), `ContentVersion.php`, `PublishJob.php`, `Export.php`, `server/api/db/schema.*.sql`, a migration (as `sample_renditions` came in), `server/api/index.php` (route), PHP tests, `shared/api/editor.ts` (the list's field), `mcp/` rules test if the asset summary changes | PHP tests: upload accepted / refused (not KTX2, level too big, wrong asset kind), assemble writes `variants` only for used URLs, replace drops them, publish copies the files; the 7.1 guard accepts the assembled draft | yes | 70 |
| 6 | **Editor stage and model preview.** The stage registers its renderer with `setKtx2Support()`; `mock-stage.ts` loads target prints and ghosts through `loadWebglTexture()` (`use: "plane"`, the card-front role) and surface references the same way (editor-only files: the CLI makes their variants too, step 8); the model preview's `GLTFLoader` gets the shared KTX2 loader (only matters once a GLB carries `KHR_texture_basisu`, decision 3, but keeps the preview from showing a model without maps). The editor's Vite build serves `assets/basis/` (step 2's plugin) | `editor/src/lib/stage/mock-stage.ts`, `stage-core.svelte.ts`, `editor/src/lib/panels/model-preview.ts`, `editor/vite.config.ts`, editor tests | editor tests: a target with a variant loads the `.ktx2`, without one the image; the aspect of a print plane still comes from the picture (a compressed texture has `image.width` / `height`) | yes | 30 |
| 7 | **The harness sees KTX2, and a texture bench.** `kinds.ts`: `.ktx2` → a new kind `texture`; `assets/basis/` → `js`; rescore of the stored runs unchanged (no `.ktx2` in them). New `scripts/perf/textures.ts` (`npm run perf:textures`, plain Node + CDP like `baseline.ts`, Edge on 9333–9399, a Vite preview on 5174–5199 that it stops itself): a bench page in the client's dev build only (`client/perf/textures.html`, not in the production build) loads a list of files – each scene's WebGL files of the 20 steps, as the phone emulation would choose them – once as originals, once as KTX2, under 4× CPU; per file it records transfer, main-thread time until `renderer.initTexture()` returned, and GPU bytes from hooked `texImage2D` / `texStorage2D` / `compressedTexImage2D` (format × size per level). Output `textures.json` and a table | `scripts/perf/kinds.ts`, `scripts/perf/textures.ts` (new), `scripts/test/perf-kinds.test.ts`, `client/perf/textures.html` (+ a small module), `scripts/package.json` (script), `docs/performance.md` (method) | unit tests of the byte formula per GL format (RGBA8, ETC2, BC1, BC3, BC7, ASTC 4×4, mips); one local bench run on fixture files gives the ratios of section 5 (direction check) | yes | 50 |
| 8 | **`osct textures ktx2`: the Library's variants (the KTX2 part of #304).** `--experience <id> [--dry-run] [--force]`: reads the draft through the API, finds every Library file in a WebGL use (as step 4's walk), downloads each source once, encodes the missing levels in Node with step 0's settings, uploads them (step 5's endpoint). Idempotent (a level that exists is skipped unless `--force`). Dry run: the list, the levels, the estimated bytes and time. Writes **renditions only** – no relinking, no publish; the person publishes | `scripts/src/cli.ts`, `scripts/src/lib/textures-ktx2.ts` (new, beside `targets-prepare.ts`), tests, `docs/content-cdn.md` or `docs/content.md` (the command) | tests with a fake API (what is listed, skipped, uploaded); a dry run against the **local** API with the fixture experience; a real run against the local API, then the local stage shows the `.ktx2` (network tab) | yes (local API) | 45 |
| 9a | **Merge.** Merge `origin/develop`, bump MINOR, CHANGELOG, CI green, merge into `develop` → staging deploys | version files, `docs/CHANGELOG.md` | CI; `/api/health` shows the version | – | 20 |
| 9b | **Backfill, publish, measure, write down** (docs only, no bump). With Tilman's yes (decision 5): `osct textures ktx2 --experience osct --dry-run` on staging, the report to him, then the run; **Tilman publishes** to staging (the editor's button – an AI token never publishes). Then `npm run perf:baseline` (3 runs) and `npm run perf:textures` on staging's files: an "After #302" column in `docs/performance.md`, every target row of section 5 met / missed, the WebGL row of "Loading policy" updated (format, levels of texture parameters), the encoder table; `OSCT_KTX2` on by default (a one-line `scripts/` change → rides with the next shipped change, or its own PATCH). After the S22 session: the S22 column, decision 2's look, the transcode format the phone got | `docs/performance.md`, `docs/content.md`, `agents/MEMORY.md` | the tables | **no – after the merge and Tilman's publish** | 45 |

**Total: 510 min (8 h 30 m).** Not counted: the S22 / iPhone session with Tilman (≈ 30 min within the #40 session:
GPU memory with entities, look of ETC1S maps and the card, transcode format and time) and the independent build review.

Order: 0 first (it fixes the settings everything else writes); 1 → 2 → 3 is the reader's chain; 4 needs 1; 5 needs 1;
6 needs 2; 7 can run beside 2–6; 8 needs 0, 5; 9a, then 9b.

**This is over the calibrated 6 h (360 min) of the epic's allocation.** Ways to fit: (a) step 6 (stage, 30 min) to a
follow-up – the stage keeps showing originals, nothing breaks → 480; (b) step 7's bench reduced to the `kinds.ts` change
(20 min), GPU bytes then only from the formula and on the S22 → 450; (c) step 4 (content build) to #304 – on staging most
WebGL files are Library files, which step 8 covers → 390. Recommended: keep 0–5, 7, 8, 9 (the measurable chain), move 6
if the stage must fit 6 h. Browser encoding on upload (decision 1, option b) would add ≈ 75 min.

## 7. Risks

| Risk | Where | Mitigation |
|---|---|---|
| Encoder newer than the transcoder (Basis 2.x encoder of 2026-07, three 0.174's transcoder) – new Basis formats (UASTC HDR, XUASTC) are unreadable by an older transcoder | steps 0, 4, 8 | only ETC1S and UASTC LDR 4×4 are written (constants); step 0 transcodes every file with three's own transcoder (the spike did, both modes pass); a three upgrade later swaps the transcoder files with it |
| Upside-down textures | step 2 | `flipY` recorded per variant; the loader refuses a mismatch; a test per use |
| A plugin reads pixels of a texture parameter (`texture.image` drawn to a canvas) – a `CompressedTexture` has no drawable image; RULES #41: the plugin API deprecates, it does not break | step 2 | before the merge, read the 17 plugins of staging's `osct` (export or MCP `get_plugin`) for `.image` on a texture parameter; if one does, decision 4 (an opt-out per parameter) |
| ETC1S blocks on fine print and text (card front, stage print plane) | steps 0, 9b | decision 2; UASTC for those roles costs ≈ 3× bytes but only on the card's front, which flies once per glossary find |
| Bytes rise on Slow 4G instead of falling | step 0, 9b | ETC1S at parity in the spike; target ≤ 1.10 ×; if over, lower the ETC1S quality or keep WebP for the role |
| Non-power-of-two images (target images ≈ 1200 × 1600, entry pictures) | step 0 | Basis pads to blocks of 4 (seen in the spike: 862 → 864); WebGL 2 samples NPOT mips; step 0 checks one by eye |
| Encoding time in CI (≈ 4 s per 1200 px ETC1S on one core; UASTC ≈ 45–90 s) | step 4 | the content build encodes content files only (few on staging); UASTC only for the detail role; the CLI does the Library in Node, not in CI |
| Two copies of a file in the HTTP cache (the preloader fetches the WebP, the scene loads the KTX2) | step 3 | one function (`ktx2For`) for both; a test; the harness's `local` row shows repeats |
| The transcoder's 218–260 KB on Slow 4G at the first KTX2 load (≈ 1.1–1.3 s) | step 2 | after scan ready only; cached by the service worker; the first window starts it |
| CDN content type for `.ktx2` | step 5 | the loader reads an `arraybuffer`, the type does not matter; the local content server and Bunny get `image/ktx2` where they map types |

## 8. What this stage does not do

| Left to | What | Why not here |
|---|---|---|
| #304 release step | the bulk run over every experience, relinking, unused files, AVIF and videos; the KTX2 part reuses step 8's command | its own dry run / report cycle |
| #303 AVIF | `variants[src].avif` for the HTML interface | the map of section 4 is made to take it as another MINOR |
| decision 3 / a later MAJOR | KTX2 inside model files (`KHR_texture_basisu`) | the bytes are in the texture sets; a GLB with it loses its maps in a 7.0 app |
| #40 frame rate | frame time with entities | the phone; this stage gives it the before / after |
| (noted only) | the editor's own desk maps and HDRI, normal / roughness maps as separate files | editor-only build assets; no such maps travel today |

## 9. Open decisions for Tilman

1. **Encode on upload, or only in Node (content build + `osct textures ktx2`)?** Your #304 note (2026-11-20) says the
   delivery formats are made "local or CI, not the browser, not the shared host". The shared host cannot (no native
   binaries, no Basis in PHP); the browser could – the same `ktx2-encoder` web build runs the same WASM in a worker
   (3.3 MB, loaded only to encode) – but one 2048 map is ≈ 15–20 s of a core in ETC1S and minutes in UASTC, for files
   that are working copies until the release step. **Recommendation: Node only in this stage**; a file uploaded after
   the last CLI run shows its original until the next run (the reader falls back by itself). If you want uploads to
   carry KTX2 at once, the browser worker is the route (≈ 75 min more, the sample encoder's pattern of #437).
2. **The card's front and the stage's print plane: ETC1S or UASTC?** These show the printed page, text included. ETC1S
   is ≈ the JPEG's bytes, UASTC ≈ 3× (spike: 126 KB against 543 KB for one 862 × 1200 sheet) and near-lossless.
   **Recommendation: decide by eye** on step 0's side-by-side and on the S22: ETC1S if the text holds, else UASTC for
   that role only. Everything else stays ETC1S.
3. **KTX2 inside model files?** **Recommendation: no, not now** – the texture sets carry the bytes; inside a GLB it
   would need a schema MAJOR (an older app loses the maps) and gains only the small 512 maps.
4. **Texture parameters follow *Model detail*** (512 / 1024 / 2048 by `wantedTextureSize()`, 1024 on a phone) – the
   flip card's picture shows at 1024 on a phone (≈ 80 % of the screen's width). **Recommendation: yes**; if a plugin is
   found that reads a texture's pixels (risk table), a parameter may opt out (`kind: "texture", pixels: true`, plugin API
   4.8) and gets the original.
5. **Backfill staging's Library and publish to staging (step 9b)?** `osct textures ktx2 --experience osct` adds `.ktx2`
   renditions to the Library files in WebGL use – additive, no relinking, the originals stay; a dry run's report comes
   to you first, and you publish. **Recommendation: yes**, as the first run of #304's KTX2 part.

## 10. Not verified while planning

- The browser build of `ktx2-encoder` (not run); encoding time and quality on real 2048 maps (step 0).
- That a 7.0 guard on `develop` accepts an unknown top-level field: the guard checks known fields only
  (`shared/guards/game-config.ts` reads `root.credits`, `root.groups` … by name; no root-key whitelist found), step 1
  proves it with a test.
- Whether any of staging's plugins reads pixels from a texture parameter (the plugin sources live in the instance, not
  the repository; the `flipCard` plugin is a content plugin).
- Bunny's content type for `.ktx2`, and whether staging serves brotli or gzip for `assets/basis/`.
- The WebGL-texture share of the 6.32.1 steps' bytes (step 7 reads it from the stored runs).
