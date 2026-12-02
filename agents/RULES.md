# Project Rules – OSCT

Rules that hold for all future work. Add one when a decision should bind every later session; the reason and
the date of a decision go to `MEMORY.md`, measured values to `DESIGN.md`. Numbers are stable: code, docs and
issues cite them (`RULES #10`), so a new rule gets the next free number and a removed one leaves a gap.

## Stack (do not swap)
- Build: vite · Tests: vitest (happy-dom)
- 3D: three.js · Image tracking: the **8th Wall engine** (`@8thwall/engine`, MIT, image targets; served from
  `assets/xr8/` with its LICENSE) behind `IImageTracker` (`engine/src/scene/tracker-types.ts`). Image targets are made from the
  target images in the app – nothing precompiled.
- State: custom monolithic game store (`IGame`, `BaseStore`) with immer drafts, split into managers
- UI: vanilla custom web components (shadow DOM), no framework
- Page/view management is self-made (`pages-router`, `RouterManager`). No routing or animation
  libraries. Transitions stay simple CSS.
- No in-app QR scanning. The **dev overlay QR generator stays** (`dev-tools/qr-generator.ts` +
  `public/assets/deps/qrcode.js`): it opens the app on a phone.

## Working rules
1. **Ask before removing any feature, page, component or manager.** We are restructuring,
   not deleting. Agreed removals so far: QR scanning; MindAR; A-Frame; the reader's tune panel and in-reader editor
   (rule 32).
2. Naming: a step of the experience = **scene** (not spread, not page – #319), scenes under one label = **group**,
   opened entry = **consulted** (not visited); the rendered AR scene is always `Ar…` (`ArScene`, `ArState`).
   A rule or a plugin **listens to** an event (not "hears" – Tilman, 2026-11-21, #341); the key and the pin are `listens`.
   Use these terms in code, content and UI.
   Modes: `IDLE`, `SCAN`, `CONSULTATION` (UI context). "About" and "Info" are the same page (`about`).
   Set the mode only through routes (`RouterManager.navigate`), never with `draft.mode = …` in components.
   The scene state is derived from mode + route (`components/ar-bridges/utils/ar-state.ts`), never set directly;
   overlay routes (no mode) pause the scene.
3. Max **10 image targets per scene** – the engine tracks 4 at the same moment. One constant
   (`MAX_TARGETS_PER_SCENE`, scripts/src/config.ts); the content build enforces it.
4. Preloading target images and content = browser cache only (`PreloaderService`; in production the
   service worker stores what it fetches in its content cache – `client/sw/service-worker.ts`). The
   whole-book download (Info) goes through the same `preload()` – no second download path. Never modify the AR
   scene before a scene is actually activated. No second scene / WebGL context – except the engine's own
   camera canvas under the three.js canvas. (The look-around world is one full-screen pass of the same renderer
   under the AR scene, `engine/src/scene/look-around/` – no scene of its own; a book's world model is rendered once into
   a cube when it loads, `look-around/environment-assets.ts`, never per frame.) The tracker keeps the neighbouring
   scenes' image targets loaded (`prepareTargets()`, ±2 scenes with targets by default – `engine/src/utils/prepared-scenes.ts`);
   that is the engine's state, not the scene's. The AR code (three.js, the 8th Wall engine) is only imported
   lazily (`ar-bridges/lazy-ar-scene.ts`) – nothing on the startup path may import `ar-bridges/ar/` statically;
   the scene is built on the first scan (RUNNING).
5. Content is placeholder until final content arrives. Keep texts/colors/media swappable
   (config / CSS variables), never hardcoded in components.
6. Match existing code style – **per package** (Tilman, 2026-10-31, #221): rules #6, #17 and #19 are written for the
   reader (`client/`); `engine/` and `editor/` keep their own conventions, written down in #17 and #19 as the code has
   them. The reader: custom element per file, `styles`/`template` getters,
   `GameStoreService.getInstance()`, subscribe via `subscribeToProperty`, keep the unsubscribe function it
   returns and call it in `disconnectedCallback`. Event listeners are added and removed with the **same
   function reference** (a class field or one bound once) – a fresh `.bind(this)` on removal removes nothing (in every
   package). The editor: Svelte 5 components with runes (`$state`, `$derived`, `$props`), effects clean up what they
   start (the returned function).
7. Taxonomy: **entries are top level**; target optional per entry; AR entity optional per
   target. Never assume an entity is video-only – keep entity types extensible.
8. Content (YAML + media) → built by `scripts/` into `client/src/game.config.json`
   and `client/public/assets/content`. **The output is not in git.** **The book content is not in git either**
   (history included – `docs/content-out-of-git.md`): its source is a folder of its own named by
   `OSCT_CONTENT_DIR` (scripts/.env). Without it the build still falls back to a `content/` folder;
   that fallback goes with #5 – never add another. The repository keeps only the test fixture `fixtures/content/`
   (marked by `FIXTURE.md`, refused by `osct content sync`): CI and the tests build it – never write tests that
   need the book's own entries. Never add book content, its media or a build of it to the repository.
   **Deliveries** from the publisher are never copied into the content by hand – a mapping file
   `scripts/import/<delivery>.yaml` + `osct delivery import` does it, through the editor API into the draft (#322;
   docs/content.md "Importing a delivery"), so the next
   delivery lands the same way. `npm run protocol` writes the printed-image details for the trigger trial panel.
9. Before ticking a plan item: `npx tsc --noEmit` and `npx vitest run` in `client/` must pass.
   Add or adapt tests in `__tests__/` next to the code you change (store, managers, content config).
   Tests of removed features are not wanted – test behaviour that stays. Test layers: README "Tests".
10. **One version** (semver) for the app, the content tooling (`scripts/`), the server and the MCP server (`mcp/`):
    `client/package.json`, `scripts/package.json`, `server/api/src/Version.php` and `mcp/package.json` (+ `VERSION` in
    `mcp/src/user.ts`) always carry the same version (checked by tests + CI); the source is `client/package.json`.
    **Content compatibility = the content schema `MAJOR.MINOR`, nothing else**: `CONTENT_SCHEMA_VERSION`
    (`shared/types/game-config.ts`) versions the contract in `shared/`. **A MINOR never breaks an older app** (Tilman,
    2026-10-31, #220: "a MINOR must not break. But exactly the features that are not supported then won't work – that's
    okay, it can be shown with warnings. The app has to be updated if people want to see them."):
    - **MAJOR = an older app cannot load the book, because the shape changed**: a new required field, a renamed or
      removed field, a changed type, a new value of a required field's enum (asset type, category, step action, scene
      format). The app refuses content of a newer MAJOR at startup – before its guard reads it – and reads every older
      MAJOR down to `OLDEST_READABLE_SCHEMA_MAJOR` as it is (raise it when a MAJOR removes or renames something).
    - **MINOR = an older app still loads the book.** What it does not know of a kind it knows – a component, a filter,
      a pass, a material, a behaviour action, a field of a behaviour, a parameter of a known spec, a parameter kind of a
      plugin's recorded spec – is **skipped with a warning**, never a refusal of the node, the scene or the book; a node
      type nobody registered renders nothing and keeps its children. The engine drops it from the configuration it reads
      (`engine/src/content/forward-compatible.ts`, before the guard) and lists it (`getSkippedFeatures()`): the reader
      shows a quiet update hint once per book version (`<new-version-notice>`), the editor a warning in its top bar. A
      broken shape or a wrong type for a known field stays an error. So a MINOR only adds what an older app can leave
      out – an optional field, an entry of a typed list, a type, a parameter; `docs/content.md` ("Schema and app
      versions") says per MINOR what an older app skips. Apps before #220 refused some of it (2.17, 2.19, 2.21 – the
      table). Content of the app's own or an older schema is read without skipping, and the content build and the
      editor's API stay strict: an author's unknown type is a typo there, never skipped.
    Every change in `shared/` needs a bump, comments included: `shared/content-schema.json` locks the checksum of
    `shared/` to the schema (`npm run schema:lock` in `scripts/`; a test fails otherwise). `shared/api/` is no part of
    the contract and of the lock: the instance API's answers and rules (editor, MCP server, CLI), which content never
    holds; nor is `shared/plugins/` – the plugin type check and its known repairs (#366), tooling. The app version recorded
    in the content (`version.version`) is information only. No config migrations. Progress storage: a new MAJOR
    reads the old format and tells the user (add a reader in `utils/progress-record.ts`; a test fails without
    one). The first storage format is 1 – nothing from before 1.1.x is converted.
    The content *data* is identified by the build checksum (`version.hash`), not by the version.
    Links: plain URLs `/<route>/<value>?osct=<version>` (`services/LinkService.ts`); no content hash in links;
    the link's version is information only – a newer one needs no action (a new app reaches the reader through
    `<new-version-notice>`, #231).
    **No backwards compatibility below 1.1.0 – for any feature**: no old link formats (`?code=`), no storage,
    content or config formats from before 1.1.x, no shims for old behaviour – nothing was deployed publicly
    before. (Browser/device fallbacks are not affected.)
11. Windows: stop the dev/preview server before any git command that rewrites the working tree
    (`stash`, `checkout`, `reset`, `switch`) – vite holds file locks and the operation half-fails.
    **Branches:** all work goes to `develop` first (or a feature branch merged into `develop`) – `develop`
    deploys to staging (https://osct.porschuetz.de, debug bar on). `main` = production
    (https://osct.buildingfictions.com, no debug bar); merge `develop` into `main` only when Tilman says so – the
    push deploys (docs/deploy.md). Build flags (`VITE_*`) are set per Kamal destination
    (`config/deploy.<destination>.yml` → `builder.args`), never committed in `client/.env`.
12. AR: three.js and the 8th Wall engine live in the engine (`engine/src/scene/`, behind `IArScene` –
    `engine/src/types/scene.ts`); in the reader only `components/ar-bridges/ar/` imports it (the editor's stage,
    `editor/src/lib/stage/`, uses three.js for its own desk, gizmo and helpers – RULES #32). `<ar-bridge>` is the
    reader's only glue to the store. `ArScene` keeps **one** renderer (`scene/view.ts`) and one camera stream and swaps a
    scene's targets, assets and entities in place.
    Tracking: `scene/tracker.ts` + `scene/xr8.ts` (engine loader, image targets, anchor math – re-check the anchor
    convention and the engine's `imageTargetData` diffing on an engine upgrade). A scene switch changes only
    which targets are reported; a neighbour's page held in view switches the scene (`sceneSeen`). Assets:
    `scene/assets.ts` (loaded per id, disposed when released – free GPU memory). Entity registry
    `scene/entities.ts` (add entity types with `registerEntity`, a book's own with `registerNodeType`, its materials and
    textures with `registerMaterial` / `registerTexture` – `materials.ts`, `textures.ts`; no logic in
    content; entities dispose what they create). Camera only in scan mode.
13. Type naming: the per-entity game-configuration (JSON) types are `*Data` (`SceneData`, `EntityData`, …,
    defined once in top-level `shared/types/`, used by the client and `scripts/`); the two root documents keep
    their names (`GameConfiguration`, `ContentManifest`). App-internal objects have plain names (`Scene`,
    `Target`, `Entry`, `Step`), services and controllers `I*` interfaces, runtime state `*State`. No second copy
    of a type in another package.
14. In the reader only `client/src/utils/game-config.ts` imports the bundled `game.config.json` and hands it to the
    engine's loader (`engine/src/content/game-config.ts`: type guard, then map). Everything else asks
    `utils/game-config.ts`. The one exception is the desktop landing (`src/landing/`, #355), a piece that loads none of the
    app: its entry hands the bundled copy to the engine's loader itself and reads the engine's accessors directly (as
    `utils/book-cover.ts`, which it shares). Vocabulary: *content* = authored input (the content source),
    *game configuration* = build output (`game.config.json`).
15. Unused types, methods, functions etc. are removed unless a planning document (`PLAN.md`, open
    items in `MEMORY.md`) still needs them (future phase or unfinished item). Before removing, check
    for duplicates – the code may have become redundant rather than unused, so keep one version.
    Removing features/pages/managers still needs the user's okay (rule 1).
16. Errors: build time reports every problem to the author (collected, exit 1). At runtime the app uses
    `ErrorCode` + `ErrorInfo` (`types/errors.ts`); shared/low-level code throws typed errors and the app
    boundary maps them to an `ErrorCode`. The app never hangs silently on a startup error.
17. Where code lives:
    - **Store managers** (`store/managers`): app state.
    - **AR context** (`components/ar-bridges`): the bridge connects the AR scene to the game state; `ar/` makes the
      reader's scene from the engine, where everything three.js/8th Wall specific lives (`engine/src/scene/`: scene,
      view, tracker, assets, entity registry; `engine/src/utils/chroma-key.ts`); `utils/` holds the three-free
      helpers (the scene state policy, the engine's utils re-exported for the dev tools).
    - **Services** (`services/`): singletons giving app-wide access (`GameStoreService`: the store;
      the generated API, feedback, preloading). Naming: class and file `*Service` (`GameStoreService`,
      `PreloaderService`).
    - **`utils/`**: only helpers used across several of these layers. Logic used in one place goes
      next to its owner. `utils/game-config.ts` is a primitive service (module singleton).
    - File names: `services/`, `store/` and its managers are PascalCase after the one class they export;
      everything else (components, pages, utils, types) is kebab-case. (Where the reader's names don't match their
      class yet, and a single convention for every package: #27.)
    - **`engine/`** (no package of its own: the app that imports it compiles it through the `@engine` alias; its tests run
      in `client/`'s vitest): `content/` – the content runtime (`game-config.ts`: load, guard, accessors; the forward
      compatibility; compressed files); `scene/` – the AR scene and everything three.js / 8th Wall (entities, plugins and
      their runtime, behaviour, materials, textures, trackers, `post/` passes, `look-around/`); `types/` – the contract
      re-exported from `shared/` and the engine's own types (scene, errors, graphics); `utils/` – helpers without three.js
      the apps' dev tools use too (device storage, camera requests, prepared scenes, trigger protocol). Files are
      kebab-case, named after their topic, not their class (`assets.ts` → `AssetStore`, `view.ts` → `ArView`,
      `tracker.ts` → `ImageTracker`); classes PascalCase, the interfaces of swappable parts `I*` (`IArScene`,
      `IImageTracker`), errors `*Error`. Tests in `__tests__/` next to the code.
    - **`editor/`** (SvelteKit): `src/routes/` the pages (`[book]/`, `[book]/[scene]/`, `admin/`); `src/lib/` the app's
      parts – Svelte components PascalCase, one per file (`TopBar.svelte`, `PublishButton.svelte`); `lib/components/`
      the shared controls built once (RULES #32: `Icon`, `ScrubNumber`, `Section`, `Segmented`, …); `lib/panels/` the
      sheet's tabs and their views (`EntityPanel`, `TreePanel`, `CodePanel`, …); `lib/stage/` the stage around the engine
      (mock stage and tracker, gizmo, desk, helpers – three.js); `lib/plugins/` the Code tab's compiler and editor. Logic
      is kebab-case TypeScript beside the component that uses it (`new-version.ts` for `NewVersionBar.svelte`), pure
      where it can be, so `lib/__tests__/` (and `stage/__tests__/`, `plugins/__tests__/`) test it without a DOM. Shared
      state is a runes module `*.svelte.ts`: a class with `$state` fields and one exported instance in camelCase
      (`content`, `session`, `selection`, `plugins`). Texts are English, written in the component (RULES #20).

18. **Design styles** ("no CSS mess"): values come from `agents/DESIGN.md` (measured from the PDF). Colors,
    gradients, shadows, sizes only as tokens – the brand's in `ui/brand/tokens.css` (imported by `client/src/main.css`,
    #356), the app's layout ones in `client/src/main.css`; controls and text effects only through
    the shared primitives in `client/src/styles/design-styles.ts` (their CSS: `ui/brand/design-css.ts`) (`adoptDesignStyles(shadowRoot)`: `.design`,
    `.gold`, `.muted`, `.button`, `.pill`, `.icon-button`, `.text-link`, `.rule-table`, `.section-title`).
    Components keep layout only – no literal colors.
    - `.gold` replaces the element's background (it is `background-clip: text`): put it on the label
      (`<button class="pill"><span class="gold">…`), never on an element that needs its own background.
      On a `.gold` element don't set `background` in the component (a more specific selector wipes the
      gradient – the text turns invisible); use `background-color` if needed.
    - Buttons have **no fill and never a border, only a drop shadow** (Tilman, #297) – the primary too. Their body is
      the glass: `--glass-background` (alpha 0.001, never 0 – else no backdrop blur; transparent in look) +
      `--glass-blur`. The shadow: the **gold glow marks the active item** (`--shadow-bronze`: the selected list's pill,
      Videos while shown, the current option; the scroller's active scene `--shadow-gold`), every other pill and the
      "i" the **grey shadow** (`--shadow-grey`); onboarding buttons the white glow (`--shadow-glow`, secondary
      `--shadow-glow-soft`).
    - Animated gold art: `<gold-illustration src="…svg">` (files stay in `public/`).
    - Primary actions get `.primary` (shining label, no border sweep since #297); everything else stays secondary.
    - **Sizes in rem, never px** (accessibility): the root font size is `100%`, so the reader's text size
      setting scales the whole app; media queries in `em`. 1rem = 16 px at the default size (DESIGN.md values:
      px ÷ 16). Every size and distance (widths, heights, gaps, paddings, offsets, radii) is rem. Only where the
      value is relative to the screen or the parent by nature: viewport units (`vh`/`dvh`/`vw`) and percentages
      (e.g. `100%`, `50%` for a circle). Measurements from the design frames are converted to rem, never written
      as px.
    - On / off options are `<gold-switch>` elements (`@/components/buttons`): text left, switch far right, native
      checkbox `role="switch"` inside; listen for `change`, read `.checked`.
    - Design buttons are written with `goldButton()` (`@/components/buttons`): native `<button>` + shape class +
      gold label, never hand-written markup. Component styles that must beat the adopted design sheet need more
      specificity (`:host .pill`) – the sheet comes after `<style>`.

19. **Imports** – the reader (`client/`): every folder has an `index.ts` barrel.
    - Across folders import the barrel: `@/types`, `@/utils`, `@/services`, `@/styles`, `@/pages`,
      `@/components/<group>` – never a file inside another folder, never `@/types/<file>`.
    - Inside a folder (or a component group, e.g. `ar-bridges/ar` → `../utils`) import relative files;
      never the own barrel (`types/*.ts` import their siblings, not `@/types`).
    - A component group's barrel registers its elements – pages import the group, not single files.
    - **The desktop landing** (`src/landing/` and the piece in `ui/landing/`, #355, #356) and the static pages (`src/privacy/`) import **files, never a barrel**
      (relative paths, or `@/…/<file>`): a barrel brings the app along, and the landing must load none of it – no store,
      router, pages, services' singletons, dev tools or i18next runtime. index.html loads either the app or the landing's
      entry, never both; `landing/__tests__/landing-decision-html.test.ts` checks the loader.
    - Exceptions: `@/utils/game-config` (not in the `@/utils` barrel – it loads and checks the config on
      import, RULES #14); `store/` imports `@/services/ProgressStorage` by file (the barrel would cycle
      GameStoreService → GameStore → managers). Tests may import their subject as `../file`.
    - An import used only for types is written as one (`import type { … }`, or `type` on the name – also a class or
      enum used only as a type): `verbatimModuleSyntax` is on in every TypeScript config (#176), so the compiler
      flags a missing one and keeps every other import as written. A type import is dropped when compiled: keep a
      separate side-effect import (`import "@/pages"`) where registration matters.
    - **`engine/`**: barrels only where a folder is used as one piece – `scene/`, `scene/post/`, `scene/look-around/`,
      `types/`; `content/` and `utils/` have none (one file, one topic). Inside the engine imports are relative and name
      the barrel's file (`../types/index`, `./post/index`); the contract comes from `@shared/types/…` and
      `@shared/guards/…`. The apps import a barrel where one exists (`@engine/types`, `@engine/scene`) and a file
      otherwise (`@engine/content/game-config`, `@engine/utils/device-storage`); a file the barrel leaves out on purpose
      by name (`@engine/scene/xr8-tracker` – only the reader loads the 8th Wall engine). The engine imports neither app.
    - **`editor/`**: no barrels. Across folders `#lib/<path>` (package.json `imports`) **with the file's extension** –
      `#lib/content.svelte.js`, `#lib/components/Icon.svelte` (SvelteKit 3); inside one folder relative (`./Icon.svelte`);
      the engine and the contract through `@engine/…` and `@shared/…`, SvelteKit through `$app/…`. Type-only imports
      as above (`import type`).

20. **UI texts**: never hard-coded – every text shown to readers (incl. aria labels and notices) comes from
    i18next directly (`import { t } from "i18next"`, then `t("namespace:key")`; en default, fr, nl, de; one
    namespace per page/area; **informal** in every language). Translations are **JSON** (i18next JSON v4) in
    `src/i18n/locales/<lang>/<ns>.json`, maintained with **i18next-cli** (`npm run i18n`; the build runs it
    and warns – never fails – about missing translations, which fall back to English).
    The desktop landing and the static Privacy & terms page (#355) load no i18next: they read the same JSON files
    (`landing` – kept beside the landing piece in `ui/landing/locales/`, #356, i18next-cli maintains it there –, `privacy`) and pick the language as the app's detector does (`landing/texts.ts` `pickLanguage`, a test
    keeps them equal). Book content (titles, entries) is not UI text; the onboarding is (the app's own steps, `utils/onboarding.ts`, #236). The language is stored by the i18next language
    detector (`osct-language`), not in the progress. Dev tools and the **editor** (`/editor`, an authors' tool, not a
    reader's view) stay English.

21. **PWA**: the service worker (`client/sw/`, own tsconfig: `npx tsc -p sw`) serves pages
    network-first and content from a cache named after the content build hash. New public files that
    belong to the app shell must match its precache globs (`vite.config.js` → `pwa()`); content stays under
    `assets/content/`. Never make the worker serve pages cache-first (deploys would not show). A static page beside the
    app (`privacy.html`, #355) is precached and answered offline for its own addresses (`sw/static-pages.ts`), never with
    the app's shell. A computer never registers the worker (it gets the landing, not the app).

22. **Code comments**: describe what a unit is responsible for, its business rules and contract (events, state,
    attributes), and non-obvious *why* – in neutral, present-tense English. No names, dates, design page/frame
    numbers, PLAN phases, quotes or history, and no libraries or hosts the project no longer uses; decisions go
    to `MEMORY.md`, measured values to `DESIGN.md`, invariants here. CSS: no comments unless a rule would
    otherwise be "fixed" wrongly (one short line). Keep the `/* html */` / `/* css */` template markers.
    **Follow-up work in code is `TODO: … (#N)` with an issue that exists** (Proposals or Backlog); a TODO
    without an issue, or any FIXME/HACK/XXX, is removed or turned into an issue.
    **A bare `(#N)` is allowed** as a pointer to the decision or the issue behind the code. **No version tags**:
    no "(content schema 2.x)", "(API 1.x)", "since 1.x", "since schema …", "new in …", and no "was …" / "used to …" /
    "before …" – the comment says what the code does, the changelog says when it came. The one exception are the type
    docs in `shared/`, which say what each content schema version added (their history belongs there, #219).

23. **Versions and changelog**: the version (RULES #10) only goes up, and every shipped
    change is in `docs/CHANGELOG.md`. Check before pushing: `.github/scripts/check-version.sh --strict`
    (also run by Checks – strict on `develop`, `main` and PRs into them).
    - **What bumps:** PATCH = fixes, refactors, comments, styling, tooling, shipped docs (`client/public/`); MINOR = new
      features compatible with existing content and progress, and **every content schema change** (a schema MAJOR or
      MINOR – RULES #10 – bumps the app MINOR); MAJOR = progress format change (content compatibility is the content
      schema, RULES #10). Changes only in `agents/`, `docs/` or `*.md` need no bump.
    - **How:** `client/package.json` + lock, `scripts/package.json` + lock, `mcp/package.json` + lock (+ `VERSION` in
      `mcp/src/user.ts`), `server/api/src/Version.php` (`npm version X.Y.Z --no-git-tag-version` in client/, scripts/ and
      mcp/) – `editor/package.json` stays private at `0.0.0` while the editor ships inside the one release (the check
      enforces it; Tilman, 2026-10-30, until the editor is decoupled from the single book release, #222), then
      `npm run content` in client/ (the regenerated `game.config.json` is not committed).
      Add `## X.Y.Z – <date>` at the top of `docs/CHANGELOG.md` (Added / Changed / Fixed / Removed), written
      for people, not agents.
    - **One bump per piece of work**, made when it lands on `develop` – not per commit. On a branch, bump
      last: first merge `origin/develop` into the branch, then pick the next version **above `develop`'s**
      (and above the newest `v*` tag and every open PR's), never the version the branch started from.
    - **Merge conflicts in version files:** never pick either side – take the next version above both.
      `game.config.json` is not in git (nothing to merge). `CHANGELOG.md`: keep every section; merged work
      without its own shipped version goes into the new section. A version must never go down.
    - **Production deploys from `main`**: merge `develop` into `main` when Tilman says so →
      `deploy-production.yml` deploys, `tag-version.yml` tags `vX.Y.Z` (never push tags yourself – agent sessions
      cannot). GitHub releases are optional notes; nothing deploys from them (docs/deploy.md).

24. **Content deployment is apart from the app deployment** (`docs/content-cdn.md`).
    Content goes to the CDN with the osct CLI (`osct content sync --env <env>`, `scripts/src/cli.ts`): every experience
    has its own store per environment, `<title>/<env>/<experience>/` (#87, `shared/api/content-store.ts`; the title is
    the instance's `OSCT_TITLE`), and in it every content version is its own immutable folder `<build>/` on the bunny.net
    storage zone `osct` (`<build>` = content checksum, without the app version); the store's `latest.json` names the
    current one and is the only file ever overwritten; its `versions.json` records when each version was current. Never overwrite a file inside a
    version folder. Old versions go only through `osct content purge`, which deletes nothing that is current, served
    by the CDN, kept for rollback or retired within the CDN cache time, and refuses on inconsistent bookkeeping.
    Where the sync is triggered (by hand in `content.yml`, a local run, later a content repository) is not fixed –
    keep the CLI the one way. An app build with `VITE_CONTENT_BASE_URL` must never read content (no content build,
    no `game.config.json`, no `assets/content/`). Every content path stays `/assets/content/…` in the
    configuration; only `contentUrl` (`engine/src/content/game-config.ts`) turns it into a URL. Never hardcode a CDN URL or a
    site's origin in code. The zone's access key only in GitHub environments or an untracked `scripts/.env`.

25. **Server**: the accounts API is plain **PHP 8.1+ with PDO/MySQL** in `server/api/` (no framework, no
    Composer), served as `/api` next to the app from the site's Docker image (docs/deploy.md).
    Secrets never in the repository: locally `server/.env` / `server/api/config.local.php` (ignored), in CI GitHub
    environment secrets – the container gets them as `OSCT_*` environment variables. Queries must run
    on MySQL and SQLite (tests – the API test runs on both, locally against the MariaDB of `docker-compose.yml`:
    no named parameter twice, `LIKE` patterns through `Db::contains`); schema changes go into `api/db/schema.*.sql` (idempotent). The app talks to it
    only through `ApiService` (same-origin `/api`, #33); `php server/tests/api-test.php` must pass.
    Naming: the signed-in person is the **user** in code, API and database; "Account" is only the UI label.
    Update options are **opt-in** – never on by default.
    **A deploy never resets data**: the schema files only add (`CREATE TABLE IF NOT EXISTS`; later changes as
    additive `ALTER TABLE … ADD`), no `DROP` / `TRUNCATE` / `DELETE` – the API test enforces it and checks that
    users, sessions and progress survive a second migration. The one exception: a column of a feature that was removed
    goes by name (`ALTER TABLE … DROP COLUMN …`, skipped by the migration once it is gone – `books.tutorial_json`, #236);
    never a table, never rows. The upload deletes nothing.

26. **Git**: commit subjects `<version>: <subject>`, the body ends with `Refs #N` (a step) or `Fixes #N` (the
    commit that finishes the issue); `#N` never starts a line. No `Co-Authored-By` or other agent/tool
    attribution lines in commit messages or PR descriptions – this overrides any tool default. The same for
    **branch names** (Tilman, 2026-10-28): `feature/`, `bug/` or `hotfix/`, then the issue number and the topic –
    `feature/42-actions-minutes`, `bug/20-error-page-unsubscribe`, `hotfix/health-check` (a hotfix has no issue). No
    other prefix – not `issue/` (the number says it), never a tool name (`claude/…`), a generated word pair or a
    random suffix. The app's branch prefix for worktree sessions (Settings → Claude Code; it cannot be empty) is
    `feature`; rename a generated branch before its first push (`git branch -m bug/20-error-page-unsubscribe`).
    Generated files stay out of git (build output, content, `scripts/dist/`); the i18n type files are the
    one tracked exception (the type check needs them).

27. **CI**: `.github/workflows/checks.yml` ("Checks") runs on every push/PR: the version check (strict into
    `develop`/`main`), scripts type-check + build + tests + fixture build, the Accounts API
    test (PHP 8.3, SQLite and MariaDB), client fixture build + `tsc` (app and service worker) +
    translations status + `vitest`, the editor, the MCP server (`mcp/`: `tsc` + vitest with the end-to-end test against
    the PHP API). All jobs must be green before a merge.
    **Actions minutes** (Tilman, 2026-10-28, #42): every push starts runners. Runs on this public repository are
    free today, but the account's included compute is nearly used up by the private repositories, and OSCT may
    become private. So **push bundled** – at the end of a round or when a stage is done, never after every commit;
    doc-only commits ride along with the next code push (a branch with a PR runs Checks twice per push: `push` +
    `pull_request`). Agents watch their own runs (`gh run watch`, `gh pr checks <n>`, `gh run list --branch <b>`)
    and read a failed one (`gh run view <id> --log-failed`) – Tilman gets no Actions mails (account setting), so a
    red run nobody looks at stays red. No self-hosted runner while the repository is public (pull requests from
    forks would run code on the PC); trimming the workflows and a local runner for `develop` are decided in #42.

28. **Deployment** (Kamal – docs/deploy.md, owned by #6): one Docker image (`Dockerfile`: content build + app +
    `server/api` as `/api`, Apache + PHP) deployed with Kamal over SSH behind kamal-proxy; MariaDB as a Kamal
    accessory per destination. Development: `develop` → https://osct.porschuetz.de (all-inkl, FTPS) · Staging: `develop` →
    https://staging-osct.buildingfictions.com (`deploy-staging.yml`, Kamal) ·
    Production: `main` → https://osct.buildingfictions.com (`deploy-production.yml`); both call `deploy.yml`.
    Staging stays on the FTPS upload (`deploy-staging-ftps.yml`) – `deploy-staging.yml` runs by hand only (#10).
    **osct.porschuetz.de is preserved** (Tilman, 2026-12-01 – the editorial work happens there): never delete its FTPS
    workflow, `server/deploy/write-config.php`, the site or its database. It becomes the *development* instance; a Kamal
    staging on the production server gets a domain of its own.
    Settings are `OSCT_*` environment variables (`config/deploy.yml` + `config/deploy.<destination>.yml`), secrets
    through `.kamal/secrets-common` from the GitHub environments `staging` / `production` – never values in git.
    Server-side HTTP behaviour (cache headers, MIME types, SPA fallback, client IP) lives in
    `server/docker/apache.conf` and the two `.htaccess` files – not at a hosting provider.
    **The server is shared** with Building Fictions (asger, 2026-11-17): the user `osct` can run Docker, which is
    effectively root there – never touch the `building_fictions` containers or kamal-proxy (asger runs kamal-proxy
    v0.9; no `kamal proxy reboot` / `upgrade` / `remove` from osct). Only `osct*` containers, volumes and networks.

29. **Issues and board**: work is tracked as GitHub issues on the project board **OSCT**
    (github.com/users/mandymozart/projects/5: Backlog · Proposals · In progress · Review on staging · Deployed ·
    Done). Labels: one type (`bug` / `feature` / `chore`) + one `area:*`, plus `owner` (only Tilman or a colleague
    can do it) / `decide` (needs Tilman's decision: options and a recommendation in the body). Milestones are
    dated targets (`Release Japan`). Several sessions may create issues at once: search first
    (`gh issue list --search …`), never a second issue for the same thing.

30. **Every session starts with its issue**, before the first edit:
    1. Tilman names it (`#N`), or search for one: `gh issue list -s all --search "<words>"`. Read it with
       `gh issue view N --comments`.
    2. None exists → `gh issue create` (labels and body as in #29), then decide which lane it enters and say so:
       **In progress** – this session works on it now · **Backlog** – Tilman wants it, but not in this session ·
       **Proposals** – an idea, something found in passing, or it needs Tilman's decision first (label `decide`).
       Only Tilman moves an issue into Backlog or reorders it, unless he asked for it in this session.
    3. Rename the session so its title **starts with the issue number**: `#N <short title>` (several: `#N #M …`).
    4. Set your issue to **In progress** (`gh project item-edit`, ids from `gh project field-list 5 --owner @me`).
    Commits reference it (RULES #26). The deploys then move a `Fixes #N` issue to **Review on staging**
    (develop) and **Deployed** (main) – `board-status.yml`. Anything outside the issue becomes its own issue
    (Proposals), not part of this session.

31. **Documentation has one owner per topic**: the root `README.md` is the entry point and index of `docs/`;
    each `docs/*.md` owns one topic (how it works, how to use it) and the rule that governs it lives here, with a
    pointer each way – never the same paragraph in both. `agents/` is for agents only (plan, rules, memory,
    design measurements, research); readers' and developers' documentation goes to `docs/`. Remove a section
    when the code it describes is gone; a temporary runbook says so in its first line. The documentation sources quote
    and name no one – RULES #40.

32. **Engine, reader, editor** (Tilman, 2026-10-29, #61 – `agents/research/2026-10-29-editor-architecture.md`):
    a clear separation. **`engine/`** is the base – the content runtime (`loadGameConfiguration`, the accessors,
    `contentUrl`) and the AR scene (`ArScene`, entities, animations, trackers behind `IImageTracker`); it knows no
    routes, accounts, stores, `import.meta.env` or i18n – the app passes what differs (tracker factory, graphics
    source, bundled content, texts). **The reader** (`client/`) uses the engine with the real tracker and carries
    **no editor trace**: no editor route or chunk, no preview flag, no mock tracker, no tune panel ("es geht im
    Debug-Overlay nicht um Einstellungen" – the overlay debugs, it never edits). **The editor** (`editor/`, a SvelteKit
    app at `/editor`, same image) uses the same engine with the mock tracker and the mock stage in process, simulates
    the game (scene, found targets, replay) in its own state, and owns the stage, the panels, saving (`/api/editor/*`)
    and publishing. Never a second renderer or scene model: what the author sees is the engine the reader runs,
    built from the same commit. The editor never imports the reader; the reader never imports the editor. **Reader-facing
    UI the editor must show lives in `ui/`** (#356, alias `@ui`, beside `engine/` and `shared/`) – for now the desktop
    landing (`ui/landing/`) and the brand it needs (`ui/brand/`: tokens, primitives' CSS, font faces, the gold button);
    both apps import it, it imports neither, and the editor shows it inside a shadow root with the brand's tokens on its
    host, never on its own document (#38).
    **The MCP server** (`mcp/`, #75, docs/mcp.md) is a client of the editor's API like the editor app – over HTTP with the
    editor's token, never a second path into the database – built after SCUTOONS' MCP (Tilman, 2026-10-29: "do it like in
    scutoons … this will one day merge"): the API is the only authority, a save is the draft with the editor's link, and
    readers are reached only by a person (no publish to production from an agent). A new endpoint is a new tool there.
    An AI connection signs in with a personal access token (`osct_…`, #142, docs/server.md "AI connections"): a new route
    that publishes, manages tokens or changes the account refuses it (`Auth::session()` / `Auth::refuseToken()`, 403
    `not-for-ai`).
    **UI** (Tilman, 2026-10-29: "check for reference the scutoons UI dogma … reuse components as much as possible,
    save real estate"): the editor's controls follow the Scutoons dogma (`scutoons/agents/DESIGN.md`) built from
    OSCT's own primitives – one control height (with a finger, `pointer: coarse`, the dogma's touch height of 44 px,
    #171), rows with a label column whose labels are words (a parameter spec's `label`, else its name split into words,
    #173 – never a contract id), numbers as `<scrub-number>` (never a native
    slider or checkbox), small enums as segmented pressed pills, icons (Feather, `editor/src/lib/components/Icon.svelte`, with a name and a
    tooltip) only where a word makes no sense – and the sheet's tabs on a phone (Tilman, 2026-10-30: "Mobile bitte
    die tabs auch mit icons statt text"), so its head stays one line, and in any panel too narrow for the words (#172) –,
    the drawn close cross, one sheet whose head is the tab row and whose
    closed state is that row alone. A control the editor needs is built once (`editor/src/lib/components/`) and used
    wherever it is needed, never twice.
    **Three token variants** (Tilman, 2026-10-29: "debugging looks like debugging, the editor neutral like Figma,
    brand UI only in reader-facing elements"): **branded** = the reader's UI (the tokens of `main.css`, the default),
    **editor** = a neutral tool in a design tool's default colours, day and night, no colour at all (Tilman: "Blau gar
    nicht"), square corners, compact system type, **debug** = the dev
    tools' green terminal. The branded and debug variants live once in `client/src/styles/design-styles.ts` (a host sets
    `data-theme` on itself and every primitive inside follows), the editor's in `editor/src/app.css`. Components carry structure only – never a colour that belongs to one variant.
    **Explanations are help, not panel text** (Tilman, 2026-10-30, #133): what a control does is its help in the
    **Info view** (`data-help` / `data-help-name`, or its `title` – `editor/src/lib/help.svelte.ts`), never a hint line
    in a panel; panels show values, states and errors only. Long panels are collapsible sections (`Section.svelte`,
    open state per section). **What can be switched as a whole is a section with a toggle in its head** (Tilman,
    2026-10-31, #233: "In principle in the UI: such things can be collapsed and, where possible, toggled"): a group of
    settings with one on / off – a pass, later a component, a rule, a material – is a collapsible `Section` with
    `enabled` / `onenabled`, whose head carries the on / off `Toggle` (`Toggle.svelte`, also every boolean row) next to
    its other actions; the toggle works without opening it, closed the head names the group and its values in one line,
    and off keeps the values (the content says `enabled: false`, never a removal). `agents/DESIGN.md` §9.

33. **Consent is the person's own** (Tilman, 2026-10-30, #203: "keine Einwilligung ändern per mcp. Das ist auch in der
    admin UI verboten weil user centric data"): the update options (newsletter consent) and the rest of the account –
    language, password, deletion – are user-centric data that only the person changes, in their own signed-in session
    (`Auth::session()`). Never an AI connection's token (403 `not-for-ai`, no MCP tool for it), never an admin: the admin
    page and `/admin/*` read them (the list, the newsletter CSV) but write none – a new admin write never takes options
    or language, and a user an admin creates (`POST /admin/editors`) starts with every option off (RULES #25 opt-in).

34. **The browser session never sits in storage a script can read** (Tilman, 2026-10-30, #207: "the token in an HttpOnly
    cookie (SameSite, CSRF token)"): a browser's sign-in asks for the cookie (`"session": "cookie"`) – HttpOnly,
    SameSite=Strict, `Path=/api`, Secure off a local instance – and the reader and the editor keep only its CSRF token,
    in memory, sent in `X-CSRF-Token` with every write. No session token in `localStorage`, `sessionStorage`, IndexedDB,
    a non-HttpOnly cookie or a URL; no `Authorization` header for the person's session in a browser. A new write route
    needs nothing extra – `Auth::user()` / `Auth::session()` check the CSRF token of a cookie session – but a new browser
    client sends the header. Bearer stays for non-browser clients and for the AI connections' tokens (`osct_…`), which
    never become a cookie. The cookie does not separate plugin code on the site's pages from the session – plugin code
    runs with it, in the editor after #35's guard (docs/server.md "Sessions, cookies and CSRF").

35. **Others' plugin code runs only after the person says so** (Tilman, 2026-11-21, #340: *"we can drop the sandbox.
    since we trust the user, thats why we gave them access to the api. if we got plugins that need to change db game
    state, that is fine. it is a huge security risk but only to the user who is logged in and their scope."*; it
    supersedes 2026-10-31's #234 *"Make editors safe, please. Sandbox."*): the editor's stage and every experience plugin
    run in the editor's own page, with the signed-in editor's session – no stage frame, no frame policy, no message
    protocol. Before the stage runs plugin code that someone other than the signed-in editor saved last (`updatedBy`), or
    a declared module nobody here saved, the editor asks once – *Run plugin code by <name>?*, each plugin and who saved
    it – and keeps the answer per experience and source version; *Don't run* keeps those plugins off the stage and says
    why. The person's own last-saved code runs without asking. A new place that runs experience code by itself (a preview,
    a thumbnail, a test bench) goes through the same guard (`pluginGuard.check`); where nobody can be asked it runs only
    what was answered Run. docs/editor.md "The stage in the page and the plugin guard". The reader runs published
    plugins in its own page as before.

36. **Imports keep content paths** (Tilman, 2026-11-05, #252: "please save this as a rule for imports"): a configuration
    imported into the editor (`POST …/import`, the MCP's `import_experience`) names the content's files as `/assets/content/…`
    paths, which resolve against the import's `assetsBase` – **never the absolute URLs the draft endpoint hands out**
    (`get_draft`, `GET …/draft/…` resolve every path below the book's current assets base). Before a draft is imported
    again – over a new content build, or after a merge with one – every `<base>/assets/content/<path>` goes back to
    `/assets/content/<path>` where the new build has that file; an absolute URL to an older build stays only for a file
    the new build no longer has (#252). After the import, open
    one of the book's scenes in the editor and check that its targets' images show before handing it over.

37. **Edits save themselves** (Tilman, 2026-11-14, #259: "autosave – it is confusing to save after adding uploads for
    example"): the editor has no Save button for an edit of the content. An edit shows at once and queues its save with
    the one autosaver (`editor/src/lib/autosave.svelte.ts`: `autosave.queue(key, save)`, one key per subject – a target's
    tree goes through the stage's live trees, `tree-autosave.ts`). The save carries what it writes, so it runs after its
    panel is gone, and compares with the draft when it runs, not when it was queued. A form keeps what was typed: a
    save's answer never writes over a field. A save does not build the stage again unless the stage shows the draft's
    own data (a placement, an entry's title or page, a shared entity). What keeps a save back is `autosave.hold` with
    its reason – the top bar shows it (`SaveStatus.svelte`), no panel text. A panel that edits offers *Undo edits*
    (`baselines.ts`). The exceptions: the Code tab's source (Save, Ctrl+S – half-typed code never reaches the draft),
    the forms that create something (*add*), and Publish, which stays the person's click (#32). docs/editor.md
    "Autosave".

38. **The editor is monochrome** (Tilman, 2026-11-18, #315: "dont use the yellow in the interface. keep it monochromatic.
    the brand color is only for the viewer frontend. not the editor … only error have color"): the editor's UI uses
    greys, black and white only – the open scene, a group's band, a pick, a toggle that is on. The only colour is an
    error's (`--danger`; a warning such as a group above its loading window uses it too). The brand's gold and its
    gradient belong to the reader (`client/`). The stage's 3D helpers (axes, grid lines, guides) keep their own
    conventions.
    **Exception** (Tilman, 2026-11-21, #334): the Logic canvas's nodes, ports and wires take the SCUTOONS deck's node
    styles **with their signal colours** (one table, research L-T8); the rest of the editor stays monochrome.
    **Exception D4, the Mix** (#435, Tilman 2026-11-29): the mixer's meters take the SCUTOONS deck's three zones (green
    below −12 dB, amber to −3, red above – the signal colours stand in), a strip has its node's colour – its head
    exactly its card's head, its body the same hue faintly, from the one function the canvas uses (`boxColour`,
    `lib/logic/flow.ts`; Tilman 2026-11-29: *"no specific bus colors unless they are different types of nodes. I want that
    to be in sync."*, *"the entire strip should have the color with the header bar"*), and a driven gain uses the control
    green as the knob does. No colour of a bus's own (slice 3's six strip colours were dropped the same day). The colour is
    never the only cue (the name is always there); wires keep their signal colours; the meter's track stays neutral; the
    M and S buttons stay monochrome (DESIGN §9).

39. **The printed book's code opens the book – forever** (Tilman, 2026-11-22, #343): every experience is at its own path
    (`/<experience>/`), and the book's QR code (`https://osct.buildingfictions.com/?s=bk1`, printed) has no experience in
    it. So: the instance's default experience on **osct.buildingfictions.com stays `osct`** (set by an admin in the
    editor since #484 – a book's sheet, *Default*; no build flag or variable any more, and no fallback: Tilman,
    2026-12-01: *"it needs to be set in the editor. and fallback is none"*), and the source map (`SOURCE_EXPERIENCES` in `shared/api/experience-paths.ts`) keeps **`bk1 → osct`
    forever** – never removed, never pointed elsewhere, also not in a white-label rework. The experience `osct` keeps its
    id (slugs are never renamed once published). An experience's id never takes one of the site's own paths
    (`RESERVED_PATHS`, enforced by the API, the editor's form and the MCP).

40. **The documentation sources say what, not who said it** (since 6.24.2, 2026-11-25, #377): `docs/*.md` except `docs/CHANGELOG.md`,
    `client/public/docs/`, the MCP's resources (`mcp/src/resources.ts`) and the JSDoc that
    `editor/tools/plugin-api/generate.mjs` turns into `plugin-api.d.ts` never quote or name Tilman (or anyone else as the
    source of a decision). They are what documentation is built from, and `docs/plugins.md` reaches external authors'
    AI agents as-is (`osct://guides/plugins`). A decision is stated plainly, as a fact; when it was made is said with the
    version, the date or the issue – `(since 6.0, #341)`, `(#364, 2026-11-23)`. A role, where one is needed, is named as
    a role (*the project owner*). Dated quotes stay allowed – and useful – in `agents/` and `docs/CHANGELOG.md`.

41. **The plugin API deprecates, it does not break** (Tilman, 2026-11-25, #376 – deprecated parts are flagged and kept
    as aliases while a replacement is worked out): authors' plugins live in the experiences, not in this repository,
    so a change to the plugin API (`PLUGIN_API_VERSION`, `shared/types/plugins.ts`) never silently breaks one. A MINOR only adds. What a newer way replaces stays working as an
    alias, is marked `@deprecated` with its replacement in the engine's types (the generated `plugin-api.d.ts`; the Code
    tab strikes it through) and is listed in `docs/plugins.md` "Deprecated" with the version that deprecated it. Only a
    MAJOR takes a deprecated way out – after checking the experiences' plugins on staging for it (`list_plugins`,
    `get_plugin`) and telling their authors. That includes documented conventions plugins rely on (`userData.shown`,
    `userData.shading`), not only the `api` object.
    Every member carries `@since X.Y` (a version of `PLUGIN_API_HISTORY`, `shared/types/plugins.ts`); a deprecated one
    `@deprecated <what to use> (since X.Y)` and a row in `PLUGIN_API_DEPRECATED` – `plugin-api-history.test.ts` (editor)
    fails when a member has no `@since` or the tags, the record and docs/plugins.md "Deprecated" disagree (#378).
