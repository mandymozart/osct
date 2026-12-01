# #302 – KTX2 / Basis Universal for everything rendered in WebGL: plan (epic #305, stage 5)

Status: **#302a built** (6.33.0, branch `feature/302a-ktx2-reader` – "Build status" at the end); #302b open. The
plan was revised after the independent review (FIX) – the changes per finding are in "Review fixes". Base: `develop` at `5f342865` (6.32.1, content schema 7.0, #300 measured). Numbers:
`docs/performance.md` ("After the #300 fixes (6.32.1)", headless Edge, Slow 4G, 4× CPU, median of 3) and a local
encoder spike on 2026-12-01 (section 2).

## The rule this stage follows

Tilman, 2026-11-17 (#302, #305): each format for its own use – **KTX2 for everything inside the WebGL context**, AVIF for
the HTML interface (#303), the image tracker's targets keep a decodable image, videos stay video, sounds compressed
audio; **one source, the configuration names the right file per use.** And on #304 (Tilman, 2026-11-20): *the release
step is where the expensive encoding belongs* – the browser's WebP files are working copies; the delivery formats are
written "local or CI, not the browser, not the shared host". That second rule decides where encoding runs (section 3).

Why KTX2 at all: a JPEG / PNG / WebP texture is decoded to raw RGBA on the device and uploaded as such (4 B per pixel,
+⅓ for mipmaps). A Basis file is transcoded – in a worker – to a format the GPU keeps compressed: ETC2 / ETC1 on Android
(0.5 B per pixel opaque, 1 B with alpha), BC1 / BC3 on desktop (the same), ASTC 4×4 / BC7 for UASTC (1 B). A 1024²
colour map takes **5.33 MiB** as RGBA with mips and **0.67 MiB** as ETC1S → ETC2 – an eighth. The flip card's 2048²
picture takes **21.3 MiB** today.

## 1. Inventory: every WebGL texture loaded from a file today

From the code at `5f342865`. "Source": the **content build** (`/assets/content/…`, `scripts/src/lib/optimize-media.ts`)
or an **upload** to the Library (`/assets/<experience>/<asset>/v<n>.<ext>`, `server/api/src/Assets.php`, image rule #298
→ WebP in the browser, `editor/src/lib/browser-webp.ts`, `Images.php` as fallback), both served from the content CDN. In
the 6.31.0 baseline 24 of the run's 32 media requests were Library files. "This plan" says what each use gets.

| # | Use | Code (loader) | Format today | Quality levels | Source | This plan |
|---|---|---|---|---|---|---|
| 1 | **Model files** (glb/gltf assets, `api.loadModel`): their embedded maps | `engine/src/scene/assets.ts` `loadGltf()` → one shared `GLTFLoader` + `MeshoptDecoder`; `plugins.ts` `loadModel()` uses the same `loadGltf` | content build: JPEG/PNG ≤ 1024 px (`MAX_TEXTURE_SIZE`), meshopt, `.glb.gz`; upload: as uploaded | none – the texture set (#2) replaces the colour map | both | **originals** (decision 6); step 0 counts their maps so the GPU ratio is stated with and without them |
| 2 | **Texture sets** (#260): a model's colour map at 512 / 1024 / 2048 / 4096 | `engine/src/scene/model-textures.ts` `applyTextureSets()` → `TextureLoader`; preloaded by `PreloaderService.getSceneContent()` | upload: WebP (`fit=texture`, ≤ 4096, smaller levels computed in the browser, `texture-levels.ts`); content build: kept as authored | `wantedTextureSize()`: *auto* = 512 slow / saving data, **1024 on a phone**, 2048 else; *Model detail* by hand wins | both | **KTX2** (ETC1S, `flipY` false), one level per size file |
| 3 | **Image entities** (an `image` node's plane) | `assets.ts` `load()` case `image` → `TextureLoader`; `swapImageSrc()` on a quality change; `registerEntity("image")` in `entities.ts` | upload: WebP ≤ 2048; content build: JPEG ≤ 1200 (WebP with `OSCT_IMAGE_FORMAT=webp`) | #331 `levels` 512 / 1024 / 2048 by *Picture and video quality* (`GraphicsService.mediaSrc`) | both | **KTX2** (ETC1S, `flipY` true), one level per level file |
| 4 | **Texture parameters** of plugin specs – among them `flipCard.reveal` (entry `p3-2`, initial scene `s2-3`: a 2048² WebP, **837 KB**) | `engine/src/scene/textures.ts` `useFile()` → `makeFile()` → `ImageLoader` (one `Texture` per file, handed out at once, ref-counted, `holdFileLoads()` of #300) | upload: WebP ≤ 2048; or a content path | **none** – a texture value is a bare string (`shared/types/components.ts` `TextureValue`) | both | **KTX2** at 512 / 1024 / 2048 by *Model detail* (decision 4) |
| 5 | **Card flight** (#285, built-in) and **plugin card looks** (`card-looks.ts`, `registerCardLook` – they get the same `front` / `back` / `reveal` textures, `ar-scene.ts:311`) | `ar-scene.ts` `flyCard()` → three `TextureLoader` loads awaited together (`ar-scene.ts:302`); called by `ar-bridge.ts` (reader) and `stage-core.svelte.ts` (stage, front only) | front: the **target image** (already fetched by the tracker – 0 B); reveal: the entry picture level (also what the entry page shows next); back: the layout's cover sheet (`book-cover.ts`) | reveal: `imageLevels`; front / back: none | both | **originals** (decision 3) |
| 6 | **Look-around sky** (equirectangular) | `look-around/environment-assets.ts` → `TextureLoader`, no mipmaps | upload: WebP ≤ 2048 | none – always its own size | upload | **KTX2** at its own size, one level, no mipmaps (decision 5) |
| 7 | **Editor stage**: target prints, ghosts, surface reference images (#314) | `editor/src/lib/stage/mock-stage.ts` – one `TextureLoader` | targets as #5 front; references WebP ≤ 2048 (editor-only) | none | both | **originals** (the prints are the tracker's files; references never reach a reader). Content on the stage (#2–#4, #6) goes through the engine and gets KTX2 |
| 8 | **Editor model preview** (Library / Inspector) | `editor/src/lib/panels/model-preview.ts` – own `GLTFLoader` | as #1 | – | both | originals (GLBs stay as they are); gets the shared loader only if decision 6 ever puts KTX2 into a GLB |
| 9 | **Desktop landing's scan stage** (#355): its own renderer, the hero entity through an `AssetStore` (`ui/landing/scan-stage.ts:558`), the Mark through its own `TextureLoader` (`:804`) | `ui/landing/scan-stage.ts`, `LandingStage.svelte` | as #2–#4 | as the reader | both | **originals, no transcoder on the landing**: `AssetStore` gets an option `gpuVariants: false`, the landing passes it; the textures.ts path checks `ktx2Enabled()`, which the landing never turns on (no `setKtx2Support`) |
| 10 | **Plugin appearances** (`appearances.ts:34`, `AppearanceTarget.imageSrc`: the printed image as a URL a look loads itself) | the plugin's own loader | the target image | – | – | **originals** – a URL the plugin loads; not ours to change (no variant is offered there) |
| – | *Also originals:* `sandbox/card-flight` (a dev sandbox with its own `TextureLoader` and a fixture picture); the MCP server's `render_scene` opens the editor's render view, so it shows what the stage shows (#7). *Not files, out of scope:* canvas textures (`entities.ts`, `card-flight.ts`, `sky-sample.ts`), plugins' procedural textures, video textures, the stage's desk maps and HDRI, the camera feed | | | | | |

**Image tracker targets are not touched (checked in the code).** The tracker reads pixels: `makeImageTarget(imageSrc)`
(`engine/src/scene/xr8.ts:173`, a plain `new Image()`), `preparedImageTarget(recognition)` (`xr8.ts:216`), called from
`ImageTracker.imageTarget()` (`tracker.ts:525`); the preloader fetches the same URLs (`getTargetImages()`). Since the
target image's other uses (card front, stage prints, plugin appearances) stay on the original too, **no target image
gets a KTX2 variant at all** – nothing in this plan writes, names or loads one. Step 2b pins it with a test.

**What the existing plumbing gives.** `api.loadModel` and every asset model share `getGltfLoader()`. Texture parameters
all pass `textures.ts`, so plugins get KTX2 without a plugin API change – with the pixel-read caveat in the risk table.

## 2. What the spike showed (2026-12-01, local, not in the repository)

`ktx2-encoder@0.6.0` (MIT, `npm view`: published 2026-07-19, one maintainer; bundles Basis Universal `1b33fd50` of
2026-07-05 as a **non-threaded** WASM, 3.29 MB, Apache-2.0 notice in `THIRD_PARTY_NOTICES.md`), Node 22, on the fixture
`fixtures/demo/layout/sheets/cover-front@sharp.jpg` (862 × 1200, 184 KB JPEG), with mipmaps, sRGB:

| Mode | Time (one core) | Bytes | Same bytes twice | three 0.174's `basis_transcoder` reads it | Level 0 on the GPU |
|---|---|---|---|---|---|
| ETC1S, quality 128, effort 2 | 4.0–4.9 s | **125,925 B** (0.68 × the JPEG) | yes (sha256, 3 runs, one machine) | yes – ETC1, BC1, BC7, ASTC 4×4, RGBA32 all transcode | ETC1 / BC1 518 KB (RGBA32: 4.14 MB) |
| UASTC + RDO λ 1 + Zstandard | 45–90 s | 543,206 B (2.9 × the JPEG) | yes | yes | ASTC / BC7 1.04 MB |

So: **deterministic on one machine**, **the July-2026 encoder's files load in three 0.174's transcoder**, **ETC1S is not
bigger than JPEG** on a photographic picture, **UASTC is ≈ 3–4× the bytes and ≈ 15× the time**. The 862-px-wide image
is padded to 864 in blocks, but the file keeps 862 as its size (`getWidth()` = 862), so `texture.image.width` – what a
plane's aspect reads (`ar-scene.ts:304`, `mock-stage.ts:445`) – is the picture's own. Not checked: WebP sources, alpha,
a real 2048 map, quality by eye, the browser build, a second machine.

## 3. Policy

| Decision | Chosen | Why |
|---|---|---|
| Encoder | `ktx2-encoder`, **exact 0.6.0**, ETC1S and UASTC LDR 4×4 only (decision 1) | pure WASM: the same bytes in Node on every OS, no native binary in CI or on the host; glTF-Transform's `toktx` needs KTX-Software's native `toktx` installed |
| Codec per role | **ETC1S** (quality 128 unless step 0 says otherwise, mipmaps, sRGB) for every colour texture this plan converts; alpha kept (ETC1S with alpha → ETC2 RGBA / BC3, 1 B per pixel). **UASTC: no role in this stage** (the only text-carrying uses – card front, stage prints – stay originals) | bytes on Slow 4G ≈ WebP or less; GPU an eighth (a quarter with alpha). No normal / roughness map travels as its own file |
| Orientation | a variant records `flipY`: **false** for glTF maps (three sets `flipY = false` on them), **true** (encoded Y-flipped) for planes, texture parameters and the sky. The loader takes a variant only when its orientation matches the use, else the original | a `CompressedTexture` cannot be flipped on upload |
| Levels | texture-set sizes and #331 levels are separate files → **one level each**. Texture parameters → **512 / 1024 / 2048** (not above the source), chosen by `wantedTextureSize()` – *Model detail*, 1024 on a phone (decision 4). The sky → **its own size, one level** (decision 5) | gives the flip card its per-quality variant (deferred from #300) without changing a texture value's shape |
| Model files | **originals** (decision 6) | the bytes are in the texture sets (eight 2048 maps 3.95 MB in the baseline) |
| Card flight and card looks | **originals** (decision 3) | today the front costs 0 B (the tracker fetched it) and the reveal is the file the entry page shows next; KTX2 would add a `.ktx2` front and reveal per find besides the WebP, in front of the take-off (`flyCard` awaits all three loads) |
| Where encoding runs | **Node, the same WASM everywhere**: the content build (content files) and a CLI `osct textures ktx2` (Library files, through the API like `osct targets prepare`) – the CLI is the KTX2 part of #304. **Not on upload** in this stage (decision 2) | Tilman's #304 rule; the shared host runs no native binaries and PHP has no Basis encoder |
| On / off | one three-free `ktx2Enabled()` (`engine/src/scene/ktx2-switch.ts`): true where WebAssembly exists, the debug switch is not *off*, and no loader init has failed; **a failed transcoder init turns it off for the page** (warned once). The engine and the preloader both ask it, so they never pick different files | the preloader must not fetch the WebP while the scene loads the `.ktx2`, or the reverse |
| Fallback | no variant, the wrong orientation, *off*, or a failed KTX2 load / transcode → the original file, into **the same texture object** (section 3a) | an older configuration, a file the CLI has not reached, a device without WebAssembly |
| Transcoder | three's `basis_transcoder.js` + `.wasm` (0.174.0: 57 KB + 527 KB, **≈ 218 KB brotli / 260 KB gzip**), served unhashed from **`assets/basis/`** by a Vite plugin like `xr8Engine()` (client and editor). Fetched at the **first KTX2 load**, which the reader's first start holds until scan ready (section 3b). Service worker: a runtime route for `/assets/basis/` (cache-first), its cache named with the app's build (`osct-basis-<version>`), older ones deleted on activate – not precached (it would compete with the startup line) | lazily, and off the first scan's path |
| Loader code | `engine/src/scene/ktx2.ts` (KTX2Loader with ktx-parse, zstddec, WorkerPool ≈ 30 KB gzip) is **`import()`ed at the first KTX2 load** – not in the AR chunk's static graph. **One `KTX2Loader` per page** (three warns on several), `detectSupport()` with the first renderer that registers | the AR chunk stays as it is; the margins before scan ready are thin (2.66 of 2.7 MB, 17.61 of 18 s) |

### 3a. Texture identity: the placeholder and how it is filled

The review's blocker, checked: `makeFile()` (`textures.ts:127-135`) hands a plain `Texture` to every user at once and
fills its `.image` later; `swapImageSrc()` (`assets.ts:45-50`) swaps `.image` on a level change; plugins, materials and
`resolveTextures()` keep that object. `KTX2Loader` returns a **new** `CompressedTexture`. So the object a use holds must
stay, and its contents change:

1. **When `ktx2For()` names a variant** (it is synchronous: the variants are in the loaded configuration) and
   `ktx2Enabled()`, the file texture is created as a **`CompressedTexture` placeholder** (`mipmaps: []`, `image` 1 × 1,
   `version` 0 – three does not upload a texture of version 0, it samples nothing, as today's empty `Texture` does).
   Otherwise a plain `Texture`, as today.
2. **Fill on load** (`fillCompressed(target, loaded)`): copy `mipmaps`, `image` (`{ width, height }` – the picture's own
   size, so aspects hold), `format`, `type`, `colorSpace`, `minFilter`, `magFilter`, `generateMipmaps = false`,
   `flipY = false`, `premultiplyAlpha`, then `needsUpdate = true`; the loader's own object is dropped (never uploaded).
3. **Fallback morph** (variant failed, transcoder init failed): the placeholder becomes a plain texture in place –
   `isCompressedTexture = false` (three sets it as an own property in the constructor and reads it at upload),
   `mipmaps = []`, `generateMipmaps = true`, `flipY` as the use, `format = RGBAFormat`, `type = UnsignedByteType`,
   filters back to three's defaults, `image` = the decoded original, `needsUpdate = true`. One morph per texture, never back.
4. **Level swap** (*Model detail* or media quality changed – `AssetStore.refreshMedia()`, `refreshTextures()` and the
   texture parameters' refresh): the new level loads into a fresh object, then `target.dispose()` (frees the GPU copy:
   an immutable texture cannot change size), `fillCompressed(target, next)`. The materials keep `target`.
5. **Image assets** (`assets.ts` `load()` case `image`) and **texture sets** use the same `WebglTextureFile` helper, so
   all four uses share one code path (`engine/src/scene/webgl-texture-file.ts`, three, no `KTX2Loader` import).

**Proof against a real WebGL context** (happy-dom has none): a check page in the client's dev build
(`client/perf/textures.html`, step 7) run headless by `npm run perf:textures -- --check`, failing the command on any of:
a plugin texture parameter's object is the same before and after its KTX2 arrived and draws non-black pixels
(`readPixels` of a plane); a level swap 1024 → 512 → 1024 keeps the object and draws; a corrupted `.ktx2` morphs the
placeholder into the original and draws; no WebGL error (`getError()`) in any of them.

### 3b. Before scan ready

The review is right: `holdFileLoads()` covers only `textures.ts`, while the first scene's image entities, models and
texture sets load in `changeScene()` before tracking (`ar-scene.ts:693`, awaited). With KTX2 those loads would fetch the
transcoder before scan ready. **The hold is extended to every WebGL file of this plan** – the `WebglTextureFile` helper
asks the same hold – and image assets stop blocking `changeScene()`: with a variant, `load()` resolves with the
placeholder at once and fills it on release. This makes the code match the documented #300 policy ("Textures / images in
WebGL … current scene: first start: at scan ready", `docs/performance.md` "Loading policy"), which today only the texture
parameters follow. Models (GLB geometry, their own maps) still load before tracking, as today. **Without a variant
nothing changes** (an image without one keeps today's awaited load). Test: a first scene with an image entity and a
texture set – no `.ktx2` and no `assets/basis/` request while held, `changeScene()` not blocked by them, one request each
after release.

## 4. Content contract: a schema MINOR (7.1)

**Which compatibility rule applies.** RULES #10 is still the rule: *a MINOR never breaks an older app*; a MAJOR is where
an older app cannot load the book. MEMORY (2026-11-18, #319, and the "no backward compatibility" note) adds that before
Tokyo (Feb 2027) **no shims and no compatibility code are owed** – a MAJOR cut, a content migration and raising
`OLDEST_READABLE_SCHEMA_MAJOR` are allowed. The two do not conflict: this change is additive, so it is a MINOR and costs
nothing – a 7.0 app ignores the new field and loads what it loads today.

**New file variant or schema change?** A naming rule (`v1.webp` → `v1.ktx2`) does not work: the reader would have to
probe (Library files are not in `files.json`), and it cannot say orientation or levels. Fields beside each `src` would
need four shapes and cannot reach a texture parameter's bare string. So **one map keyed by the file**, the pattern of
`credits` (schema 2.33):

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

- Three-free, in `shared/types/` beside `textureSizeFor` / `mediaLevelFor`; the preloader (entry chunk) and the engine
  call the same function.
- **Who fills it** (the review's finding 3, checked: `Experiences::store()`, `Experiences.php:316-334`, writes only the
  content rows and drops other root fields; `ContentVersion::assemble()` rebuilds the configuration from tables):
  - Library files: `assemble()` from the new `texture_renditions` table (step 5), in drafts and publishes.
  - Content files (`/assets/content/…`, written by the content build): an import **keeps** the configuration's
    `variants` – `store()` writes them to a new `experiences.variants_json`, and `assemble()` merges them after
    `rewrite()` (the keys and the files get the `assets_base` like every content path; the `.ktx2` files travel with the
    import because they are in the version's `files.json`). Library renditions win on the same key.
- The guard checks the shape (`variantProblems`); the content build and the editor's API stay strict; `docs/content.md`
  "Schema and app versions" gets the 7.1 row.
- **The server's schema** (finding 4): `Editor::CONTENT_SCHEMA` (`Editor.php:33`, pinned by
  `mcp/test/php-rules.test.ts:176`) goes to `'7.1'` with the TypeScript constant. Stored rows say `content_schema =
  '7.0'` and `assemble()` writes the stored value (`ContentVersion.php:69`); a `Db::migrate` step marks every stored 7.0
  experience 7.1 (the pattern of `Migration7`, which only marked 6.x rows – nothing to rewrite), so drafts and publishes
  say 7.1 from the deploy on; `store()` already stores the current schema for a readable older import (`Experiences.php:327`).
- **The configuration names the right file per use:** the HTML interface keeps reading `src` / `levels` (and #303's
  `variants[src].avif` later); WebGL reads `variants[src].ktx2` – one source file, one key.

## 5. Targets

Measured with `npm run perf:baseline` (3 runs, 20 steps, the scan link) on staging after the merge **and** after the
Library backfill and Tilman's publish to staging (step 9b), against "After the #300 fixes (6.32.1)" and that run's stored
`summary.json` (`%TEMP%\osct-shots\300-fixes\`). GPU bytes and upload time come from the texture bench (step 7).

**Phases.** The first KTX2 load of the run is the flip card's picture (initial scene `s2-3`, a texture parameter, held
until scan ready), so the transcoder lands in the **loading window**, not in the steps.

| Metric (headless unless marked) | Today (6.32.1) | Target | Why this number |
|---|---|---|---|
| Transfer → scan ready | 2.66 MB, 56 req. | **≤ 2.7 MB**, ≤ 56 req., **no `.ktx2` and no `assets/basis/` request before scan ready** | the extended hold (3b); `ktx2.ts` is `import()`ed at the first KTX2 load |
| Scan ready | 17.61 s | ≤ 18 s | nothing new before it |
| Transcoder (`assets/basis/`) | – | **≤ 270 KB**, requested after scan ready, once per run | 218 KB brotli / 260 KB gzip measured |
| Flip-card picture (window) | 857 KB (WebP 2048) | **≤ 300 KB** (ETC1S, 1024 under the phone emulation) | a quarter of the pixels; ETC1S ≤ the source's bytes in the spike |
| Loading window transfer (−0.3 … +10 s) | read from the stored 6.32.1 runs | **≤ today − 0.25 MB** | −0.56 MB (picture) + 0.27 MB (transcoder) ≈ −0.29 MB |
| WebGL-texture bytes of the 20 steps (`texture` kind + the `image` requests that are WebGL uses, same files) | read from the 6.32.1 runs in step 7 (≈ 1.5 MB) | **≤ 1.10 ×** today's for the same files | spike 0.68 × JPEG; WebP ≈ 25–35 % under JPEG → ETC1S ≈ WebP ± 10 % |
| Bytes of the 20 steps | 9.33 MB | **≤ 9.5 MB** | 9.33 + ≤ 0.15 (the line above); the transcoder is in the window and cached |
| Transcode format (bench, headless Edge) | – | **every `.ktx2` gets a compressed format** (BC1 / BC3 / BC7 on the desktop GPU); the bench **fails on RGBA32** | the loader's fallback to RGBA32 would hide a missing format |
| GPU bytes of the converted textures (bench, from the GL upload calls) | all RGBA8 + mips | **≤ 25 %** of today's (BC1 12.5 %, BC3 25 %) | 0.5 / 1 B against 4 B per pixel. Reported twice: the converted files alone, and with the GLB-embedded maps of the same scenes (unchanged, counted in step 0) – no target for the second |
| Main-thread time to put one 1024 map on the GPU (bench, 4× CPU, median of 10) | measured in step 7 | **direction only headless** (KTX2 < original); pass / fail on the S22 | Edge's formats and driver are not the phone's |
| TBT-like, FCP → scan ready | 2.16 s | ≤ 2.2 s | no regression |
| JS heap after 20 steps / WebGL textures · buffers · VAOs | 11.23 MB / 26 · 10 · 3 | ≤ 12 MB / unchanged | no leak |
| Fallback | – | *KTX2 off* gives today's requests and bytes (±1 %); `--check` (3a) passes | the originals still work |
| Landing | – | no `.ktx2` and no `assets/basis/` request on the desktop landing (unit test of `ScanStage` with variants in the configuration) | finding 2a |
| Content build determinism | – | two builds of the fixtures in CI → identical `.ktx2` bytes; step 0 compares the workstation's hash with CI's once | CI proves one machine; the cross-machine check is one comparison |
| **Card flight** (decision 3: KTX2) – **phone only** | found → take-off: today's (the front from the tracker's cache, 0 B) | **found → take-off ≤ today's + 100 ms, and the bytes per find** (front + reveal + back `.ktx2`, the transcoder cached) on the S22 | the card's three loads are awaited before the take-off; the whole-book download carries the card's `.ktx2` files |

**Only the phone (S22, then an iPhone) can confirm:** GPU bytes with tracked entities (the baseline harness with
`--cdp`, the book in front of the camera – the bench's GL hooks injected there too), the transcode format the phone gets
(ETC2 / ASTC, logged by the debug overlay), **main-thread upload time per map (pass: ≤ 25 % of the original's)**,
transcode time, frame time with an entity in view (#40), and **quality by eye** of 1024 ETC1S maps and the flip card's
picture. If decision 3 goes to KTX2: found → take-off time ≤ today's + 100 ms and bytes per find on the phone. Nowhere
measurable: the driver's real allocation – bytes are format × size per level (WebGL has no memory query; `renderer.info`
counts objects; `WEBGL_debug_renderer_info` names the GPU).

## 6. Build steps

One branch `feature/302-ktx2`, merged once (9a), one bump: **MINOR** (schema 7.0 → 7.1, RULES #23). Every step ends with
`npx tsc --noEmit` and `npx vitest run` in the packages it touches (`editor/` whenever engine code the stage uses changed,
`ui/` tests for the landing; `mcp/` and `php server/tests/api-test.php` when the API changes; `npm run schema:lock` in
`scripts/` after a `shared/` change). **Before the merge the only performance proof is local** (unit tests, the fixture
build, the bench and `--check` on local files); the staging measurement needs the Library's variants, which exist only
after step 8 ran there (9b).

| # | Step | Files | Proof / acceptance | Before merge? | Est. |
|---|---|---|---|---|---|
| 0 | **Lock the encoder settings on real files.** Pin `ktx2-encoder` exact `0.6.0` in `scripts/` (`npx npm@latest install` – local npm 11.4.2 crashes on some installs; `npm ci` is fine). From staging's CDN: the eight 2048 maps of the baseline (at 1024 and 2048), the flip-card picture (512 / 1024 / 2048), one sky, **one picture with transparency**; WebP sources decoded with `@jsquash/webp`. ETC1S q 96 / 128 / 160: bytes, time, sha256 twice, transcode with three 0.174's transcoder (the spike's check), side-by-side PNGs. **Count the GLB-embedded maps** (normal, roughness, emissive …) of the 20 steps' models (glTF-Transform `inspect`) with their GPU bytes. Run the fixture encode on the workstation and note the hashes for CI's comparison | `scripts/package.json`, lock file, `docs/performance.md` ("KTX2 encoder settings") | the table; same bytes twice; every file transcodes; alpha kept; one quality chosen, written as `KTX2_SETTINGS` in `shared/api/images.ts` (beside the image rule, not the contract) | yes | 50 |
| 1 | **Contract 7.1, both sides.** `shared/types/variants.ts` (`FileVariants`, `ktx2For`), `GameConfiguration.variants?`, the guard (`variantProblems`), `CONTENT_SCHEMA_VERSION` 7.1 with its history line, `docs/content.md` row, schema lock; `Editor::CONTENT_SCHEMA = '7.1'` and the pinned value in `mcp/test/php-rules.test.ts`; the `Db::migrate` step marking stored 7.0 experiences 7.1 | `shared/types/variants.ts`, `shared/types/game-config.ts`, `shared/guards/game-config.ts`, `shared/content-schema.json`, `docs/content.md`, `server/api/src/Editor.php`, `server/api/src/Db.php` (+ a `Migration7_1` beside `Migration7.php`), `mcp/test/php-rules.test.ts`, tests | guard tests (valid, wrong shape, a configuration with `variants` passes **a copy of the 7.0 guard** – the MINOR proven); `ktx2For` tests (level = `mediaLevelFor`, orientation mismatch / none → undefined); API test: a stored 7.0 experience reads 7.1 after migrate, its draft says 7.1 | yes | 55 |
| 2a | **Engine: the KTX2 machinery.** `ktx2-switch.ts` (three-free `ktx2Enabled()`, the debug switch, *off* on a failed init); `webgl-texture-file.ts` (the placeholder, `fillCompressed`, the fallback morph, the level swap – 3a; asks the hold – 3b); `ktx2.ts` (`KTX2Loader` singleton, `setKtx2Support({ transcoderPath, renderer })`, loaded by `import()` from `webgl-texture-file.ts`); the Vite plugin `basisTranscoder()` (client and editor: dev middleware + `emitFile`, like `xr8Engine()`), `isAssetFileOf` excludes `assets/basis/`; the service worker's `assets/basis/` route and its build-named cache | `engine/src/scene/ktx2-switch.ts`, `webgl-texture-file.ts`, `ktx2.ts` (new), `textures.ts` (the hold shared), `engine/src/content/game-config.ts`, `client/vite.config.js`, `editor/vite.config.ts`, `client/sw/service-worker.ts`, `client/src/__tests__/entry-chunk.test.ts`, tests | unit tests with a fake loader: placeholder → fill keeps the object; failure → morph; level swap disposes and refills; held → nothing fetched, release → one request; a failed init turns `ktx2Enabled()` off; `entry-chunk.test.ts` passes and a **second walk from the AR chunk's entry** (`components/ar-bridges/ar`) asserts no `KTX2Loader` / `ktx2.ts` in its static graph | yes | 70 |
| 2b | **Engine: wire every converted use.** `assets.ts`: `getGltfLoader()` stays as it is (decision 6); image `load()` and `swapImageSrc()` through `WebglTextureFile` (non-blocking with a variant, 3b); `AssetStore` option `gpuVariants` (default true; the landing passes false); `model-textures.ts` `loadFile` (`flipY` false); `textures.ts` `makeFile()` image branch (levels by `wantedTextureSize()`); `environment-assets.ts` sky (one level, no mipmaps); `ArScene` registers its renderer with `setKtx2Support()` (reader only – the option the hold already uses); `flyCard()` unchanged (originals). Debug overlay row *KTX2: auto / off* (stored per device, as the recognition override) | `engine/src/scene/assets.ts`, `model-textures.ts`, `textures.ts`, `look-around/environment-assets.ts`, `ar-scene.ts`, `ui/landing/scan-stage.ts`, the debug overlay, tests | engine tests: each use takes the variant at the right level and orientation, else the original; a first scene with an image entity and a texture set is not blocked and fetches nothing while held (3b); **the tracker's `makeImageTarget`, `getTargetImages` and `flyCard`'s three loads never see a `.ktx2`**; `ScanStage` with variants loads originals and never imports `ktx2.ts`; editor stage tests pass | yes | 60 |
| 3 | **Preloader and whole-book download take the same file.** `getSceneContent()` maps the WebGL files **it already lists** – image assets and their levels, texture-set sizes – through `ktx2For()` when `ktx2Enabled()`, with the engine's wanted size and orientation. **No new preload class:** texture-parameter files (the flip card among them) and the sky are not listed by the window preload or the whole-book download today (`PreloaderService.ts:49-69`) and stay so – adding them would change the #300 policy (video values, the 6 MB cap) and belongs to #480 / #304. `getExperienceContent()` adds `assets/basis/basis_transcoder.{js,wasm}` explicitly when the content has variants and KTX2 is on, so the whole-book download works offline | `client/src/services/PreloaderService.ts`, tests | tests: a scene with variants preloads `.ktx2` for its image assets and texture sets and the originals for HTML uses (entry pictures, targets); *off* → today's list; the download lists the transcoder once | yes | 30 |
| 4 | **Encoding on import (content build).** `optimize-media.ts` `writeKtx2Variants(dir, config)` – one walk shared with step 8 (`scripts/src/lib/webgl-uses.ts`): texture-set sizes, image assets and their levels, file values of texture parameters, the sky; each with its orientation and levels (≤ its own size), written as `<name>.<level>.ktx2`, `variants` added to the configuration; deterministic (non-threaded WASM, pinned version, no timestamps); behind `OSCT_KTX2=1` until 9b, then on by default. Reports bytes per file and the encoding time. Fixtures: one model with a texture set, one image node, one texture parameter, one transparent picture | `scripts/src/lib/webgl-uses.ts` (new), `optimize-media.ts`, `scripts/src/index.ts`, `scripts/test/…`, `fixtures/content/…`, `.github/workflows/checks.yml` (build twice, compare) | tests of the walk (paths, orientation, levels; target images and entry pictures never listed); a fixture build with `variants` passing the guard; CI: identical bytes twice; encoding time printed (< 1 min expected) | yes | 60 |
| 5 | **Variants through the API (no encoding on the server).** (a) Library: table `texture_renditions (revision_id, level, flip_y, path, url, size, sha256)` beside `sample_renditions` (both schema files), `POST /editor/experiences/{id}/assets/{asset}/renditions/ktx2?level=&flipY=` (editor token; body checked: KTX2 magic, BasisLZ or UASTC, level ≤ the source's longest side, ≤ `ASSET_MAX_BYTES`), stored at `assets/<exp>/<asset>/v<n>.<level>.ktx2`; a replace makes a new revision (renditions stay with the old one), delete removes them. (b) Content files: `Experiences::parse()` / `store()` keep an import's `variants` in `experiences.variants_json`. (c) `assemble()` merges both into `variants` (content keys after `rewrite()`, Library wins), only for URLs the configuration names, and adds the rendition sizes to `files.json`; `PublishJob` and `Export` carry the files as they carry sample renditions; the asset list shows which levels exist | `server/api/src/TextureRenditions.php` (new), `Assets.php`, `Experiences.php`, `ContentVersion.php`, `PublishJob.php`, `Export.php`, `server/api/db/schema.*.sql`, `server/api/index.php`, `server/tests/api-test.php`, `shared/api/editor.ts`, `mcp/` if the asset summary changes | API tests: upload accepted / refused; an imported configuration's `variants` survive `store()` and come back rewritten from `assemble()`; Library renditions appear only for used URLs; replace drops them; publish copies the files; the assembled draft passes the 7.1 guard | yes | 85 |
| 6 | **Editor: renderer and model preview.** The stage registers its renderer with `setKtx2Support()` (content on the stage then gets KTX2 through the engine); prints, ghosts and references stay on `mock-stage.ts`'s own loader (originals); the editor's Vite build serves `assets/basis/` (2a's plugin); the model preview stays as it is (decision 6). `render_scene` (MCP) shows the stage, so it follows | `editor/src/lib/stage/stage-core.svelte.ts`, `mock-stage.ts` (comment only), editor tests | editor tests: an image entity with a variant on the stage loads the `.ktx2`; a target print never | yes | 20 |
| 7 | **The harness sees KTX2; the bench and the WebGL check.** `kinds.ts`: `.ktx2` leaves `model` (`kinds.ts:94`) for a new kind **`texture`**, which **joins `CONTENT_KINDS`** (`kinds.ts:149`) so `firstWindowContent` and `stepsFoundLoaded` keep counting it; `assets/basis/` → `js`; `--rescore` of the stored runs unchanged (none has a `.ktx2`). New `scripts/perf/textures.ts` (`npm run perf:textures`, plain Node + CDP like `baseline.ts`, Edge on 9333–9399, a Vite preview on 5174–5199 that it stops): `client/perf/textures.html` (dev build only) loads a list of files – the 20 steps' WebGL files as the phone emulation chooses them – as originals and as KTX2 under 4× CPU; per file: transfer, **the transcode format** (fail on RGBA32), main-thread time until `renderer.initTexture()` returned, GPU bytes from hooked `texImage2D` / `texStorage2D` / `compressedTexImage2D` (format × size per level); GLB-embedded maps of the same scenes added from step 0's count for the second ratio. `--check` runs 3a's real-WebGL proofs | `scripts/perf/kinds.ts`, `scripts/perf/textures.ts` (new), `scripts/test/perf-kinds.test.ts`, `client/perf/textures.html` (+ a module), `scripts/package.json`, `docs/performance.md` (method) | unit tests: the byte formula per GL format (RGBA8, ETC2, ETC2 RGBA, BC1, BC3, BC7, ASTC 4×4, mips), `.ktx2` → `texture` ∈ `CONTENT_KINDS`; a local bench run on fixture files (direction); `--check` green | yes | 65 |
| 8 | **`osct textures ktx2`: the Library's variants (the KTX2 part of #304).** `--experience <id> [--dry-run] [--force]`: reads the draft through the API, finds the Library files in a WebGL use with step 4's walk, downloads each source once, encodes the missing levels in Node with step 0's settings, uploads them (step 5a). Idempotent. **The dry run lists files, levels, estimated bytes and the estimated encoding time** (files × step 0's seconds per level). Writes renditions only – no relinking, no publish | `scripts/src/cli.ts`, `scripts/src/lib/textures-ktx2.ts` (new, beside `targets-prepare.ts`), tests, `docs/content.md` (the command) | tests with a fake API (listed, skipped, uploaded); dry run and a real run against the **local** API with the fixture experience; the local stage then loads the `.ktx2` (network tab) | yes (local API) | 45 |
| 9a | **Merge.** Merge `origin/develop`, bump MINOR, CHANGELOG, CI green, merge into `develop` → staging deploys (the 7.1 migrate runs) | version files, `docs/CHANGELOG.md` | CI; `/api/health` shows the version; a staging draft says 7.1 | – | 20 |
| 9b | **Backfill, publish, measure, write down** (docs only, no bump). With Tilman's yes (decision 7): the dry run on staging's `osct`; **gate: the estimated encoding time and bytes go to Tilman first; over 60 min of one core the run is split per scene range or run in parallel processes**; then the run; **Tilman publishes** to staging (an AI token never publishes). Then `npm run perf:baseline` (3 runs) and `npm run perf:textures`: an "After #302" column in `docs/performance.md`, every target of section 5 met / missed, the WebGL row of "Loading policy" (formats, levels of texture parameters, the extended hold), the encoder table; `OSCT_KTX2` on by default (a one-line `scripts/` change → the next shipped change, or its own PATCH). After the S22 session: the S22 column and the look | `docs/performance.md`, `docs/content.md`, `agents/MEMORY.md` | the tables | **no – after the merge and Tilman's publish** | 50 |

**Total: 610 min (10 h 10 m).** Not counted: the S22 / iPhone session with Tilman (≈ 30 min inside the #40 session) and
the independent build review.

Order: 0 first; 1 → 2a → 2b → 3 is the reader's chain; 4 needs 0, 1; 5 needs 1; 6 needs 2a; 7 can run beside 2a–6
(its `--check` needs 2a); **8 needs 0, 4 (the shared walk) and 5**; 9a, then 9b.

**This is well over the epic's calibrated 6 h (360 min).** The review's fixes added ≈ 100 min (the placeholder and the
real-WebGL check, the extended hold, keeping imported variants, the server schema). Ways to fit: (a) step 4 (content
build) and 5b (imported variants) to #304 – on staging most WebGL files are Library files, which step 8 covers; content
files then stay originals and are **excluded from the targets** (named in 9b) → ≈ 535; (b) also step 7's bench reduced to the
`kinds.ts` change and `--check` (GPU bytes then from the formula and on the S22) → ≈ 505; (c) split the stage into two
merges: **#302a** = 0, 1, 2a, 2b, 3, 7 (reader and contract, testable with fixtures, ≈ 330) and **#302b** = 4, 5, 6, 8,
9b (encoding and the Library, ≈ 260), each with its own 9a merge (+20). **Recommended: (c)** – each half fits a calibrated L stage, 302a ships nothing
visible (no variants exist yet) and can merge safely, and the measurement waits for 302b.

## 7. Risks

| Risk | Where | Mitigation |
|---|---|---|
| Encoder newer than the transcoder (Basis 2.x encoder, three 0.174's transcoder) – new Basis formats are unreadable by an older transcoder | 0, 4, 8 | only ETC1S and UASTC LDR 4×4 are written (constants); step 0 transcodes every file with three's transcoder (the spike did) |
| `ktx2-encoder` is 0.x with one maintainer | 0 | exact pin; the WASM is upstream Basis built unmodified (its notice names the commit) – if the package stalls, the same WASM can be built from upstream; decision 1 |
| Morphing a placeholder (`isCompressedTexture` flipped) relies on three internals | 2a | one helper, pinned by 3a's real-WebGL `--check`; a three upgrade runs it |
| Upside-down textures | 2b | `flipY` per variant; mismatch → original; a test per use |
| A plugin reads pixels of a texture parameter (`texture.image` drawn to a canvas) – a `CompressedTexture` has none; RULES #41 | 2b | before the merge, read staging's 17 plugins (export or MCP `get_plugin`) for `.image` on texture parameters; if one does, the opt-out of decision 4. Card looks are not affected (decision 3: originals) |
| The first scene's image entities now show after scan ready (with a variant) | 3b | the documented #300 policy already says so; tracking cannot find anything before scan ready; the placeholder fills at once on release |
| Bytes rise on Slow 4G | 0, 9b | ETC1S at parity in the spike; target ≤ 1.10 ×; else lower quality or keep the role on WebP |
| Encoding time (≈ 4 s per 1200 px ETC1S on one core) | 4, 8, 9b | the content build has few files; the CLI's dry run estimates and 9b gates on it |
| Two copies of a file in the HTTP cache | 3 | `ktx2For` + `ktx2Enabled()` shared; a test; the harness's `local` row shows repeats |
| The transcoder's 218–260 KB at the first KTX2 load (≈ 1.1–1.3 s of Slow 4G) | 2a | after scan ready only; build-named SW cache |
| Cross-machine determinism | 4 | WASM without threads or relaxed SIMD should give the same bytes on Windows and Linux; step 0 compares once; CI then proves only its own machine |
| CDN content type for `.ktx2` | 5 | the loader reads an `arraybuffer`; the type does not matter |

## 8. What this stage does not do

| Left to | What | Why not here |
|---|---|---|
| #304 release step | the bulk run over every experience, relinking, unused files, AVIF and videos; reuses step 8's command and step 4's walk | its own dry run / report cycle |
| #303 AVIF | `variants[src].avif` for the HTML interface | the map takes it as another MINOR |
| #480 / #304 | texture parameters and the sky in the window preload and the whole-book download | a #300 policy change (section 6, step 3) |
| decision 6 | KTX2 for model files | the bytes are in the texture sets |
| #40 frame rate | frame time with entities | the phone |
| (noted only) | the editor's desk maps and HDRI; normal / roughness maps as their own files; target images in WebGL (card, stage, appearances) | editor-only, none travel, or the tracker's file |

## 9. Open decisions for Tilman

1. **Encoder: `ktx2-encoder@0.6.0` (WASM) instead of glTF-Transform's `toktx`, which the issue names?** `toktx` calls
   KTX-Software's native `toktx` binary: well maintained (Khronos), but a native install in CI and on every machine
   that encodes, and no browser path. `ktx2-encoder` is 0.x with one maintainer, but it is the unmodified upstream Basis
   encoder as WASM – the same bytes everywhere (spike), installed by npm, rebuildable from upstream if it stalls.
   **Recommendation: `ktx2-encoder`, pinned exactly.**
2. **Encode on upload, or only in Node (content build + `osct textures ktx2`)?** Your #304 note: delivery formats are
   made "local or CI, not the browser, not the shared host". The host cannot; the browser could (the same WASM in a
   worker, 3.3 MB loaded only to encode, ≈ 15–20 s per 2048 map). **Recommendation: Node only**; a newly uploaded file
   shows its original until the next CLI run. On-upload KTX2 later is ≈ 75 min (the sample encoder's worker pattern, #437).
3. **The card flight (and plugin card looks): KTX2 or originals for front, reveal and back?** Today the front costs 0 B
   (the tracker fetched it) and the reveal is the file the entry page shows next; KTX2 would add a `.ktx2` front and
   reveal per find, in front of the take-off, for a card on screen for a few seconds. **Recommendation: originals.** If
   KTX2: a phone target for found → take-off time and bytes per find, and the card files join the whole-book download.
4. **Texture parameters follow *Model detail*** (512 / 1024 / 2048, 1024 on a phone) – the flip card's picture shows at
   1024 on a phone. **Recommendation: yes**; if a plugin reads a texture's pixels, a parameter may opt out
   (`kind: "texture", pixels: true`, plugin API 4.8) and gets the original.
5. **The sky's level: its own size (2048 today), or *Model detail* too?** It surrounds the reader; at 1024 an
   equirectangular sky is visibly soft. **Recommendation: its own size, one level** (KTX2 still saves 7/8 of its GPU
   memory). The card back stays an original (decision 3).
6. **KTX2 for model files?** Three options: (a) originals (now); (b) a second GLB with `KHR_texture_basisu` maps named
   as `variants[glb].ktx2` – a MINOR, a 7.0 app loads the original GLB; (c) KTX2 inside the one GLB – a MAJOR (an older
   app loses the maps), which the pre-Tokyo rule would allow. **Recommendation: (a) now** – the bytes are in the texture
   sets; (b) when step 0's count of embedded maps shows they matter.
7. **Backfill staging's Library and publish (step 9b)?** `osct textures ktx2 --experience osct` adds `.ktx2` renditions
   – no relinking, the originals stay; the dry run's files, bytes and **encoding time** come to you first, and you
   publish. **Recommendation: yes**, as the first run of #304's KTX2 part.

## 10. Not verified while planning

- The browser build of `ktx2-encoder`; real 2048 maps, WebP and transparent sources; quality by eye (step 0).
- The same encoder bytes on a second machine (step 0 compares with CI once).
- That the 7.0 guard accepts an unknown top-level field: the guard reads known fields by name (`root.credits`,
  `root.groups` …, `shared/guards/game-config.ts`), no root-key whitelist found; step 1 proves it.
- Whether a staging plugin reads pixels from a texture parameter (plugin sources live in the instance).
- That the placeholder morph works in three 0.174 – the design reads three's source (`isCompressedTexture` as an own
  property, no upload at version 0); step 2a's `--check` proves it.
- Bunny's content type for `.ktx2`; brotli or gzip for `assets/basis/` on staging; the WebGL share of the 6.32.1 steps'
  bytes and the 6.32.1 window total (step 7 reads them from the stored runs).

## Review fixes (independent review 1: FIX)

Every finding was checked in the code at `5f342865`; the line numbers the review gave hold.

1. **Blocker, texture identity – accepted.** New section 3a: a `CompressedTexture` placeholder when `ktx2For()` hits,
   filled in place (mipmaps, format, type, filters, size); a fallback morph into a plain texture; a level swap that
   disposes and refills; one helper for texture parameters, image assets and texture sets; a real-WebGL `--check`
   (plugin parameter, level swap, failed transcode) in step 7, since the test layers have no WebGL (happy-dom).
2. **Inventory – accepted.** (a) The landing's scan stage is row 9: originals, `AssetStore` option `gpuVariants: false`,
   no transcoder, a test. (b) Plugin appearances' `imageSrc` stays original (row 10). (c) Card looks get the card's
   textures – with decision 3's originals they carry no pixel-read risk; the risk table says so. Nits: `sandbox/card-flight`
   and MCP `render_scene` are named.
3. **Variants through the API – accepted, both halves.** `store()` keeps an import's `variants` (`variants_json`),
   `assemble()` merges them rewritten with `assets_base`, Library renditions win (step 5b/c). Option (a) of the fit list
   moves this to #304 and then **excludes content files from the targets explicitly**.
4. **Server schema – accepted.** `Editor::CONTENT_SCHEMA` and its pin in `php-rules.test.ts` are in step 1, with a
   migrate step marking stored 7.0 rows 7.1.
5. **Before scan ready – accepted.** (a) Section 3b extends the hold to every WebGL file of this plan and makes an image
   asset with a variant non-blocking, matching the documented #300 policy; test with an image entity in the first scene.
   (b) `ktx2.ts` is `import()`ed at the first KTX2 load; the chunk test walks the AR chunk too.
6. **Card flight – accepted as decision 3**, recommending originals; the phone target and the whole-book download are
   stated for the KTX2 option.
7. **Preloader – accepted, wording fixed.** Step 3 converts only what `getSceneContent()` already lists; texture
   parameters and the sky are not added (that would be a #300 policy change, left to #480 / #304). `assets/basis/` gets an
   explicit place in the whole-book download and a service-worker route with a build-named cache.
8. **Targets – accepted.** Steps ≤ 9.5 MB with the transcoder moved to the window (the flip card is the first KTX2 load);
   a window target; the bench records the transcode format and fails on RGBA32; upload time is a direction check
   headless, pass / fail on the S22; step 0 counts GLB-embedded maps and the GPU ratio is reported with and without them;
   `texture` joins `CONTENT_KINDS`.
9. **Levels, alpha, backfill – accepted.** Sky level is decision 5; card back, card front and the stage's prints stay
   originals (no level rule needed); a transparent sample in step 0; the dry run's encoding time is 9b's gate.
10. **Decisions – accepted.** Added: encoder (1), card flight (3), sky level (5); decision 6 gained the MINOR option
    (a `variants[glb].ktx2` GLB).
11. **Nits – accepted.** Step 2 split into 2a / 2b; "8 needs 4" in the order (they share `webgl-uses.ts`); one three-free
    `ktx2Enabled()` that turns off on a failed init; the 862 → 864 padding does not change the size planes read (the file
    keeps 862, spike); CI determinism is one machine, step 0 compares once across machines.

**Rejected:** none. One change goes further than the review asked: since the card and the stage's prints stay originals,
UASTC has no role left in this stage, and the old decision 2 (ETC1S vs UASTC for printed pages) is gone.

## Recheck (independent review 2: PASS, 2026-12-01)

All 11 findings resolved, no new blocker. Checked against three 0.174 (`WebGLTextures.js`: cache key, `dispose()` before
a refill at another size, `isCompressedTexture` as an own property). Four conditions go into the build brief:

1. **Unfilled placeholder (§3b).** With a variant, `load()` resolves at once on every scene switch, so a found image
   plane would draw black until the `.ktx2` arrives. Make it non-blocking only while held, or keep the mesh hidden
   until `fillCompressed`.
2. **Texture sets keep the old map until the fill (§3a.5).** `applyTextureSets` (`model-textures.ts:47-72`) must await
   the fill, not the placeholder, or the model loses its embedded map while downloading.
3. **Landing opt-out vs `ktx2Enabled()`.** "No renderer registered" means "use the original" and does not count as a
   failed init; the shared file map in `textures.ts` is keyed by the variant choice, not only `src`. Otherwise a
   desktop landing (or the editor's `LandingStage.svelte`) turns KTX2 off for the whole page.
4. **#302a brings its own `.ktx2` fixtures**: one valid, one corrupted, from step 0's encoder, for step 7's `--check`
   and bench (fixture variants otherwise only arrive with step 4 in #302b).

Window row: the `import()`ed `ktx2.ts` chunk (~30 KB gzip) also lands in the loading window; margin ≈ 10 KB.

## Tilman's decisions (2026-12-01) – these override §3, §5, §6 and §9 where they differ

1. **Encoder: `ktx2-encoder` exact 0.6.0** – yes.
2. **Encode on upload: yes.** The aim is KTX2 for every uploaded WebGL texture. First choice: the same WASM encoder in a
   browser worker on upload (like #298's WebP conversion). Fallback where that cannot run (no WebAssembly / worker,
   encode fails): glTF-Transform's KTX2 path on the server side (staging runs Docker since Kamal, so a native `toktx`
   in the image is possible). Belongs to #302b (≈ +75 min).
3. **All textures KTX2 – card flight and card looks included.** "We want all textures to use the smaller, higher
   performant textures." The card front gets a WebGL copy of the target image (the tracker keeps reading the original
   – §1's tracker rule is unchanged), the reveal and the back get variants; the stage's prints too. Step 0 decides
   ETC1S vs UASTC for text-carrying images (front, prints) by eye. Add the phone-only target: found → take-off time and
   bytes per find. The whole-book download takes the card's `.ktx2` files. **Exception kept: the landing scan stage**
   stays on originals – it is the first page and must not pull the ≈ 260 KB transcoder (overrule if wanted).
4. **Texture parameters follow *Model detail* – no per-parameter opt-out.** The opt-out only existed for a plugin that
   reads a parameter's pixels (canvas / `getImageData` on `texture.image`), which a compressed texture cannot give.
   Build: check staging's plugins; if one reads pixels, fix that plugin instead of adding an opt-out, and document in
   the plugin API that texture parameters are GPU textures.
5. **The sky gets levels too** – 512 / 1024 / 2048 / 4096 (not above the source), chosen by `wantedTextureSize()` like
   every other texture.
6. **Model files: originals now**, a KTX2 GLB as a MINOR later if step 0's count says the embedded maps matter – yes.
7. **Backfill staging's Library and publish: yes**, gated on the dry run's time and bytes; Tilman publishes.

Split: **#302a** = steps 0, 1, 2a, 2b (now with the card flight, card looks, stage prints and the sky's levels), 3, 7;
**#302b** = steps 4, 5, 6, 8, 9b plus encode on upload (decision 2).

## Build status (#302a, 2026-12-01)

- [x] **Step 0** – encoder pinned (`ktx2-encoder` 0.6.0 exact, scripts/), settings `KTX2_SETTINGS` (shared/api/images.ts),
  the table in docs/performance.md "KTX2 (#302a)". Notes below.
- [x] **Step 1** – schema 7.1 (`shared/types/variants.ts`, guard, `docs/content.md` row, schema lock), `Editor::CONTENT_SCHEMA`
  7.1, `Migration7_1` (+ api-test). The "copy of the 7.0 guard" test is replaced by two checks: a 7.0 app accepts 7.1
  (`checkContentCompatibility`), and the guard has no root-field list (an unknown root field passes) – copying the
  512-line guard was not worth it.
- [x] **Step 2a** – `ktx2-switch.ts`, `file-hold.ts`, `webgl-texture-file.ts`, `ktx2.ts` (`import()`ed), Vite plugin
  `basisTranscoder()` (client; the editor's dev server serves three's copy, a deployed editor uses the reader's), SW
  route + build-named cache, `isAssetFileOf` excludes `assets/basis/`, entry-chunk tests (entry, AR chunk, landing).
- [x] **Step 2b** – with Tilman's decisions: image assets (non-blocking only while held – condition 1), texture sets (the
  old map stays until the fill – condition 2), texture parameters (Model detail levels, swapped in place on a change, no
  opt-out), the sky (Model detail levels, no mipmaps; not swapped on a later change), the card flight's three pictures
  (so plugin card looks too), the editor stage's prints and ghosts (the stage registers its renderer – a part of step 6
  moved here for the prints), the landing on originals (`gpuVariants: false`, no renderer – condition 3, the file map is
  keyed by the choice), debug overlay *KTX2 Auto / Off*.
- [x] **Step 3** – the preloader maps image assets and texture-set sizes through `ktx2For`; the whole-book download adds
  the card's `.ktx2` files (front, reveal, back) and the transcoder once.
- [x] **Step 7** – `kinds.ts` (`texture` ∈ `CONTENT_KINDS`, `assets/basis/` → js), `npm run perf:textures` (`--check` and
  the bench), `client/perf/textures.html`, committed fixtures `client/perf/fixtures/` (a valid KTX2 at 1024 and 512, a
  corrupted one – condition 4; the page's own fixture configuration carries their variants).
- [ ] #302b: steps 4, 5, 6 (the model preview), 8, 9b, encode on upload.
- [ ] #302b (build review of #302a): `Experiences::store()` (`Experiences.php:327`) stores the current schema for a readable
  older import – store `max(import, current)` instead, so a newer MINOR's import is not marked older.
- [x] Build review of #302a (fix needed, 2026-12-01) – fixed: KTX2Loader, WorkerPool, ktx-parse and zstddec in a `ktx2`
  chunk of their own (`vite.config.js`), checked on the built output (`client/check-chunks.mjs`, CI); the placeholder
  has one transparent 1 × 1 level (`--check` sets `needsUpdate` before the fill); the latest renderer registration wins
  and a disposed view unregisters, RGBA32 warns once; a plain texture's swap to another size disposes first; a failed
  swap keeps `url` for a retry; the first load's catch checks its run.

**Plugin pixel reads (decision 4):** staging's 17 plugins (`get_plugin`, read-only, 2026-12-01) – none draws a texture's
`image` to a canvas or reads its pixels; flipcard, peel, peelfloat and wind read `image.width / height` (still there on a
compressed texture). No plugin registers a card look. Four plugins (pushwave, flipcard, peel, peelfloat) load the target's
`imageSrc` themselves with a `TextureLoader` – that URL stays the original (the tracker's file), so they are unaffected.

### Step 0 notes (2026-12-01)

Sources from staging's CDN, renders and logs in `%TEMP%\osct-shots\302-step0\` (not in git): the eight texture-set maps
of the baseline's steps (1024 – the phone's level – and their 2048 siblings, WebP), the flip-card picture (`956af966…/v1.webp`,
2048, at 512 / 1024 / 2048), two target images (`p003-2`, `p041-4`) and the cover sheet (`layout/sheets/cover-front.jpg`)
as the text-carrying pictures, the reader's 512² icon (alpha). Staging has no sky: a 2048 × 1024 cut of the flip card
stood in.

- ETC1S q 96 / 128 / 160: bytes and times in docs/performance.md. **Same bytes twice** for every q 128 file (sha256, one
  machine); the CI comparison waits for step 4. Every file transcoded with three 0.174's transcoder to every format.
- **Text: ETC1S** – `cover-front-title-zoom3x-orig-etc1s128-etc1s255-uastc.png` and the `target-*@1024/2048-…png`
  side-by-sides: the title's letters hold in ETC1S 128 (a little colour blocking on the gold at 4×); UASTC is 4–8× the
  bytes and 5× the time. Decided ETC1S q 128 for every role.
- **GLB-embedded maps** of the 20 steps' 13 models (glTF-Transform): 12 maps, all 512² base colour (one model has
  none); 16 MiB as RGBA8 + mips, replaced by the texture sets once they load. Decision 6 (originals) holds.
- **Bytes**: ETC1S 128 is 1.29 × the WebP maps at 1024 (1.42 × at 2048) – over the ≤ 1.10 × target; the flip card falls
  from 836 KB to 122 KB at the phone's 1024. To be settled with the #302b measurement (q 96: 1.19 ×; or maps keep WebP on
  the wire).

### From the #302a build recheck (Fable, PASS) – for #302b
- A. In-flight transcodes hang on a loader rebuild (`ktx2.ts`): count pending loads per loader, dispose at zero.
- B. Unregistering the latest renderer neither falls back to a still-live earlier one nor frees idle workers: keep a
  registration list, dispose the loader when the last leaves.
- C. `client/check-chunks.mjs` misses a leak into an entry chunk (`main-*`): fail any carrier but the `import()`-only
  `ktx2` chunk.
