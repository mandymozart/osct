# Editor: the authors' tool at /editor

See [Sound networks](sound.md) for the Interface, wiring, and local sound lab.

The editor is a SvelteKit app of its own (`editor/`, served at `/editor` next to the reader) for the people who make
the experience's content: it runs the **engine** – the same AR scene the reader renders – over a **simulated page** instead
of a camera picture, so an entity (model, video, image, chroma key) can be placed and tuned at the desk, on the desktop
or on a phone, saved to the instance's database and published as a content version. The reader carries nothing of it
(RULES #32); the three parts are described in `agents/research/2026-10-29-editor-architecture.md`.

```
engine/   the base: content runtime + AR scene (three.js), no routes, no accounts, no UI
client/   the reader: the engine with the 8th Wall tracker
editor/   the editor: the engine with the mock tracker and its stage, the panels, saving, publishing
server/   the instance's API: /api/editor/* (docs/server.md "Editor data")
```

The pages: **Experiences** (`/editor/` – the experiences, import, AI connections), a **experience** (`/editor/<experience>/` – its scenes and publishing) and the **workspace** of a scene (`/editor/<experience>/<scene>/` – the tree, the stage
and the panels). The admin page is [admin](admin.md).

## Who may use it

An **instance user** of the accounts API with the role `editor` (the instance is Building Fictions; the reader's
accounts are the same table – [server, "Roles"](server.md#roles)). An admin gives the role on the **admin page**
`/editor/admin` ([admin](admin.md)), or from the shell with the admin secret:

```bash
curl -X POST -H "X-Admin-Secret: $OSCT_SECRET" -H "Content-Type: application/json" -d '{"email":"name@example.com"}' https://osct.porschuetz.de/api/admin/editors
```

The editor signs in like the reader (a code by email, or a password the account set) and refuses everyone without the
role. The **first editors and admins** of an instance need no secret: the addresses in the API's `EDITORS` / `ADMINS`
settings (GitHub environment variables of the same names, comma-separated, written into the server's config by the
deploys) get the role when they sign in.

**The session is a cookie** (#207, [server, "Sessions, cookies and CSRF"](server.md#sessions-cookies-and-csrf)): the
sign-in sets the API's HttpOnly cookie `osct_session`, which no script on the page can read – the editor keeps nothing
about the session in `localStorage`, only the session's CSRF token in memory, sent as `X-CSRF-Token` with every write
(`request` in `editor/src/lib/api.ts`; uploads, the CSV download and the engine's draft fetch take the same path). At
startup the editor asks `GET /user` whether the browser is signed in. The cookie is the site's one sign-in: signing in or
out in the reader at `/` does the same for the editor, and the other way round. A write refused 403 `csrf` (the cookie
was replaced meanwhile, e.g. by a sign-in in the reader) renews the CSRF token from `GET /user` and is sent once more;
when the cookie now belongs to another person, the editor's session ends.

A session that ends while the editor is open – it expired, the person signed out elsewhere, the account lost its role –
goes back to the sign-in form with *Your session ended – sign in again.* (#208): any API call answered 401 while signed
in ends it (`editor/src/lib/api.ts`, `session.svelte.ts`). The route stays, so signing in again returns to the same
page. The sign-in calls themselves (a wrong code or password), the sign-out and the startup check answer 401 without
that note.

## Try it (the demo experience, or the fixture's studio scenes)

The **demo experience** (`fixtures/demo/`, `DEMO.md` – the staging database's export since #322): nine scenes that use
every node type, placement, filter and component, twenty plugins, and a narrative across its pages – the key on page 1 opens the door on page 3, the lamp
lights when the door opened, a tally counts the pages found, a tap switches a scene ([plugins](plugins.md) "The demo
experience", the note `agents/research/2026-10-30-demo-book.md`). The fixture's **studio scenes**
(`fixtures/content/FIXTURE.md`, pages 28–31) are the smaller scene of every entity type, placement and filter. Locally,
with SQLite and the local content store:

1. `server/api/config.local.php` (not committed, copy of `config.local.php.example`): `DB_SQLITE_PATH` (in `var/db/`), a
   `SECRET`, `MAIL_TRANSPORT => 'log'` (the mails land in `var/mail/mail.log`), `CONTENT_STORE => 'local'` (published
   content goes to `content-store/` – [server, "Content store and var"](server.md#content-store-and-var)), and the dev
   servers in `ALLOWED_ORIGINS` (`http://localhost:5175, http://localhost:5174`).
2. The reader with the demo: `cd client && OSCT_CONTENT_DIR=fixtures/demo npm run content && npm run dev:http -- --port 5174`
   (the fixture: `OSCT_CONTENT_DIR=fixtures/content`).
3. The API: `cd client && npm run dev:api` (127.0.0.1:8080). Make yourself an editor with the curl above against
   `http://127.0.0.1:8080/api/admin/editors`.
4. The editor: `cd editor && npm install && npm run dev` → http://localhost:5175/editor/ (its `/api` is proxied to
   the dev API). Sign in: the code is in the mail log.
5. **New** (the + card) → *From an export* → *URL* `http://localhost:5174/src/game.config.json` (the reader's dev server serves its bundled
   configuration), *assets at* `http://localhost:5174` → Next → the slug `demo` → Create. The experience opens with its scenes.
6. Open *The key*: the stage shows the scene's targets with their entities, the key is found and unlocked – the
   **Inspector** shows the scene (selected when the workspace opens), and the **Log** tab (its *log* link) has the
   timeline of the finds. *tap* → *The key* takes it: its **behaviour** rule (#88, select the key to see it in the Inspector) plays
   the model's clip `rattle`, sets `hasKey` (experience, boolean, true) and emits `keyRattled` – in the timeline (newest
   first) the rule's `behaviour` line sits under the events it caused. Walk with › to *The door*: its rules hide the
   hint and emit `openDoor`, the `door` plugin lifts and turns the door, `stage · doorOpen = true`, the lamp on the right
   page shows. Switch a target off and on with the tree's eye (lost, found again), *Replay the first find* in the
   stage's right-click menu plays it again, *reset* in the **Variables** tab starts a new game – on *The door*
   the hint shows then; *set* `hasKey` (experience, true), switch the door off and on, and it opens without a visit to the
   key's page. Open *The switch* and click the entity on the stage: the next scene shows; its *post-processing* holds
   *scanLines* switched off – the toggle in the pass's head turns the lines on. The **Code** tab lists the twenty
   plugins (compiled by the content build, their sources next to them): change one, **Run**, and the stage shows it.
   Move a node in the **Inspector** (type a scale, or press and slide) – the top bar says *Saved* a moment later –,
   then **Publish** – it goes to
   `local · this server`, the local API's own environment. With the fixture: open *Studio A – models* the same way.
7. The reader reads the published version when it is started with
   `VITE_CONTENT_BASE_URL=http://127.0.0.1:8080/api/content/local` (`<base>/osct/latest.json` names the new build –
   every experience opens at its own path, `/osct/`, `/demo/`, #343; `/` opens the default experience an admin set on
   the experiences page, #484).

**For the people who use the editor** there is a documentation site at `/docs/` – the editor guide, tutorials for editors
and admins and the API pages ([docs-site](docs-site.md), #336); this file stays the developers' account of the editor.

The one-page version of this flow for editors, with the diagram, ships with the app at `/docs/tutorials/`
(`client/public/docs/tutorials/index.html` – a static page, served by the site's `.htaccess` like any file). Its other
chapters bring an experience in (the CDN, a URL or a file, the assets base, what is on the CDN – #95), walk through the demo
experience (#148) and tour the editor's tools, with screenshots of the editor (`client/public/docs/tutorials/import/`,
`demo/`, `tools/`).

On staging the same flow runs against the CDN: `CONTENT_STORE=bunny` with the storage zone's credentials in the
`staging` GitHub environment ([deploy](deploy.md)); *Import → Published* takes an experience's current version, publishing
(to `staging · CDN`) writes a new one, and the staging reader sees it on its next start.

**The demo experience on staging** lives in the staging database like the book (#322 decision (b), as in SCUTOONS):
it is edited in the staging editor and its **Publish** writes the experience **`demo`** – its own store
`https://buildingfictions.b-cdn.net/osct/staging/demo/`, next to the book's (#87); the book stays what staging's readers
get ("A store per experience" below). `fixtures/demo` is its committed export – after a change worth keeping, export it
again (`osct content export --experience demo --from draft --out ../fixtures/demo --force` against the staging API,
[content](content.md) "Export") and commit. The workflow *Demo book* (`.github/workflows/demo.yml`) only builds that
export as a check; it no longer syncs (that competed with the editor's Publish). A fresh instance gets the demo by
*Import → URL* with the store's base URL, or from the folder. On a phone, the staging reader opens it at `https://osct.porschuetz.de/demo/`
([content on the CDN](content-cdn.md)).

## Experiences, import and publish

### The Experiences page

`/editor/` (#153, #348, #356 – `editor/src/routes/(app)/+page.svelte`, the words and rules in `editor/src/lib/experiences-page.ts`)
is a **workspace** on the same shell as a scene's and the landing's ([The workspace](#the-workspace)): the **stage** is a
plain page of **the books** – no 3D – and the panels float over it, remembered per workspace (`Floats("experiences", …)`):

| Panel | Tabs | Starts |
| --- | --- | --- |
| **Inspector** | **Inspector** (quick access, the New flow or a book's sheet) · **AI connections** ([below](#ai-connections)) | along the right side, the full height; it folds, never closes |
| **Info** | Info | folded at the bottom left |

There is no History here: the instance has no history across its experiences but the quick access's *Last worked on*
(each experience's History is in its workspaces). The top bar's **Panels** menu lists AI connections and Info and
**Reset layout**; a tab dragged out becomes a panel of its own, as in the other workspaces.

- **The books** (on the stage, scrolling inside it): each experience as its cover (title, author, where it is live – below)
  with a **Manage** button centred under it, and a dashed **+** card (*New*) at the end. A click on the cover or **Enter**
  opens it in the editor; **Manage** (or **Space** on a focused cover) selects the book (outlined, the button filled) and
  its sheet opens in the Inspector – Manage again closes it. **Tab** goes from cover to cover (the Manage buttons are no tab
  stops – 2026-11-23, #348); the arrows move the focus too (↑ ↓ a row), Home / End the first / last; an open sheet
  follows the focus; **Esc** closes it. Where a panel lies along the stage's left or right side over at least half its
  height, the books keep clear of it (`shelfInsets`); in a window too narrow for that (an iPad upright) they reflow under
  the panels. Under the books: the empty state (no experience yet, with the link to the tutorial), a load error, and a line
  for each environment whose content store cannot be read. The instance's **default experience** (the one `/` opens,
  #484) carries a filled **default** badge before its environments; with none set, a red line under the heading says
  *No default experience – <host>/ opens nothing* ([server](server.md#the-default-experience)).
- **The Inspector tab** is a region named after what it shows. Manage, New (the cards, the + card) and the ☰ menu bring
  it to the front of its panel, unfolded.
- **Nothing selected → quick access** (`QuickAccess.svelte`): the cards **New experience** (empty, step by step) and
  **Import** (file, URL or published), and **Last worked on** – the newest places across the instance's experiences from the
  server's change history (`GET /editor/recent` – [server](server.md#recent-places)): book · scene (· the entry, or the panel)
  · when · who (when not you; an AI connection's name in brackets). One row per experience and scene, five rows; a click
  opens that scene, a change on no scene (a plugin, a file, the environment) opens its panel (`?tab=code` …) on the first scene.
- **New experience** (`NewExperienceFlow.svelte`; from the card, the + card or the ☰ menu's *New experience…*): **1 Start**
  – *Empty* (one scene, nothing on it: `POST /editor/experiences` – [server](server.md#new-experiences)) or *From an export*
  (the source below); **2 Name** – the title (an export's own until one is typed) and the **slug**: the experience's id, its
  address in the reader shown whole – `https://<instance>/<slug>/`, nothing but `https://<instance>/…/` while there is no
  slug (#348: the preview used to show `%3Cslug%3E`) – and the folder of its content on the CDN. It is proposed from the
  title until one is typed and checked as the API does (`editor/src/lib/new-experience.ts`: lower-case letters, digits and
  dashes, none of the site's own paths, no experience of that id yet); *Fixed once published – printed codes depend on it.*
  **3 Create** makes it and opens it in the editor – from an export the import goes to the new slug (`rename`, `create`,
  `title` – the API checks the slug as for an empty one).
- **The source of an import** (`ImportSource.svelte`, the one place the editor reads one – New *From an export*, a book's
  *Replace…*; the ☰ menu's *Import…* opens New with *From an export* chosen): **File** – an **export file** (below) or a bare
  `game.config.json`; **URL** – a `game.config.json`, or a **content base URL** (an experience's CDN folder with `latest.json`,
  e.g. `…/osct/staging/demo`) whose current version is taken; **Published** – the current version of an experience live on
  this instance's environment, read by the server from its own store on the CDN. *assets at* = where a bare configuration's
  `/assets/content/…` paths resolve (a content base and an export file bring their own) – every draft and publish points
  there, no media is copied.
- **A book's sheet** (`ExperienceSheet.svelte`; its Manage, or Space): title, author, the reader address; **Open** (primary);
  **Export** – the draft as one file `<id>-<build>.osct.json` (`GET …/export/file` – [server](server.md#export-file)): its
  configuration, its files' list and the Code tab's plugin sources, the import body Import reads back (here or on another
  instance); the media stay where they are. **Replace…** step by step: the source, then the comparison below (`ImportCompare.svelte`
  – the build, scenes, entries, targets, shared entities and plugin sources each side, the edits since the import that are
  lost, plugin code the export replaces), then *Replace the draft*; *Readers keep the live version until you publish.*
  **Versions**: the publish log (when, environment, who, its note), the live mark on what each environment's readers get, and
  **make live** on every older build of this instance's own environment – after the confirm *Make the version of <time>
  live on staging again? Readers get it on their next start. The draft is not changed.* (`POST …/versions/{build}/activate` –
  [server](server.md#make-a-version-live-again)). Builds are kept in the store, so any of them can come back; the log gets a
  row *Made live again*.
  **Default** (#484), the row under the actions: a toggle whether `/` opens this experience – *opens at <host>/* when on.
  On takes the default from the book that had it (one per instance), off leaves none; it saves at once
  (`PUT /admin/default-experience`). Only an admin can switch it; for an editor the toggle shows the state and is
  disabled.
  **Delete experience…** at the end of the sheet (#348): the server's impact in a red warning – what goes (scenes, entries,
  plugin sources, the Library's records, the history, the publish log), where it is live (readers there keep the published
  build, but no one can edit, publish or take it back any more), *Export it first* – and **Delete for good** only once the
  experience's id is typed exactly (`DELETE /editor/experiences/{id}` – [server](server.md#deleting-an-experience)). The
  content store's builds and uploaded files stay.
- The **☰ menu** on the experiences page has *New experience…* and *Import…* (`experiences-menu.svelte.ts`): both open the
  New flow in the Inspector.

### Import: what comes in

Before the comparison, the source step shows what an import would bring in (#182, `POST /api/editor/import/preview` –
[server](server.md#import-preview)): *From* (the content base), the build with when it was built and became current on
the CDN, the app and content schema version, the **one experience** in it (title · id) and what it holds (scenes, entries,
targets, shared entities), and where its media resolve (*Assets at*). *Published* reads it at once (the server knows the content base), a URL once typing pauses (the browser
reads the content base's `latest.json` or the `game.config.json`, the server checks it), a file when it is chosen; the
import then sends exactly what was previewed. The import goes to the experience the flow names – the new slug, or the
selected book for *Replace…* (`rename`: the configuration's `experience.id` becomes that one's, so another experience's
export or published version can be brought in under it). A source that cannot be read – the CDN offline, no `latest.json`,
one that names no build – shows the error with the URL and *Try again*.

### Import: the version comparison

Importing replaces an experience's draft, so over an experience that exists *Replace…* shows a **comparison** first and imports only
when the person confirms there (#183, #348): the incoming build against the build the draft is based on – its id, when it was
built, the app and the content schema version that built it (differences in bold) –, who imported the draft's base and
when, the draft's **edits since that import** (their number, the newest five from the change log – who, what, when; an
AI connection's edits name it), what each side holds (scenes, entries, targets, shared entities, plugin sources – the plugin code an export replaces is named) and whether the draft as it is now is live anywhere. **Replace the draft** (or *Import
again* when the same build comes in and nothing was edited) imports; *Cancel* goes back to the form. The comparison is
the API's first step (409 `confirm-import`), the button sends its confirmation – when the draft changed meanwhile, the
form shows the new comparison and says so. Importing from any environment stays open.

### Publish: the instance's own environment

An instance publishes to **its own environment only** (#183): a developer's machine to `local`, staging to `staging`,
production to `production` – the CDN keeps a folder per environment, and staging is for testing. There is no
choice of environment: next to **Publish** (the experience page's bar) the target is named with its backend – `staging · CDN`
(a connected CDN has priority) or `local · this server` / `staging · this server` (the directory store of an instance
without a CDN, [server, "One environment per instance"](server.md#one-environment-per-instance)) – and where the experience
is live (*live on staging, production* or *draft only*). Wherever this server is the target, a short *No CDN connected*
stands next to it (its help in the Info view has the whole line). Another environment is published from its own editor
(the API refuses it, 403 `other-environment`).

**Publish** opens one overlay in the middle of the dimmed page (#345, 2026-11-22: more to the point than the dropdown
dialog before; `PublishButton.svelte`, its words in `publish-overlay.ts`) – no browser dialog. Three states:

1. **Confirm** – *Publish “Test Experience” to staging?* and *Last published: today 07:53* (local time, from where the
   experience is live; *Not published on staging yet.* before the first). Warnings only when they matter, set apart by
   white space, no dividers: the logic's problems for the whole experience as the Log tab lists them (*2 warnings in the
   logic* and the first one; errors in red, and the button says **Publish anyway** – they never block); a saved Code
   tab source that does not compile or that the type check refuses is one danger line and **Publish** stays off (the
   sources are type-checked and bundled when the overlay opens). A refused plugin gets *Show in the Code tab* (the overlay
   closes, the tab opens on it), and a **known fault** (#366, `shared/plugins/repairs.ts` – code made with *Make it code*
   before 6.17.1) names itself and offers **Repair <plugin>**: the repaired files saved as the person's own save (through
   the autosaver – a change in History, Undo brings the old files back; the person saved it, so the plugin guard does not
   ask them about it), the publish's check again, and with nothing left **Publish** is on. **Publish** or **Cancel**; Esc
   or a click beside the overlay cancels – in this state only.
2. **Running** – *Publishing…*, then *Writing the build…* until latest.json names the build, from then *Live for readers
   ✓*; the export archive's count as a bar with *Archive 412 / 1522* (the bar runs without a count before that – the
   job's `parts` tell the archive's files from the build's, [server, "Publish jobs"](server.md#publish-jobs)), and *Keep
   this page open until it is done.* No Cancel; leaving the page (a reload, closing the tab, another page of the editor)
   asks first – on a host where the server cannot write on after its answer, the editor's polls write the rest.
3. **Done** – *Published*, *Live on staging. 3 files new, 1524 were already there.* (the job's done and skipped counts),
   **Close** and *Open reader* (`/<experience>/` on this instance – it serves its own environment). It closes itself after
   2 s unless the pointer is over it or the log is shown. **Failed**: *Publish failed* with the server's message and
   code. A gateway that gives up on the request (502/503/504 without the API's answer, no answer) is no failure:
   the overlay finds the publish's job (the experience's newest, one that was not there before the click) and follows it;
   only when none turns up does it say *Publish outcome unknown* – never *504*.

**The log** shows only on **Ctrl+L** while the overlay is open – no visible toggle (2026-11-22: it is not meant
for everybody; the Library's key stays with the overlay). It is a small log with a time per line: what used to be on the step – the target with its backend, the draft's build, the build it
replaces, *6 plugins transpiled, not type-checked*, the No CDN line – then every change the polls bring: *build written (3
files)*, *live on staging*, *archive 412/1522*, files already on the store, *export archive written*, errors. The overlay
keeps the keyboard while it is open (no key reaches the page; Tab stays inside) and gives the focus back to the Publish
button when it closes. Opening Publish while a publish of the experience runs (another tab, after a reload) follows that one
at once, and a second publish while one runs follows the running one (409 `publish-running`).

### A store per experience

Every experience has a content store of its own in each environment (`<title>/<env>/<experience>/latest.json`,
`…/<experience>/<build>/` – [content on the CDN](content-cdn.md), #87; until then an environment served one experience and
publishing another asked to replace it, #143). So several experiences are published on one installation – any experience
can publish to staging and production, and a publish only ever replaces that experience's previous build. Readers open
every experience at its own path, `/<experience>/` (#343) – `/` opens the experience the browser opened last, else the
instance's default.

- **Where an experience is live.** The Experiences overview shows under each experience *live on staging · build … · since …* (one line per
  environment that serves a build of it) or *draft only*; next to Publish the experience page shows the same in short. An
  environment whose store cannot be read gets a line under the list.
- **Going back** to an earlier version is publishing that draft again: when the draft is unchanged, its version is still
  on the store and only `latest.json` moves back – nothing is uploaded again.

## AI connections

Connecting an AI agent is a first step of working here, so it is a tab of the Experiences page's Inspector panel (#142,
#194, #273, #356, `lib/AiConnections.svelte`, `lib/mcp-setup.ts`) – drag it out to see it beside the books' sheets. It
has two views of its own:

- **Connect an AI agent** – one line on what an agent does here (works as you, saves drafts, never publishes), then three
  steps: **1** *Which agent?* – segmented pills **Claude Code** / **Claude Desktop** / **Codex CLI** / **OpenCode** /
  **Cursor** (kept in this browser under `osct-editor-mcp-client`); **2** the prompt to paste into it (`agentPrompt`):
  check Node 22, download this instance's `/mcp/osct-mcp.mjs` into `~/.osct/` (or use the file typed by hand), add the
  client's entry – `claude mcp add …`, `claude_desktop_config.json`, `~/.codex/config.toml`, `opencode.json`,
  `~/.cursor/mcp.json` – with the server's name `osct-<env>` after `GET /health`, `OSCT_API_URL` and the token, ask for a
  restart, then `whoami` and `describe_content_model`; it tells the agent to keep the token secret and, if it cannot run
  commands, to show the steps instead. With no token yet one is made as the tab opens, named after the agent and the
  machine the browser reports ("Claude Code on Windows"); with tokens, **Create token & copy prompt** makes one and copies
  the prompt (a token is shown only once, so every agent gets its own). The token stays on the page until it is left –
  switching the panel's tabs keeps it (the page holds it) –, never stored. **3** the agent sets itself up. *Set it up by hand* (closed) holds the download link, the field for
  where the file was saved (`osct-editor-mcp-file`; a checkout's folder gets `mcp/bin/osct-mcp.mjs` appended), the
  client's snippet with **Copy** and the four values any MCP client takes ([mcp, "Connecting an agent"](mcp.md#connecting-an-agent)).
- **Existing connections** (with their count) – a name and **Create token** (the token shows once in a framed box with
  **Copy**; the prompt has it too). The list: each token's name and prefix, *last used* (never, 5 min ago, yesterday …)
  and *expires* (red in its last 14 days and once expired), **Renew** (182 days from today – the same token works on)
  and **Revoke** (asks first; it stops at once). Every call is the person's own session – the API refuses them to a
  token ([server, "AI connections"](server.md#ai-connections)).

## The experience page

> **Since 1.105.0 (2026-11-18):** the experience page and its Pages view are gone. An experience's address opens the scene
> last open in this browser, else the first; the Scenes panel under the stage has the scenes, their order and groups. An
> experience without scenes offers its first one. The editor says **Experiences** where it said Books.

`/editor/<experience>/` opens the scene last open in this browser, else the first (`osct-editor-last-scene:<experience>`). The
experience's texts and settings are the Inspector's ([Inspector: the experience](#inspector-the-experience)), its entries are found with the
[experience search](#the-experience-search) and edited in their scene; the environment is its tab in the workspace. **Publish** with
its target and where the experience is live is in the top bar ([above](#publish-the-instances-own-environment)).

### Scenes (schema 3.0, #319)

An experience is an ordered list of **scenes** (`agents/SCENES.md` "Schema 3.0") – no page numbers anywhere: a scene has
its `label` (what the reader's switcher and lists show – `186–187`, `Cover`, `Studio wall`; empty: its id), an optional
group and its **surfaces**, each with its size and its `place` in the scene's coordinate system. **A double page is one
surface** (twice the page's width); a cover is a single scene first in the order; a wall is a surface standing ahead.
The [Scenes panel](#the-scenes-panel) under the stage shows them as cards (`SceneCards.svelte`, the model
`scene-strip.ts`, the data and actions `scenes.svelte.ts`): a card is the scene's **surfaces side by side**, each with its
reference image (#314, fitted as it says) and the prints of the targets lying on it (`surface-preview.ts`,
`SurfacesPreview.svelte`), with the scene's label and its target count.

- **Open, pick, drag** in the Scenes panel: a click opens the scene's stage, Shift+click picks a range, Ctrl+click one
  more; the picked cards – or a group's band – are dragged to a new place, over a group's scene they join the group. The
  drop is written at once (`POST …/scenes/move`) – nothing renumbers, the order is the scenes' only order.
- **+ Scene…** and the dashed **+** tile add a scene from a **preset** (`POST …/scenes`, `SCENE_PRESETS`): **double page**
  (one surface of 2 × the page's width), **single page**, **wall** (2000 × 1500 mm standing ahead, `rx` 90). The
  workspace's creation step (`NewSceneForm.svelte`: preset, label, after which scene) opens from
  **+** in the Inspector's head at the last scene and from the tree's scene row menu (*Add a scene after*).
- **Removing a scene** (`deleteScene`, `DELETE …/scenes/{id}`) takes the two steps of a removal (#198,
  `RemovalConfirm.svelte`, words in `removal.ts` – *Removes scene “4–5” with …*); the scene the experience opens on
  (`initialScene`) cannot go.
- **Gone with schema 3.0** (no backward compatibility – 2026-11-18): the page images and the Pages view (#251 –
  a surface's reference image is the editor's picture of it), the matter scenes (#296), the titles pages gave (#298's
  scene titles), the scene grid and the layout sheets as the cards' and the stage's pictures, the formats and the
  fixed / free layouts. The book's layout (`content/layout/`) is no longer read by the editor: its sheets become surface
  references (the server's migration, part B of #319).

### Texts: entries and the experience

The reading side of the experience (#223): the API's routes are `docs/server.md` "Texts", what a body means is
`docs/content.md` "The text: Markdown and variables". The onboarding is no part of it: it is the reader's own UI,
translated with the app (#236, `docs/content.md` "Onboarding screens").

- **An entry's form** (`EntryForm.svelte`, the logic in `entry-edit.ts`) – in the Inspector's place when the tree
  selects an entry, in the order the view had: title, category (segmented), access page (`ScrubNumber`; a page on another
  scene moves the entry there with its save – the form stays, its head names the scene), author, tags (one line, commas), the
  **text** in a textarea with its **live preview**, the picture (a `FileField`: *Library…* opens the Library as its picker
  in the Inspector's place – the form stays mounted underneath, its edits kept –, *Upload…* uploads; *remove the
  picture*), a link's URL (*open* only over http(s)) and the target with *select the target*. The fields come from
  `GET …/entries` as the content holds them (`entries.svelte.ts` – an imported picture's path unresolved, shown below the
  experience's assets base); the form [saves itself](#autosave): only the fields that changed (`PUT …/entries/{id}`, an
  emptied author, picture or link removes it), the draft is read again, and the stage is built again only for what it
  shows of an entry – a changed title (its `{{entry.title}}` text nodes) or page. The form keeps what was typed: a
  save's answer never writes over it. *Undo edits* takes the entry back. What keeps the save back is listed under the
  form (the API's checks before it is asked) and named in the top bar.
- **The preview** is the reader's renderer (`shared/text/entry-text.ts` `renderEntryText`) – the same Markdown, the same
  escaping. On the stage the variables have their current values: the stage's `vars`, read innermost scope first like
  `api.vars.get`. Under the preview the variables the
  text reads are listed with their value and scope (or *not set*), and every construct that does not parse is named
  (`exprMessage`).
- **entry…** in the Tree footer's **+ add** menu (#237, #337) makes an entry without a printed image on the scene – read in the
  reader's list only, like a glossary term: title, category and access page (one of the scene's pages, `NewEntryForm`,
  `POST …/entries` without `target`); its form opens in the Inspector. On the stage the variables have their values; an
  entry found with the [experience search](#the-experience-search) opens the same way.
- **The experience's texts** (`ExperienceTexts.svelte`) – in the Inspector while the experience is selected (the top bar's experience crumb,
  [Inspector: the experience](#inspector-the-experience)): title, author, publisher; saved by themselves → `PUT /editor/experiences/{id}`.
- Every text field is one value today; a language variant (#224) becomes a draft of the same shape per language, so a
  language switch can be added to these forms without reshaping them.

## The workspace

`/editor/<experience>/<scene>/`: on a desktop and an iPad the **stage** is the whole window and the panels **float** over
it ([Floating panels](#floating-panels), #308) – the **Tree**, the **Inspector** with its tabs, the **Scenes** filmstrip,
**Info** and the stage's **Tools**. The editor is for desktop and iPad only (since 2026-11-18): the phone's layout –
a sheet at the bottom with the tree as a tab, ‹ › over the stage – is gone (#317). The Inspector's tabs (#229, `lib/panel-tabs.ts`): **Inspector** (what is selected), **Environment**,
**Library**, **Code** – no Stage tab: the scene is the Inspector's, the preview settings are the stage toolbar's; a tab
stored before (`stage`, `entity`) opens the Inspector, as does a first visit.
The experience's second workspace, on the same shell, is its landing page ([The landing workspace](#the-landing-workspace-356));
the top bar's **Scenes · Landing** switches between the two. The Experiences page (`/editor/`) is a workspace on the shell
too, its stage the books ([The Experiences page](#the-experiences-page)).

The Inspector's head: its grip and icon (the handle), the tabs – as words, or as icons in a panel too narrow for them
(under 24rem, 28rem with a finger), so the head stays one line (#172) – and, on the last scene,
a **+** that opens the creation step of a new scene (#238). ‹ › live in the Scenes panel's head (#307; ← → still
step); back to the scenes is the top bar's experience crumb (#250).

When the draft cannot be loaded (the API is down, the experience is not there) the stage area says why with **Retry** instead
of *Building the stage…*; an action that fails (a removal, a target image, the reload after a change) shows its error
over the stage until dismissed (#208).

### Floating panels

On a desktop and an iPad (#308, after the SCUTOONS deck editor's floats – `deck/kit/src/editor/floats.rs`) every panel
of the workspace floats over the stage: `components/FloatingPanel.svelte` draws one (built once, RULES #32), its
placement is pure in `components/floats.ts` (tested in `lib/__tests__/floats.test.ts`) and one workspace's set is a
`Floats` (`components/floats.svelte.ts`). Each panel is declared once in the workspace's spec list (`SCENE_PANELS` in
the page): id, name, icon, what it is for (its head's help in the Info view), its default place by a **corner and an
offset**, its size (rem, `fill` – all the room the others leave – or `content`, the toolbar), its least size, folded or
closed by default, **essential** (it folds but never closes) and **inline** (a toolbar).

| Panel | Default place | |
|---|---|---|
| Tree | top left, the full height | |
| Inspector | right, the full height (36rem wide while the Code tab shows, until it is resized) | essential |
| Scenes | bottom, between the Tree and the Inspector | |
| Info | bottom left, folded | |
| Tools | top left over the stage, beside the Tree | inline, essential |
| Logic | bottom right, closed ([the Logic panel](#the-logic-panel-239)) | |

- **Move** by the head (its grip, icon and name; ← ↑ → ↓ on the focused handle, Shift for larger steps): the panel
  follows the pointer over the others; let go, it **stays where it was dropped** (#364, 2026-11-23: no snapping,
  only kept inside the stage area) – over another panel too, the one in front on
  top – only kept inside the stage. It is then **free** (`Place.free`): the layout neither pushes it nor makes room for
  it, and it keeps the size it had (a toolbar follows its content). **Moving a panel moves nothing else** (#368): while
  it is held the others keep their places (the hand's views, no layout), and let go, a panel the layout would move
  because of it – a `fill` panel growing into the room it left – is pinned where it was by its own corner, free too (a
  toolbar only when its corner would move, never for its length). What a page lays out by the panels (the experiences
  shelf's margins) reads `Floats.resting` – the views before the grab – so it follows once, on let go. Reset layout lays
  every panel out again. The panels
  the layout places sit flush against the stage's walls and each other – no gap since #364 (it was .5rem).
- **Resize** by its edges and corners (wider grips with a finger). The resize **makes room** (#329, `evade` in
  `floats.ts`): the panels in its way move on, away from the moving edge (one pushes the next), and at the wall they
  shrink – the one nearest the wall first – down to their least size; the resized panel stops where they can give no
  more. Panels not in the way stay. A free panel's resize moves no other (#364). Let go, that arrangement is the stored layout (a panel that shrank keeps its new
  size). A double-click on an edge gives the panel back its own size.
- **Fast**: a drag is laid out once per animation frame (the pointer events between coalesce); during a resize only the
  pushed panels' boxes change (`left`/`top`/`width`/`height` – their content is not drawn again) and nothing is stored
  until the pointer is let go.
- **Fold** to its head by a **double-click on the head** (not on a tab – a click or double-click on a tab only shows
  it), or Enter on the focused handle (#318; the chevron is gone) – the pill: grip, icon, name of the tab it shows; folded
  or open is remembered per panel. The inline toolbar folds to its icon, which a click opens again. **Close** (×, not on
  the panel holding the Inspector, not on the toolbar); the top bar's **panels menu** lists the tabs – ✓ open, a click
  closes one or brings it back into its home panel – and **Reset layout** (every panel at its default place, every tab
  in its home panel).
- **The order of growth**: each panel first gets its least size where its place is, then grows from its corner towards
  the size it asks for; an earlier panel leaves a later one the room that one asks for, a `fill` panel takes what is
  left. So the Tree and the Inspector stand the full height beside the Scenes strip, and an Info opened at the bottom
  left takes its room from the Tree.
- **The place is kept by the nearest corner** (the distances to its walls), so a panel comes back where it was after the
  window changes size; the panel touched last lies in front. Where every panel lies, folded or closed and the size it was
  resized to is remembered **per workspace in this browser** (`osct-editor-panels`, `lib/storage.ts`); Reset layout
  removes that workspace's layout.
- The Scenes panel and the Info view in a float have no fold and no sash of their own – the float's head folds them,
  its edges resize them; the Scenes cards scale with the panel's height.

### Universal tabs (#318)

Every content of the workspace's panels is a **tab** – Tree, Inspector, Environment, Library, Code, Log, Variables, Scenes, Info,
History, Logic (`SCENE_TABS` in the page: id, name, icon, what it is for, its **home** panel) – and any tab can live in
any panel. A panel's head shows its tabs (words, or icons in a panel too narrow for them: `wordTabs` counts the tabs);
the pure part is `components/float-tabs.ts` (tested in `lib/__tests__/float-tabs.test.ts`), the state lives in `Floats`
(`arrangement`: panel id → its tabs in order and the one it shows), `FloatingPanel` draws the tabs and handles the drag.

- **Drag a tab** (pointer events – mouse, pen, a finger on the iPad): over another panel's **head** it lands before or
  after the tab under the pointer (before the first tab whose middle lies right of it) – a line marks the place and the
  panel is outlined; over another panel's body at the end of its tabs; within its own head it takes a new place.
- **Drag a tab out onto the stage**: it becomes a **panel of its own** (`float-<n>`) at the drop point – as large as its
  home panel's size where that is a number, else the panel it left, at most 24rem – free, like a moved panel (#364).
- A panel whose **last tab leaves closes**: a home panel is closed (the panels menu brings its tabs back), a panel made
  by a drag goes, its place with it.
- **The Inspector is never lost**: the panel holding it has no close (wherever it lives), the panels menu does not list
  it, and a stored arrangement without it (edited by hand) gets it back in its home panel.
- A link from one content to another (the Logic panel's plugin → Code, the Inspector's Code / Environment links, a
  selection → Inspector, undo's history → History) shows the tab where it lives; a closed one comes back into its home
  panel. A selection does not take the place of the Tree in a panel showing it (the Tree shows the selection itself).
  The Code tab asks the panel showing it for 36rem (until it is resized). The forms and removal steps open in the
  Inspector tab.
- **Remembered** with the layout, per workspace in this browser: under `@tabs` (`{ v: 1, panels }`) beside the panels'
  places in `osct-editor-panels`. A layout stored before #318 is **migrated**, not reset: its places stay, a home panel it
  had closed keeps its tabs closed, the Inspector panel shows the tab it showed (`osct-editor-tab`, read only for this).

### The Scenes panel

Under the stage, on a desktop, the stage column ends in the **Scenes panel** (#307 phase 3a, `ScenesPanel.svelte`; the
design `agents/design/scenes-filmstrip.html`): the experience's scenes as a **filmstrip** – the row of stops the reader's
bottom switcher shows. The tree keeps the left column and the Inspector the right.

- **The head**: ▾ collapses the panel to its head (▴ opens it), the experience's name, how many scenes and groups and how many
  are picked; **+ Scene…** adds a scene from a layout preset after the open one (a front cover goes first, a back cover
  last) and opens it; one **group toggle** – a folder icon groups the picked scenes (Ctrl+G), folder-minus ungroups (Ctrl+Shift+G); ‹ › the
  previous / next scene. The mouse wheel scrolls the strip sideways (up/down, no Shift), as the arrow keys do. The **sash** above it
  is dragged (or ↑ ↓ when focused) to make the panel taller – the cards scale with it, down to a minimum height; a double-click restores the default. Open and height
  are remembered in this browser (`osct-editor-scenes`).
- **The cards** (`SceneCards.svelte`, the same as the experience page's): the scene's picture, its name and target count; the
  **open scene is framed gold**, the **picked** ones blue. A **click** opens a scene (and picks it alone), **Shift+click**
  picks the range from the last one, **Ctrl+click** adds or removes one. With the focus on a card ← → move the pick
  (Shift: extend it), **Enter** opens. The **+** at the strip's end adds a scene at the end.
- **Groups are bands** over their scenes: the label, the scene count and the target count – in the warning colour with ⚠
  above the **loading window** (`GROUP_WINDOW_TARGETS` in `shared/api/editor.ts`, a first guess of 20 until #300
  measures the window on the phone). A **click on a band** selects the group: the Inspector shows it
  ([Inspector: a group](#inspector-a-group)).
- **Drag** a card – the picked ones go together, as a block in their order – or a **band** (the whole group) along the
  strip: a ghost follows the pointer, a **gold line** shows where they land and the band they join lights up; near the
  strip's ends it scrolls. Over a group's scene a dropped scene **joins the group**, over a scene of no group it leaves its
  group; a band keeps its group and lands between groups only. Esc ends a drag without a change. The drop is the
  confirmation: `POST …/scenes/move` with `apply: true` in one go – nothing renumbers, the draft follows (‹ › and the
  stage keep the new order).
- **Ctrl+G** makes a group of the picked scenes (`POST …/groups`, label *Group n*; they come together where the first
  is) and selects it, so its label can be typed at once. **Ctrl+Shift+G**: the picked scenes leave their group in place
  – a group all of whose scenes are picked goes as a whole (`DELETE …/groups/{id}`) –, or, with a group selected and no
  grouped scene picked, that group goes. Both keys work anywhere on the page but in a field.
- The pure logic – runs and bands, counts, picking, the arrow keys, where a drop lands, the order and the move request it
  makes, the gold line – is `editor/src/lib/scene-strip.ts`, tested in `lib/__tests__/scene-strip.test.ts`.

### Autosave

Every edit shows live on the stage and **reaches the draft by itself** (#259) – the Inspector's entity (its rows, a
file picked or uploaded for a node, the tree's moves and removals, a gizmo drag), a target's placement, the
post-processing, the environment, an entry's form, the experience's texts. There is no Save button in the Inspector. Only the
Code tab keeps **Save** (Ctrl+S): half-typed code does not belong in the draft. Readers get nothing before Publish.

- **When**: a subject (a target's tree, a scene's passes, an entry, …) is saved once it was left alone for 0.8 s – a
  drag or a word being typed is not saved half-way – and a newer edit replaces the save still waiting. Saves run one
  after another, in the order they became due. A save carries what it writes, so it runs after its panel closed, the
  selection moved or the scene changed. Hiding or closing the tab starts what waits at once; while something is
  unsaved the browser asks before the page closes (`autosave.svelte.ts`, tested).
- **The top bar** says where the draft stands (`SaveStatus.svelte`): *Saving…*, *Saved*, or *Not saved* with what keeps
  it back – a failed save (**Retry**; a failure of the server or the network is tried again by itself after 8 s, a
  refusal waits for the next edit) or a subject that cannot be saved as it stands (a behaviour rule that is not
  complete, an entry without a title). In the tree a ● after a target's name marks a tree not saved yet.
- **Quiet**: a target's tree and the passes are not built again by their save – the stage shows them already, the
  draft only takes them over (`Stage.adopt`), so clips, videos and the view go on. The stage is built again only where
  it shows the draft's own data: a target's placement, an entry's title or page, an entity several targets share.
- **Undo edits** (in each panel's foot) takes its subject back to how the draft had it
  before its first edit since the page was opened (`baselines.ts`) – the way back from a slipped drag or a removed
  node. It is saved like any edit. Step-by-step undo is the toolbar's (next section).
- **In the code**: a panel queues its save with every edit (`autosave.queue(key, save)`); a target's tree is saved by
  the workspace, not by a panel – every live tree of the stage (`stage.overrides`) is an edit the draft does not hold
  yet (`tree-autosave.ts`). A new kind of edit queues its own save the same way; it never adds a Save button.

### Undo, redo and the History (#312)

Every save is a row of the change log (docs/server.md "Reverting saved changes"), and the way back goes through it:

- **↶ ↷** in the top bar after the crumbs (in a scene's workspace; `UndoRedo.svelte` – the stage toolbar's first group
  until #364) and **Ctrl+Z**, **Ctrl+Shift+Z** / **Ctrl+Y**
  (not while a text field, a select or the code editor has the focus – they keep their own undo). Undo takes back the
  newest **step** of the person's own saved changes since the page opened: one save's rows, an autosaved burst of one
  thing (saves of it less than 8 s apart) or a revert's change set (`history.ts` `newestStep`). What waits to be saved
  is saved first. The server writes their `before` again as new changes; redo reverts that revert, until something new
  is edited. A plain undo runs at once; with a conflict, a change that cannot be reverted, later edits of the same
  thing or other people's changes it asks first.
- **The History panel** (the clock beside ↶ ↷ in the top bar, or the panels menu; closed at first): the experience's saved changes,
  newest first – when, who (you, an e-mail's name, an AI connection), what (the kind and its scene, entry or target)
  and before → after. Filters: scene (a scene's own changes, its entries', targets' and entities'), kind, person. A
  click on a row opens *Revert* (the change and the later edits of the same thing) and *Jump back to here* (every
  change after it, by anyone, as one change set); a change the log cannot take back says why.
- **The prompt** (`RevertPrompt.svelte`) lists what goes back, names later edits that will be lost and other people's
  changes, and the conflicts that stay. A revert reloads the draft, the stage and the panels. It changes the draft
  only – readers see it with the next publish.

### The Logic panel (#239, #334)

The **Logic** panel (the `nodes` icon; closed at first – the top bar's panels menu opens it) shows the experience's logic
as a graph, from the draft (and the stage's live trees of the open scene), **one level at a time** (#334, `agents/research/2026-11-20-logic-nodes-shared-concept.md`
§6): the **experience** (the groups, the scenes, the plugins, the variables set for the experience or the session and the
core events the rules listen to), a **group** (its scenes and what joins them), a **scene** and one target's **entity**. A
scene shows the **events** (a node's own `found` / `lost` / `tap` / `unlocked`, scene events, core events – pills), the
**rules** of its `behaviour` components, the **variables** they read and set (dashed), the **nodes** they play, pause,
stop, show or hide (filled) and the **plugins** on its nodes or touching its rules' names (a double frame). What a
plugin's code does is read from its source as written (`api.events.on("x")`, `api.vars.set("x", …)` – the stored source,
else the compiled module), *its code not read* until it arrived.

- **Moving**: a double-click, Enter or a box's arrow opens its level (a group, a scene, a target's entity); the
  breadcrumb, ↑, Backspace or Alt+↑ go back up. What crosses the level's border is a **stub** at its edge, named by its
  far end (*hasKey ← set in 1–2*); its arrow opens the far level and marks the same name's box there. The **search**
  finds any box of the experience and of every scene; a hit opens its level and marks the box.
- **The stage follows**: entering a scene opens it (as the Scenes panel does), entering an entity selects its node in the
  tree and the Inspector (on another scene: that scene opens first), a group or the experience is selected. **And the
  reverse**, while *Follow* is on: a selection elsewhere (the stage, the tree, the Scenes panel, the search) moves the view
  to the deepest level that shows it – unless the selected thing is already a box of this level, so a click on a box
  selects it without leaving the level. **A click** selects what a box stands for: a node, a group, the open scene, a
  plugin (the Code tab).
- **The URL** carries the level (`?logic=experience`, `group:<id>`, `scene:<id>`, `entity:<scene>:<target>[:<path>]`,
  ids percent-encoded), written with `replaceState` – no history entry per step. A link with `?logic=` opens the panel on
  that level; a scene's level only on its own scene's route.
- **Drawing**: `logic/project.ts` computes the level's view, `logic/flow.ts` places it (the layered layout of
  `logic/layout.ts`; boxes without a wire in rows under the graph, the stubs in a column before and after) and
  `LogicCanvas.svelte` draws it with `@xyflow/svelte` – the rendering layer only (decision L7): it pans, zooms and fits,
  and owns nothing: it reports gestures (a drag between ports, a click, a right click), the panel turns them into ops. It is imported on first use, so the editor's first
  load does not carry it. The boxes, pins and wires are drawn as the SCUTOONS deck draws its nodes, **with the deck's
  signal colours** – RULES #38's one exception (see *The deck's canvas* below).
- **Events between scenes never fire**: the engine builds the entities – and so the behaviour rules – of the open scene
  only (`engine/src/scene/ar-scene.ts`: a scene switch disposes the old scene's entities and builds the new one's; the
  loading window prepares image targets, not entities). An event a rule emits in one scene therefore never reaches another
  scene's rules; such wires and stubs are drawn finely dotted, labelled *never fires*. Plugins load for the whole
  experience, so an event to or from a plugin does fire; variables keep their scope across scenes.

Under the graph, the **issues bar** (#334, the SCUTOONS deck's Problems list and status-bar counts, more minimal –
`logic/issues.ts`): the **problems** across the experience as one quiet line – a mark, the counts in the deck's words
(*1 error · 2 warnings*) and, closed, the first issue truncated. A click opens the list (the state is remembered per
browser session, `sessionStorage`); a row is one line: the mark, the box's name and the short words the box does not
already say (*keyRattled · emitted, nothing listens to it*; the whole sentence is its tooltip); errors first. A click on a row
marks its box on the canvas (the search's flash) and, for a scene's problem listed at the group or experience level, opens
the scene's level first. **Errors** – something broken: a node an action names that is not there, a goto to a missing
scene, a type the rule refuses – have the error colour (a filled dot, the box's red border); **warnings** – it never does
anything: a variable read that nothing sets, an event listened to that nothing emits, an event emitted that nothing listens to, a
rule that listens to nothing – stay grey (a hollow ring, the box's border dashed; RULES #38). While a plugin's code is unknown
only the names a plugin could not set or emit are said. The level logic is pure and tested (`lib/logic/__tests__/`:
`project`, `navigation` – the URL, enter, back, stubs, follow, search; `apply` – every op, its refusals, the by-name
cases, which node types fit; `logic-homes` – scene and experience rules, goto, `when` wires, type problems; `canvas` – the
signal table, the cards, pins, groups and their ops; `live` – the live feedback below).

**Live feedback** (#334, 2026-11-21: a wire lights up when an event fires or a variable changes):
while the stage runs, the canvas shows what happens on it. The panel reads the stage's timeline (`stage.events` – the Log
tab's lines) and matches each **new** line to the level drawn (`logic/live.ts`, pure: `liveIndex` maps event names,
variable names and rules to wire and box ids once per flow; `liveHit` per line):

- **An event** (a core event – `targetFound`, `sceneChanged` …, a plugin's, a rule's emit): every wire that carries it –
  into its event box (a rule's emit, a plugin's `emits`, a node's declared event pin) and out of it (the rules' `on`, a
  plugin's `listens`), a bundled wire between scenes or a stub that names it (a derived edge carries its `names`) – and the
  event box. A node's own `found` / `tap` box is no bus event: its rule's line lights it.
- **`varChanged`** (the variable's name in its payload): the wires into the variable (sets) and out of it (the conditions'
  reads), a bundled wire or a stub that names it; its box pulses and shows the new value in its head (`= true`).
- **`behaviour`** (a rule ran – its target and node's name, or its scene, and its index): the rule's box pulses in its
  kind's colour, with the wire into its `on` and every wire out of its actions; at the group and experience levels a
  scene's rule pulses its scene's box.

A lit wire is drawn in its own signal colour, fully opaque and heavier, a glow running once along it from source to target
over a halo that fades in about a second (`LogicWire`, class `live` – apart from the pointer's `lit` / `dim`); a box's
border pulses once (`LogicBox`). Another firing starts the pulse again. With `prefers-reduced-motion` only the brighter,
thicker state shows, without movement. Only lines new since the panel opened count – the history is never replayed; Clear
in the Log tab starts again. **Trace** in the bar's **…** view settings (beside **Follow**) turns it off (on by default, kept in `localStorage`
`osct-editor-logic-trace`).
The engine numbers a rule from 1 in its `behaviour` line (`rule 1`), the documents from 0 – `liveHit` takes one off (5.1.0;
before, Trace pulsed the rule after the one that ran).

**Testing on the stage** (#334, 2026-11-21: trigger an event from the boxes by hand to see what firing it does down
the line): a box's right-click menu sets things off on the **running** stage –
the items come from `logic/fire.ts` (`stageItems`, pure and tested), the panel asks the stage:

| Box | Item | What it does |
|---|---|---|
| A bus event | **Fire on stage**, **Fire with a payload…** | `Stage.fire(event, payload)` → `StageCore.fire`: the plugin API's `emit` as the stage (`runtimeApi("stage")`) – the open scene's and the experience's rules that listen to it run, every plugin listens to it. The payload is typed in the menu's field as `key: value` pairs (commas, new lines or ` · ` between them; each value JSON where it reads as JSON, else the text – `parsePayload`). On a hover-capable device a **▶** on the box's head fires it at once (CSS `@media (hover: hover)`). |
| A core event (`targetFound`, `varChanged`, `sceneChanged` …) | disabled | The engine emits it (the runtime refuses an `emit`): find or tap a target, set a variable – a rule on it runs with *Run this rule*. |
| A node's own `tap` | **Tap on stage** | `Stage.tap(target)` – the reader's tap: every node of the target listens to `tap`, the plugins `targetTapped`. Only while the target is found. `found`, `lost`, `unlocked` are the stage's hooks – disabled, run the rule instead. |
| A variable | **Set on stage…** | A value by its type (`logicTypes`): a boolean picks true / false, a number, integer or text is typed (`parseValue`); written with `Stage.setVar` as the Variables tab writes it (`varChanged`). Its scope: the stage's scope of it, else the declared one, else the scope its rules set it in, else `scene`. |
| A rule | **Run this rule** | `Stage.runRule(home, index)` → the engine's `runRuleByHand` (`behaviour.ts`): the rule's actions as if its `on` came – **its when applies** (false: nothing runs, the panel says so), no other rule of that event runs. A node's rule is found by its target and its node's name (the engine knows no path): two nodes of one name with rules in a target are refused. |

The Log marks the line of a fired event and of a rule run by hand ` · by hand` (only the first line of that name – not
what it set off; `parseDetail` skips it, so Trace lights it as any line). Only the running stage changes, never the draft;
**Restart** on the stage resets it. Read-only levels allow it (a test, not an edit). Disabled with the reason while the
stage does not run (`status` ≠ `running`), for a scene's or a node's rule whose scene is not on the stage, and for a node's
`tap` there. An event box at another scene's level still fires – the bus is the stage's, so the open scene's rules, the
experience's and the plugins listen to it, and the item's detail says that scene's own rules are not on the stage.

**Scene and experience rules, goto** (content schema 5.0, #334 L-T5b): a scene's own rules (`scene.logic`) are boxes of
its scene level (*scene rule 1*, a click selects the scene – its rules are in its Inspector), the experience's
(`experience.logic`) boxes of the experience level (*experience rule 1*, a click selects the experience). They listen to the bus
(a scene event or a core event – never a node's own `found` / `tap`), and their node actions reach a node by address
(`target:<id>/<name>`): a scene rule's wire runs to the node box of its own scene; an experience rule's to the box of the
scene that holds the target (the experience level shows no nodes). A **goto** (`scene:<id>`) is a dash-dot wire (signal
*scene*): at the scene and entity levels a stub at the border named by its scene (*→ Epilogue · goto*) – Delete on it
removes the goto; on the group and experience levels a derived edge from scene to scene (*goto*, *goto · 2*), read-only;
an experience rule's goto runs into the scene box. A rule's **when** wires come from its condition's variables
(`expressionVariables`); a set's wire shows its expression (`set = taps + 1`). The **problems** also list the rules' type
problems (B7 – *Door · scene rules, rule 1, when: a condition is true / false – "mood" is a text*), an experience rule's
node that is not there and a goto to a scene the experience does not have.

**Editing** (#334 L-T4, L-T5b, research §5.1, §5.5) – on a **scene's** and a **target's** level of the open scene (its
nodes' rules and its own), and on the **experience** level (the experience's own rules only); the group level stays
read-only (the panel says so under its bar). The documents are the logic: every gesture becomes an op on the node's
`behaviour` component, the scene's `logic` or the experience's (`logic/apply.ts`, `apply(op, docs)` – pure; it returns the
new trees, the changed rule lists and what happened in words, or a refusal with its reason, and runs `problems` after each
op). The rule grammar is the Inspector's (`behaviour-edit.ts`); nothing is written another way, and every expression an op
writes is type-checked first (B8).

- **Connect** – a drag from a port to a port: an event's outlet into a rule's **on** makes the rule listen to that event (the
  name is written into `on` – the bus stays by name, L6; a node's own `found` / `tap` … only for its own node's rules); a
  variable into **when** appends a term to the condition with `&&` – a true / false (or untyped) variable its name, any
  other `name == <its declared default, else a typed placeholder: 0, "">` (the words say so: change the value in the
  Inspector); the rule's **+** outlet into a node adds *show* (a node's rule: a named node under the rule's node; a scene's
  rule: a node of its scene's targets, written as its address – change the verb in the Inspector or add play / hide … from
  the menu), into a variable a *set* of its declared default or a typed placeholder (in the scope it is set in elsewhere –
  none written when it is declared with a scope), into a scene event *emit*, into a **scene box** (the experience level) a
  *goto* to that scene; an action's own outlet re-aims that action. Only the inlets that would take the wire light up while
  it is dragged; a core event is never emitted.
- **Delete** on a selected wire removes what it stands for: a **when** wire takes the variable's terms out of a top-level
  `&&` / `||` chain (`hasKey && tries > 2` → `hasKey`; the variable alone → *always*) – a variable deeper in the
  expression is refused with *edit the condition in the Inspector*; an action's wire (a goto's stub too) the action; on a
  selected rule the rule. Cutting a
  rule's **on** leaves it empty: the rule listens to nothing, and the panel lists it as a problem (*Door · rule 3 listens to nothing –
  wire an event to its on*) until an event is wired to it again (3.21.1). A wire that only **joins by name** (`home: null`:
  a stub *hasKey ← set in Cover*, *keyRattled ← emitted in Cover*) removes the name from the listening side here – the rules
  of this level no longer read or listen to it – and the words say that it is still set or emitted there; one whose listening
  side is another scene or a plugin's code, and a derived goto between scenes, are refused with the reason. Delete and
  Backspace in the panel never reach the workspace.
- **The menu** – a right click on the empty canvas, the panel's **+**, or a node type dragged from the Library's **Nodes**:
  **every type** (`logic/palette.ts`, the one list the menu and the Library read; #334), grouped by family under a
  header – *Events*, *Conditions*, *Actions*, then *Not added here*. Its head is just *Add* (*Add event* for a type dropped
  from the Library) – where it goes is the breadcrumb's. Each row is one line: the thing chosen on the left (`keyRattled`,
  `when hasKey`, `goto 3–4`, `set hasKey = true`), its type on the right as the legend draws it (the signal's pin and
  colour – `SignalPin.svelte`, the legend's own – and a word: event, condition, action, node rule …); the detail is the
  row's tooltip. An **event** makes a new rule listening to it on the selected node (picked on the canvas or in the tree; on a
  target's level its own; on the scene level with no node selected the scene's own, on the experience level the
  experience's – they offer bus events only). An **action** (play / pause / stop / show / hide a named node of the rule's
  subtree or, for a scene rule, an address of its scene's targets; set a variable to a typed value; emit an event; **goto**
  a scene) or a **condition** term goes to the rule selected on the canvas – and with **no rule selected** to a **new
  rule** on the same place that listens to its first event (`firstEvent`: a node's rule `found` – the target is seen –, a
  scene's or the experience's `sceneChanged` – the scene opens; the header says which, e.g. *Actions – a new rule on
  found*); wire another event to its on to change it. Only what cannot be made on the canvas stays a grey line: a node
  (the tree), a plugin (Code), a scene or a group (Scenes); on the experience level the node verbs (pick the node in the
  Inspector). A filter field on top narrows it by any word of the row and the words people type for it (`rule`, `on`);
  typing `emit name`, `set name`, `when name` or `rule on name` offers a new name. A new box made from a right click on
  the canvas is **pinned where the menu was opened**. A right click on a box offers *Open its level*, *Select*, *Add …*
  and *Delete the rule*; on a wire *Disconnect*.
- **A wire let go on the empty canvas** (over no pin, #334) opens the same menu at the drop point, listing what can be
  made **and wired to that port** – by the rules of the strict connect (`wireChoices`): from a rule's **+** an action
  (to that rule), back from its **on** an event to listen to (`setEvent`), from its **when** a condition; from an event's outlet
  a new rule listening to it (on the selected node and on the scene); back from an event's inlet a new rule emitting it (not a
  core event); from a variable a new rule reading it, back from its *set* one setting it; from a node's verb inlet a new
  rule acting on it (its own rule, or the scene's by address); at the experience level from a scene's *arrives* a goto.
  A value inlet no rule action writes yet (a parameter, a file) is a grey line with the reason. The new box – the rule,
  else the variable or event it names – is **pinned where the wire was let go** (`op.pin`, saved with the rules: one
  step in History).
- **Selecting** (the deck's way, #334): a drag on the empty canvas draws a **selection box** – every box and wire it
  touches is selected (xyflow's partial mode), Shift adds to the selection – so **Group** / **Ctrl+G** and **Delete** act
  on them; Delete removes the selected wires, then the selected rules from the last one up, in one go (a node, an event
  or a variable stays). Panning moves to the **middle button**, **Space + drag** and the wheel or the trackpad. Copy and
  paste are graph fragments (L-T16), not here yet.
- **A plugin's pins and rows** (#334, 2026-11-21: everything else is display only): only a port whose other end is an
  editable document stays a pin. **emits** (outlet) into a rule's **on**: the rule listens to one of the plugin's events;
  a rule's **do** into **listens** (inlet): the rule emits one of the events the plugin listens to (no core event). With several
  events a small menu picks one (the op's `event`); a wire let go on the empty canvas offers a new rule per event. What
  the code **reads**, **sets** and **drives** (a component, node type or material it registered) are **display rows** –
  plain text under a thin divider (*reads hasKey, scene*, *sets doorOpen*, *drives spin*), no pins – each name joined to
  its box by a fine dotted **reference line** (`View.refs`, muted, 1px, dash `2 4`): not a wire – not selectable, not
  deletable, not counted when hovering lights a box's wires, and no op names it. The layout places along the references
  as along wires, and the card's height counts the rows. A click on a row (the box) opens the plugin in the Code tab. A
  plugin component on a node shows no bus ports (its ports are its spec's: file, parameters, verbs, events), so nothing
  changes there.
- **After each op** its trees go to the stage as the Inspector's edits do (`stage.override`): live at once, saved by the
  autosave (`tree-autosave.ts`, held while a rule is incomplete), a step in History that undo reverts. A scene's or the
  experience's rules go to `logic-edit.svelte.ts`, which saves them by themselves (`PUT …/scenes/{sid}` `{ logic }`,
  `PUT …/logic`) and has the stage build the open scene again from the new draft. The words – or the refusal – show for a
  moment under the bar.

**Ports from the specs** (content schema 5.1, #334 L-T6, research §5.9 – as Unreal, Houdini, Blender and ComfyUI do it): a
node's box shows what its specs say, nothing drawn by hand per component (`logic/spec-ports.ts`). Its node type's spec (the
built-in ones' `BUILT_IN_NODE_SPECS` – a video's and an image's file, a text's line and colour, a light's parameters, a
model's `play` / `pause` / `stop`, `show` / `hide` on every node – or a plugin's), its components' (`animation`, a plugin's)
and its material's give:

- the node's **file** → a **media** inlet (a hollow square; its wires are thick) – the new signal beside event, value, node
  and scene, for a picture, a sound, a video, a model;
- every **parameter** → a **value** inlet (a diamond), typed by its kind – *a number 0–1*, *a whole number 1–8*, *one of
  loop, once*, *a colour* (a texture or model parameter is a media inlet);
- every verb in the spec's **actions** → an **action** inlet (a triangle pointing in: a rule's verb);
- every name in its **events** → an **event** outlet.

The ports are rows under the box's head, each with its name (its tooltip says whose it is and what it takes). The entity
level draws every node of its subtree that has something of its own (any type but a bare group, or a component or a
material), wired or not; the scene level the nodes its rules and plugins touch. An image node's box shows its picture (the
choice of what a box previews is L-T15).

- **Blender's way**: unused ports are **hidden**. A box shows its wired ports – a rule's *show* lands on the node's *show*
  inlet, a *play* on its *play* (else on the node's own inlet), a component's declared event on the event's box when the
  level has one – plus a **+** that lists the hidden ones: *Show volume*, *Show every port*, *Hide unused ports* (this box)
  and *Hide unused ports on every box*. **Ctrl+H** in the panel hides every box's unused ports again; the box's right-click
  menu has *Show a port…* and *Hide unused ports*. Which ports an author exposed is canvas data – `exposed` of the scene's
  `logic.canvas` (the scene and entity levels) or the experience's – saved like a rule (`logicEdit.setCanvas`) and never
  in a reader's build.
- **Connecting is strictly typed** (B8): while a wire is dragged, the handles that take it are drawn heavy and the rest
  fade; one let go where it does not fit says why under the bar – *volume takes a number 0–1, not a text (mood)*. No
  conversion but whole number → number. **A wire still needs a field to land in** (L1): a rule's do (its **+** or an
  action's outlet) into an **action inlet** writes that verb on the node (re-aimed into another verb's inlet, the action
  takes that verb); a node's **event outlet** into a rule's **on** makes the rule listen to that event by name; a **parameter
  inlet** is drawn and typed, but no rule action sets a component's parameter yet – the wire is refused with that reason
  (*set it in the Inspector*); a **file inlet** waits for file nodes on the canvas (L-T12).
- **A plugin's bus use** is what its specs declare (`uses`, `events` – recorded in `registered`, schema 5.1); a plugin box
  says *plugin · declared*. Only for a plugin that declares nothing is its source read (`plugin-code.ts`, the regex reading
  of `api.events.on("x")` and the like).
- **A wire's word** (2026-11-21: outlined, so it stands out): in its signal's
  colour, weight 500, on a chip of the canvas's background with a ring of it round the letters – it reads where wires
  cross, day and night.

**The deck's canvas** (content schema 5.2, #334 L-T7 / L-T8 – free placement on the canvas and
grouping as in the SCUTOONS deck, with the deck's node styles and colouring):

- **Cards** (`LogicBox.svelte`, the deck's `node_card.rs`): 14rem wide, radius 0.54rem, the control fill, one 1px border
  in the kind's colour (55 %, far 35 %), no shadow; a 2rem head tinted with the kind's colour (9 %) over a 1px line (22 %),
  with the kind's icon in its colour, the name, the kind's word (muted, right) and a **fold** chevron – folded, the card is
  its head alone (`canvas.folds`). The kind's colour is the signal of what the box gives (its first outlet; a scene or a
  group a scene, a stub far), else muted. Every named port is a 1.5rem **row** on the card's edge – inlets left, outlets
  right, row by row; heights snap to the 1rem grid.
- **Pins and wires** (`logic/signals.ts` – one table, L-T8; the colours are the theme tokens `--signal-*` in `app.css`, day
  and night): a pin is 0.32rem in radius, shaped by its signal – an event a triangle along the flow, control / clock / vote a
  dot, audio / picture / scene a square, address a diamond, far a ring; its label small at 80 %, hidden below zoom 0.55. A
  wire hangs as the deck's (`Wire::hang`: a cubic that sags 0.35rem plus a tenth of its length under its ends), in its
  source pin's colour at 85 %, 1.4 × its signal's weight wide (an event's 1.4); hovered a halo five times as wide at 18 %.
  A selected box has the deck's accent outline (2px, #00728d / #00d1ff). OSCT's signals map to the deck's as
  agents/DESIGN.md "Logic canvas: signals" lists; the legend under the bar shows them.
- **Free placement**: a box dragged **by its head** stays where it is let go, on the 1rem grid (`canvas.positions` – box id
  → `{ x, y }`, over the automatic layout); a drag from a pin still connects. Dragging a box that is not selected moves it
  alone, a selected one moves the selection. **Tidy** in the bar drops the level's pins: the layout places every box again.
- **Groups** (the deck's): **Group** in the bar or **Ctrl+G** puts the selected boxes (Shift adds) into a new group
  `group-N`, *group N*, in the first of the deck's six colours no group has (#5fb3ff, #7fd68a, #f2b84b, #e07ad6, #ff7a6b,
  #9a8cff); a box leaves its old group (no nesting), a group left empty goes. Its **frame** (`LogicFrame.svelte`) is its
  boxes' bounds padded 1rem at the sides and below and 2rem on top – a dotted ground in its colour (32 %) inside an outline
  (45 %, radius 0.72rem), under the boxes and wires, following its boxes while one is dragged. Its head: the fold chevron,
  the colour's swatch (a click takes the next colour) and its name – a click renames it in place, an empty name removes the
  group. Dragging the head moves (and pins) every box of the group. **Folded**, the group is one pill in its colour where its
  boxes were; their wires to the rest end on the pill, the ones between them are hidden; its chevron (or a double-click)
  opens it again. Groups are kept per canvas: the scene's (its scene and entity levels) or the experience's; the group level
  has none.
- **Selecting and ungrouping a group** (#334, 2026-11-21): a **click on the
  frame's head** – its free area, not the chevron, the swatch or the name, and not the end of a drag – selects the group's
  boxes, **Shift** adds them to the selection; then Delete, Ctrl+G and a drag act on them as on any selection. A **right
  click on the head** (or on a folded group's pill) opens the group's menu: *Select its boxes*, *Rename…*, *Next colour*,
  *Fold to one pill* / *Open the group* and **Ungroup** (the `ungroup` edit – its boxes stay where they are; an empty name
  still removes the group too). **Ctrl+Shift+G** ungroups the groups of the selected boxes, as in the Scenes strip. Where
  the level is not editable, the menu's items are greyed with the reason.
- **Notes** (#334, schema 5.3 – the SCUTOONS deck's notes; 2026-11-21): a note is an annotation on the canvas, **no logic** – no ports, no wires; the issues, the layout and Tidy
  never see it. *Add note* on the empty canvas's right-click menu puts one there; on a box's right-click menu **beside the
  box** (it moves with it, joined by a fine dotted line, and a second note on the same box stands below the first); **N**
  with the pointer over the canvas puts one at the pointer. A new note opens for typing: **Ctrl+Enter** or leaving the field
  keeps the text, **Esc** goes back, an empty text removes the note; a double-click edits it again. Its **author** is the
  signed-in person (their address's name – the content keeps no address), small and muted under the text. Notes are
  monochrome cards (RULES #38 – editor chrome, not a signal), selected (a click, the selection box) and dragged like boxes;
  **Delete** removes the selected notes with the rest of the selection. A note's right-click menu: *Edit the note*,
  *Delete the note*. When a rule (or a variable nothing names any more) goes, the note beside it **stays as a free note**
  where it last stood; the notes beside a removed rule's later siblings follow their rules. A note belongs to the level it
  was made at: a scene's canvas keeps its target levels' notes with their `view` (`door`, `door/0.1`).
- Each of these is a canvas op (`place` – a note's key `note:<id>` –, `tidy`, `fold`, `group`, `renameGroup`, `groupColour`,
  `foldGroup`, `ungroup`, `note`, `noteText` – `apply.ts`), saved with the level's rules like the exposed ports
  (`logicEdit.setCanvas`), so History lists it and Undo takes it back. A box's right-click menu has *Fold to its head*,
  *Group this box* (or the selection), *Add note* and, while it is pinned, *Tidy the level*.

### The Mix panel (#435)

The **Mix** is a panel of its own (slice 4; Tilman, 2026-11-29: *"i always considered the mixer its own panel."* /
*"not a part of logic panel"*): the *Mix* tab with its faders icon, opened from the top bar's Panels menu like Logic,
History or Library, with its own title, close button, fold and resize, its place and size kept per person with the other
panels (`panels/mix/MixPanel.svelte`). It starts closed, at the top right beside the Inspector. Logic's canvas is never
hidden or shrunk by it. It is a view of the `bus` modules of its open level and keeps nothing of its own (`logic/mix.ts`,
`panels/mix/`):

- **One strip per bus** in the canvas's order, left to right; a group with a bus of its own is one strip (its name opens
  the group, › on its head); the level's own bus comes last – the scene's bus as *Scene*, inside a group the group's
  own bus (the head's title says which; the heads carry no *group* / *bus* word since slice 3). **Master** stays pinned at the right for any number of buses; the strips scroll sideways. A level
  without buses of its own shows *No buses. All sound goes direct to Master.* and *+ Bus* (a scene keeps its *Scene*
  strip beside the line).
- **Its own level** (`logic/mix-level.svelte.ts`): the tabs under the panel's head are the levels above the open one
  (Experience, a group of scenes, the scene) and the sound groups entered; a tab opens its level, a group strip's ›
  enters the group – with the Logic panel closed too. While Logic is open the two follow each other: a level opened in
  one opens in the other, and Logic opened later starts where the Mix is. Another scene opened moves a scene's level to
  the new scene.
- **The meter** is the SCUTOONS deck's (`engine/src/audio/meters.ts`, the constants of `deck/core/src/meters.rs`): −48 to
  +3 dB, linear in dB, measured after the bus's fader (on Master: L and R after the limiter, the ceiling as a dashed line),
  green below −12, amber to −3, red above, silence at the floor. A peak line falls back by 63 % in 0.25 s. **max** is the
  highest level since it was cleared; it turns red once above 0 dBFS and the lamp above the meter lights; a click clears
  it and nothing else.
- **3D**: a bus that a placed source with a spatial route runs into first (directly, through effects or a group) shows *3D*
  on its head, and the source's card shows it too, with the hint *Spatial sources are placed by the scene*; its balance is
  locked (below). Master shows the preview's output setting, *Headphones* or *Speaker*, read-only.
- **Selection** is shared: a click on a strip selects its card (`selection.selectSound`) and the Inspector shows that
  module – with Logic closed too; a card selected on the canvas or elsewhere marks its strip.
- **One meter reader**, owned by the Mix while its panel is visible (`logic/mix-meters.svelte.ts`): a peak meter per strip
  through the stage (`observeBusPeaks`, `observeOutputPeaks`), read once per frame. The meters tap the buses without a
  destination, so the sound is the same with the panel open or closed. Closing the panel, folding it, another tab in
  front of it or a hidden page closes them all and nothing polls afterwards; another scene closes every meter (Master's
  too) and opens the new scene's; opening or closing Logic changes nothing. A graph rebuilt by an edit closes its own,
  and the Mix opens them again.
- A new bus gets a stable `id` when it is made (schema 6.18); renaming it keeps the id, and the preview and the reader
  address the bus by it.

**The Map** (#474, design M15 – `agents/design/mix-face.html#map`): the *Map* switch in the Mix head (kept per person)
shows a read-only pane between the strips and Master – the open scene's spatial mix seen from above
(`panels/mix/MixMap.svelte`, geometry in `logic/mix-map.ts`). In a panel of 32rem or less it is the second tab beside
*Strips*; the strips and their meters stop while the Map tab is in front.

- **The listener** sits in the middle facing up, with its view wedge – in the editor it is the stage's orbit camera, so
  turning or moving the camera moves every dot. The rings are 0.25, 0.5 and 1 m (doubled outwards while a source lies
  further), each labelled with the level the renderer's distance law leaves there (`soundSpatialDistanceModel()`:
  inverse, 0 dB inside 0.25 m, −6 dB per doubling).
- **Each spatial source** is a numbered dot at its bearing and ground distance (`soundSpatialPoses()`), its distance and
  loss and the bus it reaches first beside it. Its Width is the line between its L and R emitters (along the source's
  own X axis) and the arc that width takes up for the listener. The number is the identity (it also numbers the rows
  below); the dot's ring takes its card's colour (`stripColour` → `boxColour`, the node type's), never a bus colour. A
  dashed bearing line (the reference-line style) joins it to the listener.
- **Lists**: *direct – not placed in the room* (every source the scene does not render spatially, with the bus it feeds)
  and *spatial – no place right now* (a spatial source whose target is not found). With no live pose at all (every
  target lost) the map draws the draft's places around the target instead, marked as authored.
- **Speakers** (the preview's output setting) greys the back half: the renderer pans left–right only, behind sounds as in
  front. Headphones draws it plain.
- **Selection both ways**: a click on a dot (or Enter on a focused one – the dots are in tab order, each named with its
  distance) selects that Spatial Source; the Inspector shows its Width, the stage and the Tree select it, and Logic marks
  the sampler's card. Selecting the source, its sampler or its card elsewhere rings the dot.
- **Reading**: the map's own pose reader (`logic/mix-map-reader.svelte.ts`) reads the poses once per animation frame
  while the map is on screen, and redraws only when something moved (1 mm, 0.1°). The Map switched off, the Strips tab,
  the panel closed or folded, a hidden page or another scene stop it; nothing polls afterwards. The poses are pure reads
  of the stage's objects, so drawing has no effect on the sound.

The strips edit the graph (slice 2). Every control writes the bus module through Logic's own path (`logicEdit.setSound`,
the same as a knob on the card): the preview tunes the bus at once, the draft saves a moment after the last change (one
save for a whole drag), and Undo, the History and the reader see an ordinary graph edit. The Mix keeps no second state.

- **The fader** (slice 3, M13 b – Ableton's form) is a triangle on the meter itself, no track: the bars and a gutter right
  of them are the handle, the triangle in the gutter points at the bus's `gain` on the meter's scale. It stops at the
  0 dB mark (a 2px line across the bars; the hatch above it is where the meter runs on to +3 and the fader does not – a
  bus's gain ends at 1, M5). Drag the triangle or the meter (Shift: fine), the arrow keys step 0.5 dB (Page 6 dB), Home is
  0 dB, End silence, a double click 0 dB. Hover lights the gutter, a drag turns the triangle the accent colour and draws a
  hairline across the meter, focus rings the triangle, a strip that is not heard greys it. On touch the gutter is 44px
  and the triangle 16 × 18px.
- **gain** is a `ScrubNumber` in dB, apart from *max*: type a value (0 dB is the top, `-inf` is silence) or slide on it.
  The card's and the Inspector's gain knob of a bus read in dB too, so gain 0.5 reads −6.0 dB in all three.
- **A driven gain** (M12): when a control wire runs into the bus's gain, the fader stays; its triangle is the authored
  value. The gutter carries the gain knob's identity: a 2px control-green line over the range the wires can reach
  (`soundRanges`, as the knob's outer rail) and a filled green marker where the wire has it now (the engine's live
  value, `stage.soundValue`); nothing driven is drawn over the bars. *now* reads it. A scene held in the preview (its page not found) does not move its wires, so *now* reads the authored
  value there.
- **balance** (slice 3, M14 a – RME TotalMix's bar, M10's word) sits above the meter: a thin bar with a centre notch,
  filled from the centre to the handle, and its readout `L20` / `<C>` / `R35`. It writes the bus's `pan` (−1 … 1, schema
  7.0) in whole steps: drag sideways – one step per pixel whatever the strip's width, C to L100 in 100 px (Shift: a tenth,
  from where it is when Shift changes; slice 3's 2.5 steps per pixel were too twitchy) – Left / Right step 1, Page 10, Home or a double click centres it (the
  value removed), and the readout can be typed (`L20`, `R35`, `C`, −20). It turns one side of the bus's stereo image
  down; it does not move a sound. On a bus that carries spatial sources it is dashed at centre with *3D* at the bar's end
  (the readout keeps its room for *balance* and *<C>*) and the hint
  *Spatial sources are placed by the scene*, and takes no input – a stored `pan` is kept. The Inspector shows `pan` as a
  knob, the card as an inlet that can be wired.
- **M** and **S** (slice 3, M4; Tilman 2026-11-29) are small lettered buttons side by side, as in other audio software
  (DESIGN §9's exception for the mixer): `aria-pressed`, *Mute* / *Solo* in the Info view; pressed fills with the text
  colour. They write the bus's `mute` and `solo` values (schema 7.0; the Inspector shows them as switches). Solo follows Reaper's rule (M11, `engine/src/audio/bus-routing.ts`): a bus is
  heard if it is soloed, feeds a soloed bus or is fed by one – so soloing a bus keeps its send targets, the scene's bus and
  Master. A strip the engine does not hear (`busEligible`, read ten times a second while the tray is shown) dims; its
  fader and Mute keep their values. Mute dims its strip the same way.
- **The rows line up** across strips (slice 4): *now* keeps its line on every strip with controls (empty while no wire
  drives the gain), and the scene's bus and Master keep the room of gain, *now* and M/S – so M/S, *out* and Master's
  output row sit in one row whatever is driven.
- **out** lists Master, the scene's bus (in a scene) and every other bus of the level that would not close a loop (a
  group by its `in`). Choosing one replaces the bus's route – its first plain audio link out of `out`; further audio links
  from it are sends and stay. The level's own bus shows where it goes, fixed (*Scene* → Master, a group's bus → one level
  up).
- **+ Bus** (the Mix's head, or the empty line) adds a `bus` with a fresh `id` to the open level, wired to the level's end
  (the group's own bus, the scene's bus, Master on the experience), and selects it on the canvas and in the Mix.
- Adding, rewiring or removing a bus on the canvas shows in the Mix at once, and the reverse: both are views of one graph.
- **Narrow** (a panel of about 32rem or less, or a finger): simply the panel being narrow – the strips scroll sideways
  with Master pinned and the edges fade; a short panel scrolls them up and down. On a touch screen M, S, *out*, the
  balance bar and the gain field have the touch height (2.75rem).
- **A strip has its card's colour** (slice 4; Tilman, 2026-11-29: *"the bus tracks should be the color of their
  instrument"*, *"no specific bus colors unless they are different types of nodes. I want that to be in sync."*): its head
  is tinted exactly as its card's head on the Logic canvas and its body carries the same hue faintly, so the strip reads
  as one column (*"the entire strip should have the color with the header bar"*); the scene's bus and Master take their
  cards' colours, neutral where the level shows no card. Card and strip are kept in sync by one function (`boxColour` in
  `logic/flow.ts`, used by the card and, through `stripColour` in `logic/mix.ts`, by the strip), and a unit test keeps
  every strip – a bus, a group, the scene's bus, Master – equal to its card, so a node type's colour moves both. The
  meter's track stays the surface, so its zones read on any tint; a selected strip is outlined on top of it; a strip not
  heard still dims. Slice 3's six strip colours (a bus's `strip`, a stripe at the foot) were dropped.
- *max* is a button (*Clear max*); a bus that never had signal reads `-inf` and draws no peak line. Strips scrolled out of
  view fade at the panel's edges.

### The Output (#446)

The experience's top Logic level has **one Output** at its right edge – the graph's Master drawn as the experience's
output (`logic/output.ts`; it stays right of every other box wherever it is dragged). Its inlets: **direct** (what runs
straight into Master – the legacy `master.in`), then **one named inlet per bus** of the experience, its *gain* (the
master gain) and its *ceiling* (the shared output limiter's ceiling, −24 … 0 dB, default −1 – #442), under them an
**L/R meter** after the limiter and the **Headphones / Speakers** state.

- **Named inlets keyed by the bus's `id`** (#435): the port is `output:<id>`, so renaming a bus keeps its inlet and its
  wires, adding a bus adds one, removing one takes only its own; a bus without an `id` (older content) is keyed by its
  module key. Nothing about them is stored: a bus still routes to `master.in` – the card draws that route at the bus's
  own inlet. Dragging a bus's own *out* onto its inlet makes that its route to Master (as the Mix's *out*; sends stay);
  any other audio outlet dragged onto a bus's inlet enters that bus (`<bus>.in`, looked up by the id when written); a
  wire that would close a loop is refused. Into *direct* it runs straight into Master.
- **Master's values** – gain and ceiling – are the graph's own `master` module (`modules.master`, content schema 7.0),
  made when one is first set; a graph without one plays with the defaults.
- **Enter the Output** (its ›, a double-click, or the Mix's Master *Output ›*): the level `?logic=experience/module/master`
  shows the real bus graph – every bus of the experience, the followers a bus feeds and the VCAs they drive (follower → VCA,
  where authored), the sources wired straight into Master – then **Master → Limiter → Device out**. The limiter's row
  shows its ceiling, the device out carries the **Headphones** switch. The Mix panel follows to the *Output* tab and shows
  the experience's buses: it is the face's strip view. Bus gain (a card's knob or a strip's fader), master gain and the
  ceiling are edited from there and write the experience's graph; reopening, leaving and scene switches keep the one
  shared Master and limiter – the face draws the chain and builds no audio of its own (no second destination, one meter
  tap after the limiter while the card or face is drawn).
- **Headphones** is the listener's, not the experience's: in the editor it is your own preview setting (kept with the
  other preview settings in this browser, `PreviewSettings.headphones`), in the reader its own setting (Info → Settings →
  Graphics, *Headphones*). Switching it crossfades every spatial renderer (50 ms) and writes nothing into the experience.
  The Mix's Master and the Spatial Source's Inspector show it read-only.


### The experience search

The top bar's search (#237, `ExperienceSearch.svelte`, the logic in `experience-search.ts`) finds in the whole experience while an experience is
open – on the experience page too, where it reads the draft on the first focus: **entries** (title and text), **scenes**
(title, format, or a page number – its scene), **targets** (id, or the entry's title) and **named nodes** (a node's
`name`). Accents and case do not matter, every word must be found. The hits drop down grouped by kind (at most six each,
*· n more*), each with its scene and page (an entry's text hit with the words around it), ranked: a label that starts
with the query, then one with a word that does, then one that holds it, then a hit only in the text; equal ranks keep
the experience's order.

A pick goes to that scene and selects the item there – an entry (its form in the Inspector; with a printed target the
stage outlines it, without one the form opens all the same), a scene, a target or a node – and opens the Inspector
(`selection.show`; on another scene `selection.requestOn`, taken by the workspace's `enter` when that scene opens).
Keys: **/** (outside a field) or **Ctrl+K** focuses it, ↑ ↓ walk the hits (they wrap), Enter picks (the first hit when
none is chosen), Esc empties the field, then closes it. On a phone the bar shows a search icon; a tap lays the field
over the whole top bar with a × to close it, the hits below at the screen's width.

### Panel sizes

- The columns and their dragged edges (#144) became the [floating panels](#floating-panels) (#308): the Tree and the
  Inspector are resized by their own edges; the Inspector's rows of position, rotation and scale still put their label
  above the X / Y / Z fields in a narrow panel (`@container panel`, #172). The phone's sheet (#155) is gone (#317).

### The tree

The scene in the style of Blender's outliner: a chevron column, a type icon before every name (experience, entry, target,
group / model / video / image / text / light), guide lines per depth, zebra rows, and the **eye** in a column at the
right (shown = found; off = reported lost → outro, on found again → reveal). Rows: the scene, its entries in page order,
each entry's target ("in view" while the camera sees it) and the target's entity as its **node tree** – the root node (●
while the stage shows it with other values than the draft's; the shared ref) and its children, as deep as the content
nests them. Every node row shows the node's **name** (content schema 2.12, the Inspector's *name* row) and its type as
the icon; without a name the type. **Every row selects** (#227 – [Selection](#selection)); a tap anywhere on the row
counts, its icon and its empty cells too (the chevron and the eye keep their own); every row's help in the Info view
says what its tap does. Entries and nodes fold; the column collapses to its bar (‹ ›, kept on the device; until it is
toggled there, it starts collapsed in a window under 64rem – a tablet in portrait gives the panel its 25rem and the
stage the rest, #172). With a finger the rows are the touch control height, the chevrons and the eye as tall as the row
(#171). Under the scene row the **Surfaces** level (#314): the scene's surfaces (label · side), a tap selects one
(the Inspector shows it, the stage highlights it), its **+** adds a page, a wall or a custom one and selects it (the surface
Inspector opens at once), Alt ↑ ↓ and a row's menu reorder, the menu's *Remove surface…* and Delete ask in the surface's
Inspector (#337). A surface row with targets placed on it shows their count and unfolds (folded at first) to **its targets** (by
their entry's title; a tap selects the target). **Moving a target to another surface**: drag its row onto another
surface's row (the row under the pointer is framed; with a finger, drag its icon) or its menu's *Move to …*
(`moveTargetToSurface` in `surface-actions.ts`, written at once with `PUT …/targets/{id}`, the stage built again). The
rule (`moveToSurface` in `surface-edit.ts`, the same for the target Inspector's *surface* choice): the print **keeps its
place in mm** (from the new surface's top left corner) where it fits there wholly; else it is **centred** on the
surface – made smaller first, its aspect kept, when it is wider or taller than the surface. A place without a height
counts with the stage's height from the image.

- **The Tree's footer** (#339, as in Photoshop's layers panel) stays at the panel's foot while the tree scrolls: **+ add**
  (below), and for the selected row **duplicate** (`duplicateNode` in `tree.ts`: the node with its children right after it,
  the copy's names numbered free – door → door 2 –, its ids dropped), **group** (`groupNode`: into a new group in its place;
  the root grouped becomes the group's child) and **remove** (as Delete).
- **+ add** in the Tree's footer (#337, `tree-add.ts`, the Logic panel's typeahead menu `LogicMenu.svelte`): one menu
  of everything the scene can get – a **surface** (double page, single page, wall, custom: added and selected), **target…**
  and **entry…** (their forms, below), and a **node** of every type (the built-in group, model, video, image, text,
  light, then the experience's plugins' types). A node goes onto the selected target, the selected entry's target or the
  selected node's – the target's root without AR content, else where the Inspector's *+ node* puts it (`node-add.svelte.ts`
  hands the type to `EntityPanel`); a type that takes a file asks for it in the Library first; without a target the nodes
  are greyed out with the reason. Typing filters, ↑ ↓ and Enter choose; what was added is selected.
- **target…** in the **+ add** menu in the Tree's footer opens the form for a new target on the scene: title, page, the printed image
  (*Library…* or *Upload…*), **what appears on the page** (none, model, video, image, text, group or light, with its file
  or line), the **entry category** (where the reader's consultation menu lists it – it follows what appears, a video
  makes a Videos entry, until set by hand; #165), and where it is printed (surface, x / y, width in mm) – the API makes
  entry and target, the stage shows it at once (and the reader tracks it after a publish: the engine makes the
  image-target data from the image at runtime). The stage shows a translucent ghost of its image ([Picking](#picking-hover-and-the-stages-menu)).
- **A row's menu** (#212) – a **right click**, a **long press** (the row lightens while the finger is held), or the
  **menu key / Shift+F10** on the tree for its selected row, each item with its icon: on a target row **Remove target** –
  the entry with its target, its entity and (only with the option) the Library files used only there go, after the same
  confirmation as a scene's, shown in the panel; on an entry row *Select the target* (with a printed target) and
  **Remove entry**, the same removal and confirmation – an entry without a target too; on the scene row *Add a scene
  after* (the creation step in the panel, #238 – every experience adds scenes since #320); on a
  node row *Move up / down*, *Into the node above*, *Out of its parent* and *Remove node* / *Remove entity*, each with
  its key at the right (not with a finger; a move that cannot be made is disabled with its reason).
- **Delete** (or Backspace) removes the selected node – its children with it, the root leaves the target without AR
  content; on an entry row it removes nothing silently but opens the entry's removal confirmation (#198); on the scene
  or a target row it does nothing. Removing is live on the stage and [saved by itself](#autosave); the Inspector's
  *Undo edits* brings the node back.
- **Hierarchy** (#163, `editor/src/lib/tree.ts`) – a node row is **dragged** onto another row of the same entity (it
  becomes that node's last child; the row shows a frame) or between two rows (a sibling there, the order set; a line
  shows where) – a mouse drags the whole row, a finger the row's type icon. **Alt + ↑ ↓** move the selected node among
  its siblings, **Tab / Shift + Tab** indent it (into the node above) and outdent it (right after its parent). A node
  placed next to the root wraps the root in a new group, so both are siblings under the target. Only parent and order
  change: a moved node keeps its placement values, now relative to its new parent. Live on the stage, saved by itself.

### Selection

One selection for the tree, the stage and the Inspector (#162, `editor/src/lib/selection.svelte.ts`, the rules in
`selection.ts`, the tree's rows in `tree-rows.ts`): the **experience** (the top bar's experience crumb, #237 – nothing on the stage,
no row in the tree), the **scene** (no target, no node), an **entry** (its own
selection, with or without a target), a **target** (a tap on its row, a pick of its printed image), its **entity** (the
root node) or a **node**; selecting in one selects in the others (#227). **Nothing else selected is the scene** (#229,
`settledSelection`): a workspace opens with it, another scene (‹ ›) starts with itself, and a click on the stage that
picks nothing selects it.

What each shows: the tree highlights the selected row over its whole width (its own grey and a bar at its start), the
rows above a selected node lighter, the hovered row lighter still. The scene drops the target's outline and the node's
gizmo from the stage and the Inspector shows its sections; an entry shows its form in the Inspector's place and, with a
printed target, outlines that target's print on the stage; a target is outlined on the stage; an entity or node gets the
gizmo; the Inspector opens at that level ([The panels](#the-panels)). A tap on the stage selects the root.

Keys in the tree: ↑ ↓ walk every row – the scene, the entries, the targets and the nodes –, ← → fold and unfold (← on a
folded or childless row steps up a level: node → parent → entity → target → entry → scene), Enter opens the Inspector.

### The Info view

A floating panel of the workspace, folded at the bottom left to start with,
after Ableton's Info View: the name and
description of the control under the pointer or in focus; collapsible, the state kept on the device. The panels carry
no explanatory text of their own – it is the controls' help (`editor/src/lib/help.svelte.ts`): an element with
`data-help="…"` (named by `data-help-name`, else its `aria-label` or its row's label), or its `title`; the innermost one
wins. New explanations go there, never as a hint line in a panel. On a phone (no tree column, no pointer) there is no
Info view.

## The stage

The **mock stage** (`editor/src/lib/stage/mock-stage.ts`) draws the scene at the desk in the same three.js scene as the
entities; the **mock tracker** reports its targets as found, and the editor simulates the game around the scene. It runs
in the editor's own page with the experience's plugins – after a prompt for code someone else saved ([The stage in the
page and the plugin guard](#the-stage-in-the-page-and-the-plugin-guard-340)).

### The desk, the scene and the printed images

- **The sky and light** – one of six studio HDRIs from Poly Haven (`editor/static/hdri/`, CC0; Wooden Studio 17 by
  default, the [view settings](#camera-and-view-settings)' *sky*), shown while the shading is rendered: the
  equirectangular image on a sphere around the stage and as `scene.environment`, turned with the stage every frame so
  the room stays put while the camera orbits. **An experience with an environment replaces it** ([Environment](#environment), #185).
- **The desk** – the tool is for designers, who should feel at home: a steel tube frame after Egon Eiermann's table
  frame (1953), 72 cm high – switched off in the view settings, no desk at all (#358) –, with one of two tops of the same 1.8 × 0.8 m and the same surface height (the view settings'
  *top*, #226): **plywood**, the default – a screen-printed plywood board (18 mm; Poly Haven's plywood texture tinted to
  the phenolic brown on the faces) whose edges show cut plywood – 13 plies of birch per 18 mm board, as the trade's 18 mm
  birch plywood, alternating long grain and darker cross grain, parted by glue lines, drawn in code once (`plywood.ts`, a
  512 × 128 data texture, no image file) –, or **linoleum** – blue-grey linoleum (2 mm, its edge a thin line of its own)
  on an oak-faced 18 mm plywood board whose edges show the same 13 plies tinted to oak, the oak veneer underneath; the
  linoleum and the oak are drawn in code too (`linoleum.ts`, `oak.ts`). One low-poly model of our own
  (`editor/static/models/desk-eiermann.glb`, 256 triangles, the frame and both tops as meshes of their own, built by
  `editor/tools/desk-eiermann.py` in Blender – `editor/static/models/README.md`), loaded once, the top not chosen hidden,
  with the origin at the tops' surface, so the scene lies on it.
- **The scene's surfaces** (#319): each a plain board (1.5 mm) at its `place` – a double page flat on the table, a wall
  standing – its face paper, with its **reference image** fitted onto it (else paper). No book around them: no fold, no
  cover board, no block of paper, no layout sheet. The desk's top lies under the boards (the scene's y = 0).
- **Layers**: every plane lies a hair (0.5 mm) under the one above it: the entities sit at the target's own plane (z = 0,
  as the tracker reports it), the printed image one layer below, the reference image below that, the board's face below
  that, so nothing flickers.

The printed images: a target with a `place` lies exactly there, in its printed size, on its surface (`place.surface`,
else the scene's first – a scene of one surface names none). Without places: the images in a row across the middle of
the first surface, 60 mm wide (next to placed ones: across its lower half). The trigger protocol file that used to stand
in for missing places went with #32 – the places are in the configuration since #321.

### The mock tracker and the simulated game

Every target lies flat on the page and counts as **found**: the **mock tracker** (`stage/mock-tracker.ts`) implements
the engine's `IImageTracker` and reports each pose every frame exactly as the 8th Wall engine would (1 unit = the
printed width, origin in the image's centre, the image in the x/y plane), so `ArScene`, the entities, the animations
(reveal, unlock, outro), the bloom and the tap on an entity run unchanged. The three.js camera stays at the origin;
moving the view moves the stage and the anchors together, which is why entity and page can never drift apart.

The editor simulates the game around the scene (`stage/stage-core.svelte.ts`): which scene is open, which targets the
"camera" sees (the tree's eyes), which were found for the first time (the unlock animation plays once per target,
*Replay the first find* in the stage's right-click menu plays it again), and the reader's progress for the experience's
plugins (`stage/progress.ts` – the engine's `api.progress` and the `experience` scope of its variables, alive while the
workspace is open). Nothing of the reader's store, progress or routes is involved. The **Variables** and
**Log** tabs drive and show the narrative ([Variables and Log](#variables-and-log)).

### The stage toolbar

The **Tools** panel (#180, #308 – an inline [floating panel](#floating-panels) at the stage's top left: it moves,
resizes like the others, a row or – its button, #315 – a column, and never folds; `components/ToolGroup.svelte`,
`lib/tool-groups.ts`), icons only (its menus add the names), every button's label its tooltip. Since #364
(2026-11-23 – the toolbar had grown too many options) it holds only the stage's own tools –
undo / redo / history went to the top bar, the camera onto the stage:

- **the tool** – **select** (a plain pointer, **Q**: a click picks what the filters allow, the selection is outlined, no
  gizmo; the tool a workspace starts with), the [gizmo](#the-gizmo)'s **move / rotate / scale** (**W / E / R**) or
  **surface** (**S**, #314 – the Surface mode: [Surfaces on the stage](#surfaces-on-the-stage-314)) –,
  the **select filters** – **entities, targets, models, nodes**, in this order, each a toggle saying what a click may
  pick, for every tool; with none on a click picks anything ([Picking](#picking-hover-and-the-stages-menu)); the
  collapsed group's menu has checkbox items and stays open while they are switched – and **render quality** (wire /
  solid / textured / rendered – [Outlines, shading and lights](#outlines-shading-and-lights)), always one button with
  its menu. Each group is one button showing its active option's icon (a small corner mark says it opens more); a tap
  opens its options in a menu attached to it – icon, name and shortcut, each with its name as tooltip and label – and a
  choice closes it. Where the toolbar has room the tool and the filters stay **expanded**, their options side by side:
  decided by the toolbar's own room (on a desktop the room between the Tree and the Inspector, or the width the Tools
  panel was resized to), never by the device – from the first group on, each
  expands while the toolbar still fits one row. The menu is a WAI-ARIA menu: ↑ ↓ (← →), Home / End, Enter or Space choose, Esc closes and returns the focus to
  the button, ↓ on the button opens it; a tap outside closes it and picks nothing on the stage. With a finger its items
  are the touch height (44 px).
- **grid & snap** (#190, `components/GridSnapMenu.svelte`) – always one button, the grid's icon with a dot in its corner
  while snapping is on, opening a small panel attached to it: *grid* (on / off and its step in mm), *vertical axis* (on
  / off), *snap* (on / off), *snap to grid*, *axes*, *objects*, *outlines* (one switch each, any combination) and the
  precision per gizmo mode: *move* (mm, the step while the grid is no snap target), *rotate* (degrees) and *scale*
  ([Grid, origin and snapping](#grid-origin-and-snapping)).
- **view** (#229, `components/ViewMenu.svelte` – the Stage tab's *stage* section until then) – one button the same way,
  the gear: *shake*, *origin*, *top* and *sky* ([Camera and view settings](#camera-and-view-settings)). Its tooltip names
  them all (`viewSummary`: *Eiermann · plywood · origin top left · no shake · sky Wooden Studio 17*); the stage menu's
  *View settings…* opens it.
- **live** and **restart** (#269) – the stage plays the experience live, as a reader sees it, all the time: there is no play
  mode to enter (the SCUTOONS deck editor's way, and Unreal's *Realtime* viewport). **Live** (pause / play icon) holds
  the entities' clock while it is off (`ArScene.holdClock`): components, clips, materials, textures and the experience's code
  get no time, so the scene stands still for placing – what is found still appears (the moments' looks play on), and the
  code loads either way. Videos and sounds stop where they are and a page found meanwhile does not start its video
  (`engine/src/scene/media.ts`, #275); the plugins' GPU feedback buffers (the ink painting) keep their last frame. Live
  again, everything goes on from where it stood. A plugin's own timers, and a video its code plays itself, keep theirs.
  Not stored: every workspace starts live.
  **Restart** is a new game (`resetNarrative`): nothing found, every variable cleared, the timeline empty – the scene's
  targets are found anew and play their reveal.

The two one-button groups are `components/ToolMenu.svelte` (the button, the panel, the keys), and the toolbar's room
counts them (`TOOL_SHAPES`). In their panels ↓ on the button opens it on its first control, ↑ ↓ / Home / End move
between its buttons (a number field or a select keeps its own keys), Esc closes it and returns the focus to the button,
Tab out of it or a tap outside closes it; every control has the touch height with a finger and its help in the Info
view. All of it are preview settings, stored in this browser (`stage/preview.ts`), never in the content; the Info view
shows each button's tooltip.

**What does not fit goes behind the …** (#342, 2026-11-22): when the Tools panel is shorter than its groups –
a narrow window, the panel resized, or a column along a short stage – the groups that do not fit leave the toolbar from
the end (live first, then view, grid & snap, …) and a **…** button (*More tools*) takes their place at its end. Its menu
(top layer, below the … in a row, beside it in a column, kept on the screen) holds them below each other, each a row
working exactly as in the toolbar: a tool group's menu, grid & snap's and view's panels open from inside it, beside it;
a tap outside or Esc closes it, a window that changes its width too. The stage menu's *View settings…* opens the menu
first when view is in it. Nothing is cut off; the keys (Q W E R S, Ctrl+Z …) work either way. How it decides
(`fittingGroups` in `lib/tool-groups.ts`): the page measures each group's length along the toolbar where it last stood
in it (an estimate from its buttons before that, `groupLength`), per orientation, finger and expansion; the Tools panel
asks for the toolbar's whole length (every group in it – `FloatingPanel`'s `along`), so the room it is given never
depends on what is hidden, and as many groups as fit stay in order with the … after them. Measured a frame after a
change (ResizeObserver, MutationObserver), so it cannot loop or flicker.

### Camera and view settings

The camera is moved on the stage itself: **drag** orbits (any tilt – level with the table, from below, over the top),
**Shift + drag**, the **middle button** or **two fingers** pan, **wheel / pinch** change the distance, **double tap**
returns to the reader's view (35 cm above the page, tilted 30°; the free orbit is kept on the device). The panel's former
view presets and found chips doubled these and are gone.

The **camera control** (#335, #369 – Blender's navigation gizmo) sits at the stage's **top right** (moved left past any
panel lying there, `clearTopCorner` in `floats.ts`): the **view gizmo** floats over the stage, unframed and without a
hover state (`ViewGizmo.svelte`, its math `view-gizmo.ts`) – the stage's axes as the camera sees them, x red, y green, z
blue (a stage helper's colours, RULES #38). A click on a ball turns the camera to that view (`AXIS_VIEWS`: +z top, −z
bottom, −y front, +y back, +x right, −x left), the ball already facing you to the opposite; a drag on it orbits. Under it
one square group:
- **Zoom** and **pan** – drag on them (down = nearer); the wheel, a pinch, Shift + drag and the middle button stay.
- **Reader's view** (Home, numpad 0, a double tap): the reader's view around the scene's origin, in perspective.
- **Perspective / orthographic** (numpad 5). A snap to a view goes ortho by itself and orbiting away goes back to
  perspective (`autoOrtho`, Blender's Auto Perspective); ortho switched on by hand stays. Ortho is the editor's only (the
  reader never needs it) and **true**: the editor's tracker takes over the engine's camera's projection
  (`takeProjection`, `applyOrtho` in `mock-tracker.ts`) – three's orthographic matrix, the camera flagged
  `isOrthographicCamera` with its sides, so three's ray casting, `TransformControls` and the renderer treat it as an
  orthographic camera; the engine is unchanged. The way there and back (250 ms) is a dolly zoom (`orthoLens`: the eye
  moves 200 m back, the field narrows, the looked-at plane keeps its size), which meets true ortho where it arrives. In
  ortho the sky sphere steps aside for a plain ground (`MockStage.setOrtho`).
- **Focus** (F): the camera flies to the selection and turns around its middle – a surface front-on and whole, a printed
  target front-on, a node by its box; several selected, the box around them all; nothing selected, the whole scene.
- **Fixed / free**: fixed (the default), a pan slides the point along the plane of the surface it is fixed to; free, along
  the screen – anywhere within 10 m. Back to fixed, the point slides along the line of sight onto that surface, so the
  view does not move. **The surface follows the last click** (#369): the active selection's surface, the table when
  nothing is selected (`lockTo`) – the view does not move. Where that plane is seen edge-on (the table from the front, a
  wall from above, within 10°) a pan moves along the screen.
No label on the stage (the tooltips were chosen over an overlay, a caption or a toast): the persp / ortho button's
tooltip names the projection and the view ("Orthographic · Top"), the lock's what the camera is fixed to ("Fixed on
Poster 3"); the Inspector says how many are selected. Numpad 1 / 3 / 7 snap to front / right /
top (Ctrl: the opposite), 9 to the opposite of the view now.
All of it is stored on the device with the orbit (`PreviewOrbit`: `pan.z`, `surface`, `label`, `free`, `ortho`,
`autoOrtho`, `axisView`).

**Multi-select** (#369, cloned from Blender – `selection.ts` for the rules, `selection.svelte.ts` holds `others` beside
the active one): on the stage (the viewport) a click selects one thing, **Shift + click** adds a thing and makes it the
active one, makes a selected one active, or takes the active one away; **B** then a drag selects what lies in the box
(the prints' middles; Shift + drag removes), **A** selects every target's entity (or print) of the open scene, **Alt + A**
none, **Ctrl + I** inverts. In the Tree (the outliner) **Ctrl + click** adds or removes a row, **Shift + click** selects
the rows from the active one to it. Surfaces, entries, targets and nodes can be selected together; the scene, a group
and the experience are selected alone. The last click is the **active** one: the Inspector shows it ("3 selected ·
showing the last clicked"), the transform gizmo holds it, its outline is the selection's orange; the others are outlined
a darker orange (`OTHER_SELECTION_COLOR`) and marked lighter in the Tree. Any single selection lets the others go.
Not yet (#370): circle select, Alt + click through overlaps, moving or deleting several at once.

The toolbar's **view** group – how the editor shows the scene, stored on the device: **shake**: 0 = still, 1 = a hand
holding a phone. **origin**: the 3 × 3 alignment square ([below](#grid-origin-and-snapping)). **desk**: a switch and the Eiermann
desk's top, *plywood* (the default) or *linoleum* (#226; switching it changes only the top – the experience, the targets, the
grid and the camera stay). The switch off (#358) takes the whole desk away – for work that lies on no table (a wall, a
poster, a room): the scene floats over the sky, the floor grid and the camera stay; the summary says *no desk*. `desk`
is that switch since #358 (an older stored `desk: "eiermann"` / `"schoepfer"` reads as on).
**wire** (#362): the selected model's mesh lines in every shading, not only in the *wire* shading (off by default –
a selection shows its silhouette; [Outlines, shading and lights](#outlines-shading-and-lights)).
**sky**: one of six Poly Haven studios (the HDRI – sky and light while the shading is rendered), and a switch that turns
the HDRI **off** (#327: no sky and no HDRI light – the scene's own lights, remembered per browser); with the experience's
environment the row names its world (*the environment's (world café)*), the HDRI picker waits below it for an experience
without one, and the group's tooltip ends *· the environment's sky*.

**The render view** (#89, `lib/render-view.ts`): `…/editor/<experience>/<scene>/?render` – or `?render=top` / `low` /
`far` – shows the stage alone (no top bar, panels, toolbar or notices) at that view preset (`reader` by default; set
like the toolbar's, so it is stored on the device), and says how far it got on `<html data-osct-render="loading | ready
| error">`. It is for the MCP server's `render_scene`, which opens it headless and takes a picture
([mcp](mcp.md#seeing-a-scene-render_scene-89)); a person may open it too.

### Surfaces on the stage (#314, #319)

The mock stage draws the open scene **from its surfaces** (`stage/surfaces.ts`, `agents/SCENES.md` "Schema 3.0"). The
scene's coordinate system (`SurfacePlace`): mm, the origin on the table at the middle of the first row (a double page's
spine), +x right, +y up, +z towards the reader; the stage frame is the same origin with y away from the reader and z up
(a scene point (x, y, z) is the stage's (x, −z, y)). Every surface lies at its `place` (`rx`, `ry`, `rz` degrees, three.js
Euler `XYZ`; unturned flat, face up, top edge away from the reader; a wall `rx` 90) – there is no fixed row and no side
any more. **Arrange in a row** (`arrangeInRow` in `surface-edit.ts`; the Inspector's scene section, its selected surface
and the Tree's scene row and surface menus) writes a row: every surface flat on the table, side by side in the list's
order, touching, the row centred on the origin – off while the surfaces lie so already.

Each surface shows its **reference image** (the frame's `surfaceReferences` input, by scene id and surface id:
`{ url, fit }` with `cover`, `contain` or `stretch` – `fitImage`), else paper. `pageHit` finds the nearest surface a ray
meets inside its edges (else the one whose edge is nearest, so a drag past an edge stays on it); the ghost, its handles
and the snapping work on it, and a placement writes the surface's id into `place.surface` only while the scene has
several surfaces (`placeOnChoice`). The 2D snapping counts on the surfaces lying flat on the table, each at its size; a
print on a wall or a turned surface snaps in that surface's own plane, to its edges and the prints on it, its guides
drawn on that surface (#375).

For the Surface mode: `Stage.setSurfaceMarks(outlined, highlighted)` outlines surfaces by id (grey; the highlighted one
white with a black line just inside, monochrome – RULES #38), the `surfacePick` event names the surface a tap hit (mm
from its top left corner, or null; `Stage.onSurfacePick`), and the layout snapshot lists the open scene's surfaces
(`Stage.surfaces()`: id, size, `flat`).

**The Surface mode** (#314): the toolbar's tool group has a **Surface** tool (S, after Q / W / E / R). With it the
stage outlines the open scene's surfaces, the one under the mouse a lighter grey; a click selects a surface – no target,
no node (the frame sends no `pick` in this mode) – and Esc deselects (the scene again). A surface selected in the Tree or
the Inspector stays highlighted in the other tools too. The selected surface carries its own gizmo
(`stage/surface-gizmo.ts`): `TransformControls` on a stand-in in the scene's coordinate system (a root turned +90° about x
into the stage frame, so position and Euler XYZ are the content's `place`), move or rotate as the Inspector's *gizmo* row
says, snapped to the **floor grid's spacing** and 15° while snapping is on. The stand-in and its white outline move at
once; when the drag ends the frame sends `surfacePlace` and the page saves the place with the scene's list (one autosave
subject per scene) – the board follows once the draft has it. A change of the scenes (`scenes.version`) loads the draft
and lays the open scene out again (`Stage.relayout` sends the newest draft first).

### Grids, origin and snapping

The toolbar's *grid & snap* group (`GridSnapMenu.svelte`, the settings in `stage/preview.ts`, drawn by `MockStage.setGrid`)
has three grids (#316, #319):

- **The surface grid** – the targets' grid on each surface (on / off, its spacing in mm; its lines run through the
  origin, which is red). A surface may have **its own grid** (#316, #314: the Inspector's surface, *grid*) – its
  **spacing**, its **subdivisions** (finer, fainter lines between the spacing's: 4 on 20 mm draws one every 5 mm; at
  most 10, and none drawn where they would be more than 400 lines along a side), **shown** on / off and **snap** on /
  off, each field the toolbar's until set (`SurfaceGrid` in `stage/preview.ts`). Kept in this browser per experience and
  surface (`surface-grids.svelte.ts`, `osct-editor-surface-grids:<experience>` → `<scene>/<surface>`; a plain number
  stored before is a spacing) – **not in the content**: the grid is an editing aid that changes nothing a reader sees, so
  it stays a preference of the person editing (#314's decision; the database stays the truth of the content). The open
  scene's grids reach the stage with the preview (`surfaceGrids`). It is drawn on every surface in its own plane, a
  wall's on the wall; a print dragged on a surface snaps (snapping on) to that surface's step – its spacing over its
  subdivisions (`surfaceGridOf`, `surfaceSnapSettings` in `snap.ts`) – or, with the surface's snap off, by the move step.
- **The floor grid** – the scene's transparent net on the table (the scene's y = 0) through the origin, every *floor*
  mm (50 by default), every tenth line stronger, 1.5 m around the origin (a very fine spacing steps up to at most 400
  lines), under the boards. It is the **snap grid of the surfaces' places**: the surface gizmo steps by its spacing. On
  by default.
- **The vertical grid** – for wall setups: the same net standing at the scene's z = *Z* mm (−500 by default; + towards
  the reader, a wall ahead is at a negative z), from the table 2.5 m up, the floor grid's spacing. Off by default.
- **The target marks** (#323) – a helper for checking the places against the print: every target's printed place framed
  on its surface with its id on a label at the frame's top left, **green and solid** for a target in the experience,
  **orange and dashed** for a switched-off one (colour and line both; an explicit exception to the monochrome editor,
  as the #321 contact sheets). Drawn through everything, they follow a print that moves. Off by default, remembered per
  browser.

The *view* group sets the **origin** (`stage/origin.ts`): one of the nine points of an alignment square – a corner or an
edge's centre of the surface a position lies on, or the centre (the scene's origin, a double page's spine; a standing
surface's middle). The x / y rows of a target's placement and of a new target are shown and entered from that origin
(x to the right, y downwards, so values left of or above it are negative); what is saved stays mm from the surface's top
left corner. With the axis switch, a thin green **vertical axis** (#190) rises 150 mm out of the surface from each zero,
and the **origin gizmo** shows at the scene's origin (#316, #314 – `originGizmo` in `stage/origin.ts`): the scene's axes,
x red, y up green, z towards the reader blue, 100 mm each with an arrowhead, and a small white ring on the table round
the origin, drawn through everything – with the axis switch alone, whether a grid is on or not.

**Snapping** (#190, `stage/snap.ts` – the math, pure and tested –, `stage/snap-scene.ts` – the scene's side) works
for the gizmo and the placement handles; everything is counted in the stage's frame in mm (the scene's origin, x right,
y away from the reader, z up):

- **Move** (the gizmo's move, a print dragged by its placement handles) snaps per axis: the moving thing's anchors –
  its pivot and its box's edges and centre (a print: its edges and centre) – go to the nearest line within 8 screen
  pixels (turned into mm by the camera's distance): an **axis** (the origin's zero lines, the surface for the height),
  another **object** (its box's edges and centre, its pivot; a node's own parents count with their pivots only, its
  children not at all) or an **outline** (the other printed targets' edges and centres, the surfaces' edges). With no
  line near, the pivot (a print: its top left corner) rounds to the **grid** – every step of its surface's grid from the
  origin's zero – when the grid is a snap target, else to the **move step**. Only the axes a handle may change snap. The
  lines it snapped to are drawn as magenta **guides** while the drag lasts.
- **In the target's frame** (#375): a node moves and snaps in its target's frame. On a flat surface that is the table's
  (above). On a wall or a turned surface it is that surface's own plane – its top left corner at 0, x along its width,
  y up it, z off its face, the axes the target's anchor has – so a node on a standing poster snaps along the poster:
  to its edges, the prints on it and the other nodes' boxes and pivots measured in that plane, by that surface's grid
  (the origin's axes count on the table only), its guides drawn on the surface (`surfacePlane`, `SceneSnapper.spaceOf`
  in `stage/snap-scene.ts`). A handle snaps only along an axis of that frame: a node turned with its surface snaps, one
  turned against it does not.
- **Rotate** snaps the angle turned since the drag started to whole steps of the rotate step (15° by default), about
  the drag's own axis; **scale** snaps each factor to whole steps of the scale step (0.1), never below one step.
- **On / off**: the toolbar's switch (stored per browser, off at first); holding **Shift or Ctrl** while dragging turns
  it around for that drag. A finger has no Shift – the switch is the way there.

### The gizmo

Three.js `TransformControls` on the selected node (the tree's or the stage's selection): **move / rotate / scale** by
the toolbar or **W / E / R** (the **select** tool, **Q**, hides the handles and keeps the selection's outline – #308), handles in the node's own space, so a drag changes the node's placement **relative to its
parent** – the Inspector's rows follow live, the drag is [saved by itself](#autosave) once it ends. It snaps as *grid & snap* says ([above](#grid-origin-and-snapping)).
A click that ends a drag selects nothing. The tracker lets the gizmo's gestures through (`MockTracker.ignorePointer`);
the engine opens the running scene to such tools with `IArScene.inspect()` (scene, camera, canvas, frame hook, a node's
object by its path, the tap's hit test) – the reader never calls it.

### Picking, hover and the stage's menu

A click on the stage selects what lies under the pointer by the **select filters** in the toolbar (#308; before them
Blender's strict select modes, #192), in this order: *entities* (a parcel – an entity, its root, from any of its nodes),
*targets* (the crosshair – a printed image, through an entity standing on it), *models* (the model node a hit belongs
to – itself or the nearest model above it) and *nodes* (a point on the graph – the node under the pointer, as deep as
the tree goes). Each is a toggle; **with none on a click picks anything** – the nearest hit at its finest (the node, or
the print). With several on, the nearest hit any of them takes is picked, at the finest level that is on (nodes before
models before entities). The filters hold for every tool – select, move, rotate, scale. A click where nothing the
filters take lies **selects the scene** (#229) – the tree, the stage and the Inspector
alike: no outline, no gizmo, the scene's sections in the Inspector; a workspace opens so too (no target stands in any
more). Particles and lines count only where they are drawn (8 px around the pointer), the editor's own outlines and a
light's rays never; a light is picked by its bulb. The pure filter is `editor/src/lib/stage/pick.ts`.

**Hover** (a mouse on a device that hovers): what a click would pick wears a light grey outline (a particle cloud its
bounds) and the pointer cursor; with a finger there is no hover – a tap selects at once and shows the orange outline.

A **right click** on the stage opens the menu for what lies there – the filters' pick, else the printed image under the
pointer: on a target *Add node… / Add AR content…*, *Remove node / entity*, *Placement on the page…*, *Library…*,
*Use for the landing page* ([below](#the-landings-hero)), *Remove target*; on the page or the table *+ target…*, *Replay the first find* and *View settings…* (the toolbar's
*view* group). It is the editor's one context menu (`ContextMenu.svelte` – the keys as on the experience page's cards); while
it is open no key reaches the stage's shortcuts.

**A target's placement on the page**: while it is edited (the Inspector's rows) **the target itself lies at the edited
place** – its printed image, its outline and its AR content move together, so it never shows twice (#191) – with
**handles**: drag the image to move it (across the spine it changes the page), drag the small square at its bottom right
corner to set the printed width – the fields follow, and the placement is [saved by itself](#autosave). The new-target form shows a translucent **ghost** of the image with the same handles. The placement opens
at the place the stage shows (its own, the book's layout's, or the stage's fallback). The print is as wide as its place
says and as high as its image's aspect makes it; the stage anchors the AR content at the image's centre, as the
reader's tracker does – the placement math is `editor/src/lib/stage/placement.ts`.

### Outlines, shading and lights

The selected node wears Blender's orange **outline** – the **silhouette** of its meshes (#362): one line of 2 px
around the whole shape, however many faces it has (a scanned model's crease edges made a tangle), drawn through
everything and following the object – a selected target the same orange around its printed image (it follows the image
as loaded and a move), and what a click would pick a light grey one. How: a mask stamps the mesh's screen footprint
into the depth buffer just behind the near plane, the mesh drawn eight times shifted 2 px around it colours only what
lies outside; each outline takes a slot of draw order and depth, a later one nearer, so the selection's line still shows
over a hovered model in front of it (`outline()` in `editor/src/lib/stage/shading.ts`). A particle cloud keeps the box
around its points. The selection's **mesh lines** – its triangles, faint, in the same orange – come as in Blender: with
the *wire* shading, or in every shading with the view settings' *wire* switch (Blender's Wireframe overlay); off, a
selection shows only its silhouette. The toolbar's **shading**, after
Blender's: *wire* (the entities as lines), *solid* (one grey under the scene's lights), *textured* (the content's
materials, no sky) and *rendered* (the HDRI's sky and light, the default – or the experience's environment as the sky, its
tooltip then says so); stored on the device. The post-processing passes show under *rendered* only. The stage and the
gizmo keep their own look.

**Light nodes** (content schema 2.6) have no mesh: the stage draws a **helper** for each, after Blender's – a small bulb
at the node's origin and lines for what the light does (short rays for a point light, the cone of a spot, parallel rays
for a directional light), in the node's own space so the gizmo moves and turns it (−z is where a spot or the sun
points); dark grey, orange while selected, drawn through everything, never in the reader
(`editor/src/lib/stage/light-helper.ts`). A click on the bulb picks the light. The HDRI dims only the scene's own
lights; a light node keeps the author's intensity in every shading.

### The stage in the page and the plugin guard (#340)

The stage runs **in the editor's own page** (5.0, 2026-11-21, #340): the signed-in person is
trusted – that is why they have access to the API – so a plugin may change the database's game state; the risk is limited
to that person and their scope, and the stage runs faster without the frame. From 1.58.0 to 4.x it ran in a sandboxed iframe (#234: no `allow-same-origin`, its own Content Security
Policy, a postMessage protocol, the draft copied in as text, the plugin registry mirrored back as specs); all of that is
gone.

- **`stage/stage.svelte.ts`** (`Stage`, the workspace's side) keeps the API the panels use – the overrides
  (`overrides`, `treeOf`, `editTree`, `removeNode`: the page's own), the selection, the gizmo's and the pick's modes, the
  environment, the ghost, the narrative (`setVar`, `tap`, `replayUnlock`, `resetNarrative`), the Live switch, the
  eyedropper (`sampleColor`), the model nodes' timelines (`timeline`) – and calls **`stage/stage-core.svelte.ts`**
  (`StageCore`, the stage itself) directly. The stage's state (`status`, `found`, `vars`, `events`, `tool`, …) is the
  core's own reactive state. The core draws into a layer of its own (`.stage-host`) first in the stage's container, under
  the toolbar and the notices; the page's shortcuts, the Info view's help and the eyedropper see the pointer and the keys
  directly – nothing is forwarded.
- **The draft** is the one the page loaded (`content.svelte.ts`; the engine's content runtime is one per page) – the
  stage reads it directly, nothing is recorded or replayed. **The plugin registry is the page's**: the Inspector, *add
  pass*, the texture rows and *make it code* read it as the stage fills it; a publish declares what ran
  (`pluginRegistrySnapshot`). A gizmo drag writes the placement of the node the page selected into the page's live tree –
  a drag of any other node is not taken.
- **Plugins**: the draft's declared modules load with the scene; the Code tab's saved sources load when the stage starts
  (`plugins.autoLoad`) and **Run** installs a module in the same registry (`stage/plugin-run.ts`). A saved source's id is
  marked before the first scene opens (`Stage.keptPlugins` → `keepPlugin`), so its compiled module – maybe built against
  an older plugin API – never loads over it; the API's draft leaves such a declaration's recorded specs out (4.6.2).
- **The plugins' lines** (`api.log`, the engine's `[plugins]` lines, what a plugin module threw that nobody caught – a
  `blob:` module of the Code tab or a declared module's URL) go to the Code tab's log and the Log tab while the stage lives.
- **Storage**: the stage is on the reader's origin now, so the engine's switches for it live under
  `osct-editor-stage-…` (`storage.ts` `deviceStorage`) – never the reader's `osct-…` keys or its progress record. The
  panels read the plugin registry again only when its revision moved (`pluginRegistryRevision`), not on every edit.
- **Leaving the workspace** disposes the stage and empties the plugin registry (`resetPlugins` – the next experience
  starts with none of this one's code, as a new page would); the draft's recorded specs are adopted again.
- **What plugin code can do now**: it runs with the signed-in editor's session – `fetch("/api/…")` carries the cookie,
  so it reads whatever that person may (the draft, the experience's data, an admin's users), and `GET /api/user` answers
  the session's CSRF token, so it can write what the person may write too. Treat it as
  **the person's own rights in the plugin's hands**: scoped to the signed-in user, an accepted risk. Hence the guard.

#### The plugin guard

Before the stage starts (`[experience]/[scene]/+page.svelte` → `pluginGuard.check`; `plugin-guard.ts`,
`plugin-guard.svelte.ts`), the workspace looks at the experience's plugin code: every **stored source someone other than
the signed-in editor saved last** (the API's `updatedBy` – the email of `plugins.updated_by`), and every **declared module
without a stored source** (it came with an imported content build; nobody here saved it). If any of them has no answer
yet, a small prompt (`PluginGuardPrompt.svelte`) asks once – *Run plugin code by ben?* (the local part of the address;
*Run plugin code you did not save?* when several people or an imported module are listed) with each plugin and who saved
it last – **Run** or **Don't run**, for all of them; Esc is Don't run. The person's own last-saved code runs without
asking.

- **The answer is kept in this browser** (`localStorage` `osct-plugin-guard:<experience>`) per plugin and **source
  version** – the save's time, its author and its size; a declared module's URL (a new content build is another). A new
  save by someone else asks again; answers for older versions are dropped.
- **Don't run**: those plugins stay off the stage – a saved source is not auto-loaded (`plugins.declined`; the Code tab's
  status line says *not loaded: ben saved it last and you chose Don't run – Run in the Code tab runs it now*), a declared
  module is not loaded (`keepPlugin`), and the Log tab has a line per plugin. **Run** in the Code tab still runs one: the
  person's own click on code they can read.
- **The render view** (`?render`, the MCP's `render_scene` – nobody to ask) runs every plugin without asking
  (2026-11-22): it writes nothing, so a plugin there cannot act with anyone's rights; nothing is kept.
- Code saved through the MCP with a person's token is saved *by that person* (`updated_by`): their own browser runs it
  without asking.

## The panels

Long panels are collapsible sections (`editor/src/lib/sections.svelte.ts`, `components/Section.svelte`), each with a
header, the open state kept per section on the device; a closed header carries a short summary where it helps, so closed
hides nothing that matters. The first section of any panel draws no divider under the tab row (`.section:first-child`
in `app.css`). Every row is the panel's label / control grid (`.row` in `app.css`).

### Inspector: a target, an entity or a node

`panels/EntityPanel.svelte` (the *Entity* tab until #229) opens at the selected level (#162): its head is the
**breadcrumb** *target › entity › group › node* (a crumb selects that level, ▾ after the target picks another target of
the scene). A selected scene shows [its sections](#inspector-the-scene), a selected entry
[its form](#texts-entries-and-the-experience).

**A target**: its printed image (thumbnail and name; **Replace image…** uploads another) and, behind *placement*, where
it is printed – surface, x / y and width in mm (`print`, content schema 2.1; an edit is saved by itself; until one a
target made in the editor lies where its form put it, an imported one where the book's layout says –
[the handles on the stage](#picking-hover-and-the-stages-menu)), and its AR content as a link one level down.
Below the image, its **recognition** frame (#306, [content](content.md) "Recognition"): a small grey thumbnail when it
has one, *make frame* / *remake*, and **original only** (`recognitionOff`) – this target always uses its printed image.
The editor makes the frame by itself when a target gets a printed image (an upload or Library pick here, the Library's
*Use as target image*, a new target, a new version of the image file) or is placed on a surface and has none yet: in the
browser (`lib/recognition-frame.ts` – the CLI's builder, `engine/src/scene/target-frame.ts`), uploaded as a Library file
(`<target>_recognition.png`, then the image rule) and named on the target with `madeFrom` (`lib/recognition-frames.svelte.ts`).
It never blocks or fails the target's change and never touches the printed image; a failure shows quietly below the row,
and *make frame* tries again. Whether readers use the frames is the experience's **recognition** setting (the experience's
Inspector: *Original*, the default, or *Prepared*).

**An entity or a node**: its **name** (empty = the tree shows the type), its **file** (the file field: **Library…** – the
Library as the picker, with the filter set – or **Upload…**), then:

- **+ node** – type: group, model, video, image, text or light, and under *plugins* the node types the experience's plugins
  registered once they are loaded or Run; for model / video / image, or a plugin type with a `src`, a file chosen in the
  Library as the picker. It is the root of a target without AR content, else placed by **add as**: *next to it* (the same
  parent, right after the selected node – the default for a model, video or image) or *inside it* (its last child). A
  video whose size the Library knows starts scaled so a portrait file stays within one target width – the plane itself
  always takes the file's proportions.
- **make it code** (#188 – Unreal's *Create Blueprint from component*): a Code tab plugin whose `registerNodeType`
  reproduces the node, its type's builder as the starting point and its values as parameters, saved, run, and the node
  switched to it ([plugins](plugins.md) "An aquarium, step by step"). **remove node** / **remove entity**.
- **The rows**: every placement value (relative to the parent node), a text node's text and colour, a light node's
  **light** rows (kind as a segmented group, colour, intensity, distance and decay for a point or spot, cone angle and
  soft edge for a spot), a plugin node type's parameters (*node type · sparkle*, from its spec), for a node with meshes
  its **material** (#188: *its own*, or a material the experience's plugins register – then *material · water* with its rows
  and *remove*; **make code** beside it turns the node's own look into a `registerMaterial` in the Code tab), a `texture`
  parameter as a list of *none*, the plugins' procedural textures and the Library's pictures and videos
  (`TextureField.svelte`), a `model` parameter as a list of *none* and the Library's models (`ModelField.svelte`, #263 –
  the demo's *paper* takes its sheet that way), and every filter parameter of the node. Each row is one control height and labelled in words
  (#173): its spec's `label` (*plays on*, *key color*), else its name split into words (`degreesPerSecond` → *degrees per
  second*); the Info view names it with the content's name too (*speed · degreesPerSecond*). Position, rotation and scale
  have X, Y, Z side by side as in Blender (the *uniform* switch under the scale row links the axes: on = one
  `scale` field, as Blender's lock); every on / off is the `Toggle` switch (a track with a knob, #241, #243); choices are a segmented group; colours a swatch + hex whose swatch opens the
  editor's **colour popover** (after Scutoons': a palette of the usual keys and the experience's gold, this browser's recent
  colours, a saturation / brightness area with a hue slider, the hex, and the eyedropper that **picks from the stage** –
  the colour under the pointer in a chip, a tap takes it, Esc cancels; the sampled pixel is the rendered one, lit and
  tone-mapped). A reset arrow shows while a value differs from the type's default, ● on rows that differ from the draft.
- **Components** (schema 2.2), each with its rows and *remove*: **+ animation** on a model – the animation component
  shows the model's **timeline** (its clips, play / pause, the time in the clip as a slider) and drives the same clip
  the reader plays (`playOn` found / tap / never, `stopOn`, loop, speed). **+ behaviour** (any node, #88 –
  [content](content.md) "Behaviour") adds the rule editor (`BehaviourRules.svelte`, its logic in `behaviour-edit.ts`)
  instead of rows: per rule its event as pressed pills (*found*, *lost*, *tap*, *unlocked*, or *event* with a name field
  offering the experience's scene events and the core events), **when** – the condition as **one expression** (content
  schema 5.0, #334: `hasKey && tries > 2`, `mood == "calm" || !door`, a monospace field, the experience's variables
  offered; empty = always). It is checked as you type (`whenProblems`: the parser's problems in words, the type checker's
  against each variable's declared or inferred type, and *a condition is true / false*): with a problem it shows *not
  saved – …* under the field and nothing is saved (B8) until it checks out – and **+ action…** (a row per
  action, in order: the verb and what it takes – *play* a clip of the node's model, the clips read from the model on the
  stage, and the node by name; *pause*, *stop*, *show*, *hide* a node, *this node* or one of its subtree by name; *set* a
  variable to an **expression** (`tries + 1`, `true`, `"calm"` – a text in quotes; empty deletes it), checked the same way
  against the variable's type, and its **scope** – *declared (stage)* / *scene (default)* when none is written, or one of
  the four; *emit* an event; **goto** a scene, picked by its label), × removes a rule or an action. The rule's type
  problems (`typeProblemsByRule` – a set of another type, a scope other than the declared one) show under it. Every change runs on the stage
  at once (the engine takes new rules in place); what is not complete yet (an empty name, an event not chosen) is
  listed under the rows in red and keeps the tree's save back (the top bar says so). A save writes the rules in the content's shortest form. A component
  or material layer a **plugin** registers shows like a built-in one, with **+ type** after a Run in the Code tab.

Rows come from the content contract's definitions (`PLACEMENT_PARAMS`, `FILTERS`, `componentSpec`, `LIGHT_PARAMS`): a
new filter, component, light parameter or parameter needs no panel code (one snippet draws a parameter of any kind).
Changes show live on the stage and are [saved by themselves](#autosave): the **whole tree** of the entity goes to the
API – the shared entity when the target refers to one (the head says `shared: <ref> (n×)`), else the target's own;
**Undo edits** takes the tree back to how the draft had it before its first edit in this page.

**A model's textures** (#260). A model node with a file has a *textures* section: its colour map in several sizes,
which the reader's texture quality chooses from – the mesh loads once (`docs/content.md`, "A model's map by texture
quality"). Each size is a chip with the file's weight and a × to remove it; **Library…** picks a map among the
pictures, **Upload…** takes several files at once. The size is never typed: it is read from the picture, which must be
square and 512, 1024, 2048 or 4096 px wide – any other picture is named below the row and left out. *+ a set for
another material* starts a second set for a model with a map per material; its *material* field names the glTF
material (empty: every material). Choosing another model file drops the sets – they belong to the file. The stage's
view menu has *textures*: auto, or one size, to see the stage as readers on that quality see it
(`lib/model-textures.ts`, `components/ModelTextures.svelte`, the preview setting `textureQuality`).

**Levels computed in the browser** (#331 step 2). Under a set, **Compute 1024 · 512** makes the sizes it lacks below
its largest map, and **One file → levels…** takes one picture, uploads it at its size and makes every smaller one from
it: drawn on a canvas here in the browser, WebP at the image rule's quality, named `<map>-<size>.webp`, uploaded and
put in the set (`lib/texture-levels.ts`). Maps upload with the image rule's `texture` fit and keep up to 4096 px. Only
pictures: video levels are made beforehand, never encoded in the browser (2026-11-19).

**Media levels** (#331 step 3, content schema 4.3). A node whose file is a picture, a video or a sound has a *levels*
section: one chip per level of its kind – 512 / 1024 / 2048 px (a picture's longest side), 480p / 720p / 1080p (a
video's height), 64 / 128 / 192 kbps (a sound) –, which the reader's media quality chooses from (`docs/content.md`,
"Pictures, videos and sounds in quality levels"). A level there shows its weight and a × to remove it; a missing level is
a dashed slot with **Upload…** and **Library…** for that level. Pictures also get **Compute smaller levels**: from the
largest level (or the node's own picture, which then becomes its level) every smaller one is drawn here in the browser,
WebP at the image rule's quality, named `<picture>-<level>.webp`, uploaded and put in the levels (`lib/media-levels.ts`,
`components/MediaLevels.svelte`). **Videos and sounds are uploaded per level** – a video is never encoded in the
browser; make its levels before (ffmpeg), later perhaps the production server. An entry's picture has the same row
under it in the entry form (`imageLevels`). The node's own file stays what an older app loads.

### Inspector: the experience

A plain click on the experience's crumb in the top bar selects the experience (#237, `panels/ExperiencePanel.svelte`; Ctrl- or ⌘-click
still opens the experience page): its head *experience*, the experience's texts (`ExperienceTexts.svelte`, saved by
themselves → `PUT /editor/experiences/{id}`, *Undo edits*) – **texts** (its title, a section open at first) and
**printed book** (#320, decision 8 – a section with a switch in its head): on, the experience accompanies a printed book
and the section holds its **author** and **publisher** (`{ book: { author, publisher } }`; a book switched on waits for
its author before it is saved); off, it is no book – a wall, a room, an exhibition – and the reader shows no author or
publisher. Switching a saved book off takes a second step in the section (*Remove the printed book* / *Keep it*): it
sends `{ book: null }`, which removes author and publisher from the draft; *Undo edits* brings them back. Then the
experience's post-processing and appearance (in a scene's workspace) and where its content files are read from
(*assets*, the import's base; empty: the draft's origin). There is no source of truth any more (#320, #322): every
experience adds and removes scenes. The crumb stays underlined while the experience is selected. A tap in
the tree or on the stage selects something else again.

Last, the experience's **rules** and **variables** (content schema 5.0, #334 L-T5b, `LogicRules.svelte`):

- **rules** – the experience's own rules (live for the whole session, across scene switches) in the rule list of
  [a node's behaviour](#inspector-a-target-an-entity-or-a-node), with this home's differences: the event is a named event
  only (a scene event or a core event – `sceneChanged`, `targetUnlocked` …), a node action picks a node of any scene's
  targets (*Cover · door / hint* → `target:door/hint`), and every rule can **goto** a scene. Each edit saves itself
  (`PUT …/logic`, change kind `logic` – History lists it, Undo takes it back); the draft's canvas is kept.
- **variables** (`VariablesEditor.svelte`, `variables-edit.ts`) – the declared variables, a row each: the **name**, the
  **type** (number, integer, boolean, string – a type change keeps the default only when it still fits), the **scope** a
  set without its own writes (*scene (default)* or one of the four) and the **default** (the value before anything sets
  it; true / false a choice, a number or a text a field). Then the variables only **inferred** from their first set
  (*mood · string · inferred*) with **declare**; at the end a name and a type to declare a new one. Every change is checked
  first – a bad name, a name twice, a default of another type is refused with the reason under the list, never saved –
  and saves itself (`PUT …/variables`, change kind `variables`; none left removes the field).

### The landing's hero

(#355, content schema 6.1 – [content](content.md) "The landing's hero".) The desktop landing's hero shows one target with
its AR content on one scene's surface. **Pick it on the stage**: right-click a target, *Use for the landing page* –
disabled, with the reason, on a target without AR content (marginalia and links cannot be the hero; a model, a video, a
plugin's node type or a node a component drives can). The hero is extracted from the draft as it is saved (after the
edits waiting before it – `editor/src/lib/landing-pick.ts`, the shared extractor) and stored in the experience
(`PUT /editor/experiences/{id} { landing }`) through the autosaver like every edit; History lists it as an `experience`
change.

The experience's Inspector (⚙) has a **landing page** section (`panels/LandingSection.svelte`, closed at first; its
summary *scene › target* or *none*): the **scene** (a link – it opens the scene with the target selected), the
**target**, the **hero** – *up to date*, *out of date* with **Refresh** (the hero extracted again and saved), or the
problem when the pick cannot be the hero any more – and **Remove** (the pick goes, the landing's texts and shop stay –
`{ landing: null }` when it holds nothing else; the landing shows the experience's first model again after the next
publish). A pick keeps the landing's texts and shop too (#365). Publish writes the version's `landing.json` from it. Its
**Landing page** link opens the landing workspace ([below](#the-landing-workspace-356)).

### The landing workspace (#356)

`/editor/<experience>/landing/` – the experience's second workspace on the same shell as a scene's (`Workspace.svelte`):
the **stage is the landing page a computer gets**, with the draft, and the panels float over it. The top bar's
**Scenes · Landing** switches between the experience's two workspaces (Scenes opens the scene last open, as the
experience's address does); the crumb reads *Experiences › experience › Landing*. Ways in: the switch, the ⚙ section's
*Landing page* link, and *Landing page* in an experience's sheet on the Experiences page.

- **The stage** (`lib/LandingStage.svelte`): the reader's own landing piece (`ui/landing/`, RULES #32 – the editor imports
  it, never the reader) mounted with the draft: `lib/landing-draft.ts` reads the draft's configuration and files.json,
  makes the `landing.json` publish would write (`landingFileOf` – the stored hero of `experience.landing`, else the hero
  extracted from the default, the first model) and resolves its content paths where the draft keeps the files
  (`draftFileUrl`). It renders what a computer gets – the title, the hero, the QR card (the experience's reader address,
  `?s=lp1`), the shop, the footer with Privacy & terms – in the Texts section's language, and scrolls inside the stage
  (`contained`). The
  brand's tokens (`ui/brand/tokens.css`) sit on the piece's shadow host, the font's faces on the document: the editor's
  own UI stays monochrome (#38). The hero runs the experience's plugins in this page, so it goes through the plugin guard
  like the scene's stage (#35): the page shows at once, the hero once the prompt is answered (plugins kept off are left
  out). The page's data is made from the draft with the workspace's landing (`landingDataOf`), so every edit shows at
  once – before its save; a revert reads the draft again. A new hero mounts the page again; new texts, a new shop or
  another language only update it (`LandingView.update` keeps the hero's stage and the QR code running). The text field in
  focus is marked on the page (a dashed outline, `data-editing`) and scrolled into view.
- **Inspector**: the landing's settings (`panels/LandingSection.svelte` with `choices`) – the hero's **scene** and
  **target** as two selects that list only scenes with a target that has AR content and only those targets
  (`landingPickScenes` in `lib/landing-pick.ts`: a model, a video, an image, a text, a plugin's node type or a component –
  never marginalia or links; switched-off targets are left out); a scene takes its first such target. A choice saves
  itself through the autosaver (`saveLanding`, History lists it); the **hero** row says *saving…*, *up to date*, *out of
  date* with **Refresh**, or the problem; **Remove** takes the pick only (the texts and the shop stay).
  Under it (#365, content schema 6.4 – [content](content.md) "The landing's texts and shop"):
  - **texts** (`panels/LandingTexts.svelte`): a segmented **EN / DE / FR / NL** (the reader's languages – the stage
    follows), then the **intro** (multi-line), **get the app**, the **QR line** (`openOnPhone`) and the **shop heading**
    of that language. An empty field shows the app's text of that language greyed (`appTextOf` – `{{title}}` and
    `{{author}}` filled in, the markup left out) and the page uses it; blank removes the key, then an empty language
    (`withLandingText`). The QR code's alt text, *Scan with your phone* and *Privacy & terms* are not offered.
  - **shop** (`panels/LandingShop.svelte`): nothing stored – the app's two items greyed and **Edit** (copies them,
    `appShopItems`); stored – one row per item: the picture (a click opens a menu: **Library…** – the Library opens in the
    Inspector as the picker, `{ for: "shop-image" }`, images only –, **The book's cover**, **No picture**), the label, the
    link, ✕; **+ item** up to four; *Use the app's items* removes the list (`[]` – every item removed – is no shop).
  The workspace holds the whole landing and saves it as **one autosave subject** (`landingSaveKey`; `saveLanding` writes
  what the workspace holds when the save runs and extracts a new pick's hero first), so a pick and a text never
  overtake each other; a text too long, an item without a label or a link that is no http(s) address holds the save with
  its reason (`landingEditProblem`, the top bar says it).
- **Scenes**: the scene workspace's filmstrip (`ScenesPanel.svelte`, the same panel): the hero's scene is the current
  card, a click on another card picks that scene (its first target with AR content; a scene without one says so).
- **History** and **Info** as in a scene; the layout is remembered per workspace (`Floats("landing", …)`).

The publisher is not edited here (it is the experience's book). **`landing` is a reserved scene id** (`RESERVED_SCENE_IDS` in `shared/api/names.ts`, any case): the API refuses a
new scene so named (`POST …/scenes { id }` → 400 `reserved-id`, `Scenes::RESERVED_IDS`), as does the MCP's `add_scene` –
SvelteKit's static `landing` segment wins over `[scene]`, so such a scene could never open.

### Inspector: a group

A band of the Scenes panel clicked (#307 phase 3a, `panels/GroupView.svelte`, `selection.group`): the group's **label**
(saved by itself, `PUT …/groups/{id}`), its **scenes** (the first and the last), its **switcher** stop (one stop, its
label), its **targets** against the loading window with a meter (warning colour above it, with a note), the **window** –
*whole group* while it fits, else *by order* – shown only: the content has no field for it yet (`GroupData` is id and
label), and **the scenes in the group** with their targets, each a link that opens it, and **Ungroup** (the group goes,
its scenes stay in place).

### Inspector: a surface (#314, #319)

A surface selected (the Surface tool's click, a row of the Tree's Surfaces level, a surface just added with its + – the selection's
`surface` level, scene and surface id) shows `SurfaceView.svelte`: the crumb *scene › surface*; its **label** as printed,
its **format** (double page 460 × 320, single page 230 × 320, wall 2000 × 1500 mm – a choice sets the size; *custom* is
any other size, either way round counts – `formatOf`, `presetSize`), its **size** (W × H mm, free) and its place in the
scene's order (↑ ↓); the **targets lying outside** the surface at its size are named in red under the size
(`targetsOutside`: by a print's saved height, else its top edge); *place* – **position** (x y z mm) and **rotation**
(x y z °, Euler XYZ), the *gizmo* row (move / rotate, for the Surface tool's gizmo) and *arrange the scene in a row*;
*grid* – the surface's **own grid** for the targets on it ([Grids, origin and snapping](#grids-origin-and-snapping):
*shown* and *snap* each toolbar / on / off, *spacing*, *subdivide*; *reset to the toolbar's*); the **reference image** (editor-only, never in the content – Library… with
the Library as a picker, Upload…, the fit cover / contain / stretch, remove; `PUT …/scenes/{id}/surfaces/{surface}/reference`
through `scenes.putReference`, which reads the references again – `scenes.references`, the stage's source too); *remove
surface* after a confirmation that names the targets and entries lying on it (they fall back to the scene's first surface;
its reference image goes too) – the Tree's *Remove surface…* and Delete on a surface row select the surface and ask here
(`surface-removal.svelte.ts`, #337). Every field saves itself with the scene's whole list. The History
calls a reference's change *Reference image · scene · surface* (*image replaced*, a fit changed, removed) and files it
under its scene; the Library's usage line says *reference image of scene · surface*.

The placement rows of a target and the new-target form offer the scene's surfaces by id (their label, else their id)
while the scene has several, and write `place.surface` then (`surfaceChoices`, `placeOnChoice`); a scene of one surface
names none. An entry's form and the new-entry form offer the scene (a select of the experience's scenes – another one
moves the entry) and, in a scene of several surfaces, its surface (`EntryData.surface`, none = the scene as a whole).

### Inspector: the scene

With the scene selected the Inspector shows `SceneView.svelte` (#227, #229 – the Stage tab's sections, moved there):

- *scene* (#307 phase 3a, `SceneSection.svelte`): the scene's **label** (what the reader's switcher and lists show;
  empty: its id), its **group** (or *self*), its targets switched on of 10 (the switched-off ones next to it, not counted – #349) and **arrange in a row**. The scene's **surfaces** are not
  listed here (#337): they are the Tree's Surfaces level – a row selects one and the Inspector shows it (above); its **+**
  adds a **double** page (460 × 320 mm, one surface) or a **single** page (230 × 320 mm) flat right beside the others, a
  **wall** (2000 × 1500 mm, standing ahead behind the flat surfaces, `rx` 90) or a **custom** one (300 × 300 mm) and
  selects it, so its Inspector opens at once; a row's menu (or Alt ↑ ↓) reorders, *Remove surface…* (or Delete) asks in
  the surface's Inspector. Each edit writes the scene's whole list (`PUT …/scenes/{id}`, places included) through
  `surface-actions.ts` (rules in `surface-edit.ts`).
- *post-processing* (the scene's own, `PUT …/scenes/{id}` with `passes`) and *appearance* – closed on a first visit
  (#193), below.
- *rules* (content schema 5.0, #334 L-T5b, `LogicRules.svelte`): the scene's own rules – live while it is open – in the
  rule list of a node's behaviour, with the differences of [the experience's rules](#inspector-the-experience): a named
  event only, a node of **this scene's** targets by address (`target:door/hint`), goto. Each edit saves itself
  (`PUT …/scenes/{id}` with `logic`, the canvas kept); open while the scene has rules. A rule that is not complete yet (an
  event, a node or a scene not picked) is listed under the rules in red and holds the save (the top bar says so), as a
  node's behaviour holds its tree's.
- *narrative* (#337): one line – how many variables and events the stage has (`3 vars · 12 events`,
  `narrativeSummary`) – with the links *variables* and *log*, which show the [Variables and Log](#variables-and-log) tabs,
  where that work happens.

#### Post-processing

The scene's *post-processing* section (content schema 2.5, [content guide](content.md) "Post-processing",
`PassesPanel.svelte`). **The experience's passes are the master**: edited once, every scene without a list of its own shows
them. The section's header names the level in words (#181): **post-processing · the whole experience** while the scene on
the stage uses the experience's list (the default; editing it changes it for every such scene), **post-processing · only
this scene** while it has its own – an override for this scene alone, starting as a copy of the experience's (removing
every pass turns post-processing off there: *· off*; an experience without passes reads *· none*). The line under the header
says what editing changes – *changes all N scenes that use the experience's* (N counted from the draft's scenes without a
list of their own, this one as the panel holds it) with **own for this scene**, or *overrides the experience's for this
scene* with **back to the experience's**, which drops the override.

- **Each pass is a collapsible section of its own** (#233, agents/DESIGN.md §9): closed, its head names the type and the
  values set away from the default (*bloom · strength 0.35*, at most two – else its first parameter); its head's **on /
  off** toggle switches the pass without opening it (off writes `enabled: false`: the pass keeps its place and values,
  the stage and the reader skip it, the phone budget does not count it; a list whose passes are all off reads *· all
  off*), next to the arrows and *remove*. A pass added opens; open, it has a row per parameter from the pass's spec. The
  arrows move a pass earlier or later in the chain, *remove* drops one, changes show live on the stage.
- **add pass** offers **+ bloom / + vignette / + grade** and, in a row per plugin under its id, **the passes of the
  experience's plugins** (content schema 2.21, #216 – a compiled plugin's from its recorded spec as soon as the experience is open, a
  plugin **Run** in the Code tab at once, no reload). A plugin's pass shows its type with its plugin's id next to the
  arrows (*filmGrain* … *grain*) and its spec's rows – labels, help, ranges, on / off, a `texture` row with the Library's
  pictures and the plugins' procedural textures.
- A list beyond the phone budget (three passes, one bloom – #86) says so under the passes
  (`editor/src/lib/plugin-passes.ts`).
- An edit is [saved by itself](#autosave) – what changed: the experience's list (`PUT /editor/experiences/{id}/passes`, an empty
  one removes it) and / or the scene's (`PUT …/scenes/{id} { passes }`, `null` = back to the experience's); the level line
  says which it is before the edit is made. *Undo edits* takes both lists back (`editor/src/lib/passes-edit.ts`).
- **On the stage** the passes show under **rendered** only (like the HDRI's sky): the mock stage's table, boards, printed
  images and sky lie on the engine's **backdrop layer** and stand in for the camera picture: bloom and vignette run over
  them as they run over the camera picture in the reader; the grade's **reach** row (*AR layer / whole picture*) keeps it
  on the AR layer (it gets the layer's coverage as a mask) or grades the desk too, as the reader grades the camera
  picture. The **environment** (the look-around world and its sky – the stage's sky once the experience has one, and while the
  Environment tab is open) goes through the same passes, as it does in the reader.

#### Appearance

How the experience's AR entities appear and disappear (#265, content schema 2.29, [content guide](content.md) "How entities
appear", `AppearancePanel.svelte`): **appearance · the whole experience** – every scene plays it (*· default* while the experience
names no look). A collapsible section per moment, each closed on a first visit:

- **reveal** – the first find of a target (the entry is unlocked with it), **found** – every later find, **lost** – the
  page is lost (its look plays rewound, in the look's *disappear* time). Closed, a moment's head names its look and up to
  two values set away from the default (*found · printLift · appear 900 ms*), or where its look comes from (*reveal · as
  found · printLift*, *lost · default · inflateDissolve*).
- **look** picks the moment's look: the built-in **inflateDissolve**, **printLift** and **fade**, then the looks of the
  experience's plugins under each plugin's id (a compiled plugin's from its recorded spec as soon as the experience is open, a plugin
  **Run** in the Code tab at once). The first choice gives the moment no look of its own: **as found** for reveal and
  lost (they play found's), **default (inflateDissolve)** for found. Another look starts at its own defaults. The rows
  below are those of the look the moment **plays** – its own, else found's, else the default – at its values, so the
  default look can be tuned without picking it first; the first change makes the moment its own, a copy of the look that
  played with the change (#267). A look's rows come from its spec – the built-in looks share one set (appear / disappear time, the noise mask with its edge and
  glow, the shape, fade, tint, sparks, bloom; `shared/types/appearance.ts`), a plugin's are its own.
- **play** in a moment's head plays its look on the stage's shown targets: reveal replays the first find (as the
  stage menu's *Replay the first find*), found loses and finds them again, lost loses them and finds them again once the
  look has played out. A change plays at once – the stage's next animations take the panel's looks (`overrideAppearance`).
- **card** (#361, content schema 6.3, [content guide](content.md) "How the card is picked up"), below the moments: how the
  marginalia card is picked up – a glossary target found in the reader's scan flies its card. **look** picks the built-in
  **cardFlight** or a card look of the experience's plugins (`registerCardLook`, under the plugin's id); the first choice,
  **default (cardFlight)**, names none. The rows are those of the card look that plays (cardFlight's: flight near / far,
  fills, lift, spins, impact, rumble); the first change gives the experience a card look of its own. Closed, its head names
  the look and up to two values set (*card · cardFlight · spins 2*). **play** flies the card of the first shown target with a
  picture on the stage, with the panel's card look; nothing opens after it lands.
- An edit is [saved by itself](#autosave) (`PUT /editor/experiences/{id}/appearance`, the whole appearance; an experience whose
  moments all play another's look saves `null`). *Undo edits* takes it back (`editor/src/lib/appearance-edit.ts`, the
  looks offered `plugin-appearances.ts`).
- **A node's own looks** (#268, content schema 2.30): select a node of the entity in the tree – the root or any child – and *add
  component* → **reveal**, **found** or **lost**. The component has a **look**
  row – *as the experience*, the built-in looks, the looks of the experience's plugins – and, under it, the rows of the look it
  names, the same as in the experience's appearance above; another look starts with its own defaults. On the root it wins over the
  experience's look for the entity (its `found` also stands in for a moment it has no look of its own for, before the experience's);
  on a child node that node's subtree animates with it, apart from the rest.
  The stage plays it at once; the rows are written like any component's (`components.N.look`, `components.N.duration`),
  so `put_entity`, the YAML and the Code tab set the same values.

### Variables and Log

The narrative of an experience like the demo ([plugins](plugins.md) "Across nodes and pages") is driven from the tree's
eyes and two tabs of the workspace (#88, #337; `stage/event-log.ts`, `stage/narrative.ts`, `stage/log-entries.ts`) – both
in the Inspector's panel at first, floatable like every tab; the scene Inspector's *narrative* line opens them.

Long lists are sections that close (since 2026-11-21: closed by default where a list gets long), each with a summary
that still tells what is in it.

**Variables** (`StageVariables.svelte`) – a section per scope (scene, stage, session, experience; closed: the count and the
first names), the scene's open at first, *set* closed:

- **vars** – the plugins' variables, a row each: the name, its scope and type (`experience · boolean`), and the value as the
  type's control – *false / true*, a ScrubNumber (committed when you let go or press Enter), a text field – and × to
  delete it. **set** below sets one by hand: a name, the scope (scene, stage, session, experience – the plugin API's four),
  the type and the value. Both write through the plugin API (`api.vars.set` with the panel as the plugin), so the
  plugins listen to `varChanged` as from a plugin and a branch can be tested without playing up to it; the API's refusal (a
  name that is not camelCase) shows next to *reset*. **reset** starts a new game (every variable cleared, nothing
  unlocked, the timeline emptied, the scene found anew).

**Log** (`LogPanel.svelte`) – one timeline, newest first, with filter chips:

- **tap** (its top bar) – a button per printed target of the scene (its entry's title): the reader's tap without aiming
  at the entity – the entity's `onTap` (a plugin component's, the `animation` component's `playOn: tap`, a `behaviour`'s
  tap rules) and the event `targetTapped`, through the engine's own tap path (`SceneInspection.tap`) – what follows shows
  below. Only a found target with AR content takes a tap; the others are greyed out.
- **show** – the chips *events*, *behaviour*, *plugin log*, *errors*, *warnings*, each with its count: only the kinds
  picked show (kept in this browser, `osct-editor-log-filter`). **clear** empties the timeline (the stage's events and
  the plugins' lines; the Code tab keeps its own log).
- **problems** – pinned above the timeline, without a time, a section closed at first to its counts and the first problem
  (`1 error · 2 warnings – …`): the Logic issues of the whole experience (errors and
  warnings, `experienceProblems` – the Logic panel's issues bar at the experience level; the experience's logic is built
  once in `logic-content.svelte.ts` for both) and the stored plugins that are not on the stage (`plugins.failed()`: a
  build that failed, a load that hung). A Logic issue's click opens the Logic panel at its box (`logicFocus`), a plugin's
  opens it in the Code tab.
- **events** – the time since the scene opened (`4.25 s`, `1:05.3`; a *reset* starts it again), the event (found, lost,
  unlocked, tapped, sceneChanged, varChanged, arState once per change, the plugins' own) and its payload; the last 100
  are kept.
- **behaviour** – a rule of a `behaviour` component that ran (#88): the target, the node's name, the rule's number, its
  event and what it did (`play rattle · set hasKey = true (experience) · emit keyRattled`) – the log's own line, not an
  event of the stage (plugins never listen to it); the events its actions caused follow above it. A scene's or the
  experience's rule names its home instead (`home: "scene" · scene: "door" · rule: 0 …`). A **goto** line is a rule
  asking for another scene (`ArSceneOptions.navigate`): the stage stays on its scene – following it would leave the
  author's open scene behind – and the line's link (*open Epilogue*) opens that scene as the Scenes panel does.
- **plugin log** – the plugins' `api.log` lines and their errors on the stage (each with the timeline's clocks, so it
  sits among the events; a plugin the guard kept off says so here; `plugins.journal`, the last 100 – a Run does not empty it).

### Environment

The experience's sky around the reader and its onion sky (content schema 2.8 / 2.10, [content guide](content.md)
"Environment", [look-around](look-around.md); `EnvironmentPanel.svelte`): what **readers** get. Rows: **sky** – none, or
an equirectangular image, with *Library…* (the Library as the picker), *Upload* (into the Library and taken at once) and
*remove*; **onion sky** on / off (it needs a camera picture, so only the reader shows it). Changes are
[saved by themselves](#autosave) (`PUT /editor/experiences/{id}/environment`); *Undo edits* takes the environment back,
*Use the default* removes it.

**The stage does not draw it** (#371, 2026-11-25: the look into the sky and the environment's world
are gone; what stays is a slot for the experience's own HDRI): the
stage's sky and light are the View menu's **HDRI** while the shading is rendered (`stage/sky.ts`, `stageLook`) – a bundled
studio, or one of the **experience's own**: any `.hdr` file in its Library (the kind `hdri`, never content – readers
never load it) is listed under *This experience's* in the HDRI picker. The choice is this browser's (`PreviewSettings.hdri`:
a bundled id or the file's URL, `StageHdri`); the files are the experience's, so everyone editing it can pick them. The
former preview – the engine's look-around world under the stage, *look up*, the HDRI behind the world's window – is gone,
and with it the engine's editor-only `ArScene.previewEnvironment` / `LookAround.setPreview`.

### Library

The experience's uploaded files and the files of the import ([server](server.md) "Assets"; `LibraryPanel.svelte`, the
scope, groups and sort in `library-scope.ts`, #330). From the top:

- **Scope** – three-way: **This scene · <label>** (the open scene's files: its surfaces' reference images, its targets'
  printed images, every file its targets' nodes name – a model, a video, a texture map –, its entries' pictures; found in
  the draft, plus the scene of a file's first use the API names – the default while a scene is open), **All** and
  **Unused** (used nowhere: no scene, entry, environment or plugin – the API's count is 0), each with its count. Under
  *This scene* two links lead to *Unused* and *All files*.
- **Search** (name, place, collection, credits – `p015 target`) and **Upload** (the button, or files dropped on the
  panel – the file just uploaded is marked *just uploaded*, selected and shown whatever the scope and the filters said;
  bytes the Library holds already stay one file, which takes the upload's name and says so, #258).
- **Kinds** as chips counted within the scope: *All kinds*, **Targets** (a target's printed image in the draft, or the
  import's `target.*`), **Surfaces** (a surface's reference image), **Images** (the other pictures), **Video** (with the
  subtitle files), **3D** (glb, gltf), **Audio**, **Code** (its own list, below), **Nodes** (the logic's node types, below); a chip shows when it holds a file.
- **Sort** (name – numbers as numbers –, recently added, size, uses), the **tile size** and **tiles / list** (all three
  remembered per browser), and **⋯**: the origin (**from**: all · uploaded · imported – the editor's uploads apart from the
  files of the content import, #245) and *Name by use…*.

**Instruments** (#430): right-click a woven group on Logic and choose **Save as instrument…**. Give it a name, choose one audio outlet and select the controls to expose. The scene's existing wires stay on the original placement. In **Library → Instruments**, click a name to add it to the open Logic canvas or drag it to a position. The Logic add menu also lists the project's instruments. Wire each placement's audio outlet to its destination. **Edit labels** in the Library updates the definition for future placements. Each placement keeps its installed revision and its own control values.

**Instrument presets** (#431). Select a placement in Logic and choose **Save as preset** in its Inspector. The Library lists the saved document under its instrument. Use the placement's **Preset** picker to recall a saved preset or restore **Own values**. To drive the selection with a control thread, select a preset and add it to the placement's control slots. Connect the source to **@preset** and set the wire's range to the desired slot numbers. Slot zero restores **Own values**. In a scene or experience rule, use **@preset** to choose a placement in that rule's scope and recall a named preset. Put it before an action that emits a sound trigger in the same rule.

**Tiles** (`AssetTile.svelte`): a square preview only – an image or a video's first frame contained on the tile's light
background (a video plays muted while hovered), the type's icon else –, the kind in the top left corner (a target image
with the target glyph, *surface*, *3D* …), the **use count** in the top right (a dashed *0*: unused), a video's duration
at the bottom right; under it the name (one line – an imported file under its own name says its place, `p015-1 ·
target`) and one line: the pixels, the size, a version above 1, *+N more* uses. No buttons on the tile: hovered or
focused it shows **Use · Replace · ⋯** as icons (the native tooltip names each); **⋯** and a right click (or the menu key) open every action. A click selects the
file, a **double click** (or Enter) uses it. The **list** shows name, place, kind, size and uses per row; a click
selects, a double click uses.

**Stacks and frames** (#331): what the draft links stands together. A model's **map in several sizes** (its node's
*textures*, 512 … 4096 px) is one tile – the largest level, two sheets offset behind it and a badge with the levels
(`▤ 3`; dashed `▤ 2/3` while a level below the largest is missing). Hovered, **▤** opens the levels in a row under it:
each level a tile of its own (⇄ replaces only that file – a new version, every link stays), a missing level a dashed
slot, the next size up a dotted *optional* one; a click on a slot shows the model node, whose *textures* in the
Inspector add the level. The details of a level list the whole stack (size, pixels, weight; show, replace, download).
A picture's, video's or sound's **media levels** (a node's *levels*) are a stack the same way – every level of its kind,
a missing one a slot that shows the node (whose *levels* in the Inspector add it). A model's mesh and its map stacks
stand in a **frame** (its name, parts, files, weight; a click folds it), a video and
its subtitles too (by language – `speak.en.vtt` belongs to `speak.mp4`). A model file shows what it carries inside, dotted
– `◧ map`, `◧ 2 clips` – read from the start of the file. **The Library makes no link** (since 2026-11-19): files no
node names stay single tiles; levels and parts are linked where the content is edited. The browser's **levels:
stacked / single** shows every file alone; the list shows every file.

**Groups**: *This scene* is one framed group (*open scene*); in *All* the open scene's files are pinned on top in that
frame, then **Unused**, then a group per other scene in the scenes' order (each file under the scene of its **first
use**, `groupByScene` in `library-place.ts`) and **Not in a scene** (the experience-wide uses: the environment's world
and sky, a plugin's source, a shared entity no target shows) – those folded until opened; a search unfolds every group.

**The details** (`AssetDetails.svelte`) – a drawer at the panel's bottom for the selected file: the preview (a video
plays), the name, kind · pixels · duration · size · format, uploaded or imported and when, **used in** (the API's uses –
an imported file's from the draft, the API lists none for it; a click on a target, an entry, a surface's reference image
or a scene shows it in the Inspector, opening its scene first when it is another), the **credits** line (*Credits…*
edits it, #277) and every action: **Use for the selection** (the selected node takes the file, when its type fits),
**Set as target image** (an image becomes the selected target's printed image), **Replace…** (a new version, every use
relinked, the stage rebuilt), **Download** and **Delete** (refused while used – *Delete anyway* forces it); an imported
file is read-only. Nodes name a file by its absolute URL, so draft and every publish point at the same file.

**Rename** (#330): *Rename* beside the name in the details, *Rename…* in a tile's menu, or **F2** on the selected file
(outside a field) opens the name field – the part before the stored file's extension, which stays (`.webp` beside the
field). Enter or leaving the field saves (edits save themselves, RULES #37), Esc keeps the old name. The **name only**:
the URL and every use stay, as with *Name by use…*. An imported file's name is kept by its URL (`asset_names`). The rule
(`cleanAssetName` in `library-drag.ts`, the API's `AssetNames::cleanName`): white space folded, no slash, backslash or
control character, not empty, at most 255 characters ([server](server.md) "Files named by use",
`PUT …/assets/{assetId} { name }`).

**Drag a tile onto the tree** (#330, `library-drag.svelte.ts`; pointer events – a mouse moves 5 px, a finger on the iPad
holds the tile a moment first, a quick swipe still scrolls): over a **node row** the node takes the file the way the
Inspector's *Use* does – the kinds its type takes (a model node a glb / gltf, an image node a picture, a video node a
video, a plugin's node type its declared file); over a **target row** a picture becomes its printed image (as *Set as
target image*, the recognition frame made again). A label follows the pointer – the file's name and what the drop does,
or why it does not fit (*A model node takes a 3D model – not a picture*): the row is outlined, dashed when it does not
fit, the cursor *copy* or *no-drop*. A refused drop changes nothing; the Library's notice line repeats why. The drop is
the tree's action (the row is selected and takes the file – the scene page's `dropAsset`); the tile is only the drag's
source – **the Library makes no link**. The fit is `dropFit` in `library-drag.ts` (file kind × row kind). The stage takes
no drop.

**Ctrl+L** (⌘L on a Mac, in a field too) shows the Library tab where it lives (#318: a closed one comes back into its home
panel, a folded panel opens for it) and focuses its search (the browser's, when it is open); pressed again while the
search has the focus, the Inspector tab comes back. One function on the scene page (`toggleLibrary`, `floats.showTab`).

**The browser** (⤢ at the Library's top): the same Library as a large window over the stage – Esc or ✕ closes it. On the
left the **places** with their counts (counted on the search): *This scene*, *All files*, *Recently added* (the last 7
days), *Unused*, *Missing credits* (media without a credits line), the kinds, every scene that uses a file, *Uploaded* /
*Imported*. In the middle the grid (or the list) **grouped by scene, kind or none**, every group open; on the right the
selected file's details with the same actions. **Several files at once**: Ctrl / ⌘-click adds or takes one, Shift-click
the run from the last one – a bar offers **Download** (one after the other), **Credits…** (one line for all of them, one
request) and **Delete** (the imported ones are skipped; the used ones are named – *Delete anyway* forces those). A
use of a file closes the browser.

**Pictures become WebP in the browser** (#298, [content](content.md) "The image rule"; `editor/src/lib/browser-webp.ts`):
every upload and replace of the editor – the Library, a file field, the Pages view (one page and *Upload many*), the new
target and entry forms – goes through `library.upload` / `library.replace`, which converts a JPEG, PNG or WebP before the
request: `createImageBitmap(file, { imageOrientation: "from-image" })` (EXIF orientation applied), scaled down to the
longest side of the use's `?fit=` (a target 1200 px, the rest 2048 – never up), written by a canvas (`OffscreenCanvas`
where there is one) as WebP at quality 82, named `<name>.webp`. A canvas cannot write **lossless** WebP: a transparent
picture keeps its alpha but is lossy here (the server writes it lossless). Kept as they come: other files, SVG, GIF, an
animated PNG or WebP, a WebP already within the size, a picture above 50 MP (the API refuses it with its message), and
anything the browser cannot decode or encode as WebP – then the API's conversion is the fallback ([server](server.md)
"The image rule at upload"). The converted file is a WebP within the size, so the API stores it unchanged. Either way the
Library's notice line says what became of the file: *Photo.jpg (6.2 MB) is stored as Photo.webp – 2048×1536, 412 kB*.

**Name by use…** (#298 phase 3, in ⋯) names the files by where they are used: an entry's printed image
`p118-1_target.webp`, its colour picture `p118-1_image.webp`, another file of the entry or its own entity
`p118-1_<asset id>.glb` (a model's texture maps add their size), a surface's reference image `<scene>_<surface>.webp`, a shared entity's file `<entity>_<asset id>.ext`,
the environment's `environment_world.glb` / `environment_sky.webp`. An uploaded model or texture keeps its own name after
the place (`fight_2_remesh_4096.jpg` → `p010-3_fight-2-remesh-4096.jpg`). A file used in several places takes its first use;
unused files and files only a plugin's source names keep their names; two files that would take one name get `-2`,
`-3`. The first click shows the plan (*from → to*, the first twelve), **Rename N** applies it, *cancel* leaves it. The
**name only** changes – every URL and every use stays. An imported file (read-only) gets a listed name and shows it
instead of its place. New uploads whose use is known are named so at once: an entry's picture and a target's printed
image by their entry, a surface's reference image by its scene and surface ([server](server.md) "Files named by
use").

**Nodes** (#334 L-T4, `LibraryNodes.svelte`): the kind *Nodes* lists the logic's node types instead of files – from the
registry (`logic/palette.ts`, the list the Logic canvas's right-click menu reads too): first the ones added on the canvas
(event, rule, variable, the verbs play · pause · stop · show · hide · set · emit), then the ones drawn from the content
(node, plugin, scene, group, goto …, each saying where it comes from), each with its owner (`core`, or the plugin that
registered it). An addable one is **dragged onto the Logic canvas** (a mouse moves, a finger holds first): the canvas
opens its add menu there with that type's choices – one choice is applied at once. A file dragged onto the Logic canvas
is refused with a hint (file nodes come later).

**Code files** (#186): the experience's **scripts** and **shaders** in a list of their own under the media (the filter
**code** shows it alone; `CodeFiles.svelte`, `library-code.ts`) – name, kind (*script* / *shader*), size, uses. A script
**is** a plugin source of the Code tab (the same rows, no second copy – its uses are the draft's rows that name a type it
registers; one with unsaved edits in the Code tab reads *name.ts\**, as the Code tab marks it – #232); a shader is an
asset of the kind `shader` (`.glsl`, `.frag`, `.vert`, `.wgsl` – its uses are the plugin sources that name its URL).

**Subtitles** (#257): a video's subtitle files (`.vtt`, the kind `subtitles`) are listed with the videos. A file named
`<video name>.<language>.vtt` belongs to the video of that name – no field names it – and while that video plays on
the stage, its English line (else the first language there is) shows at the stage's lower edge
([content](content.md) "Subtitles of a video").
**Upload** and drop take both: a `.ts` / `.js` becomes a plugin source named after the file (`Wobble Effect.ts` →
`wobble-effect`; a taken id is refused – *Replace…* that plugin instead), a shader file a shader asset; a code file is
at most 256 KB, and the API checks extension, content type and text. A click on a row opens it: where it is used, a
**read-only preview** (Monaco, loaded with the first preview – GLSL highlighted as C, WGSL as itself; `CodePreview`) and
its actions – **Open in Code** (a script: the Code tab opens with it), **Copy URL** (a shader: what a plugin loads with
`api.loadText(url)`), **Download**, **Replace…** (a file of the same kind: a script's new source; a shader's new version
at a new URL, the plugin sources that name it relinked) and **Delete** (refused while used – *Delete anyway* forces it).
How a plugin loads a shader: [plugins](plugins.md) "A shader file".

**The Library as the picker** (#164): every file field – a target's printed image, a node's file, a new node's file, the
new target's files, the environment's world and sky, an entry's picture – shows the file (a picture as a preview, every
file by its place) with **Library…** and **Upload…** (`FileField`). *Library…* opens the Library in place of the panel
as a picker (`LibraryPanel` with `pick`, `editor/src/lib/library-pick.ts`): only the files that fit the field, the scope
*All* (the open scene's files on top), the kind being picked first (a surface's reference image: all kinds); a click on
a file (or its **Pick**) picks it for that one field and returns, an upload that fits is picked at once, *cancel* or Esc
returns without one; the panel underneath keeps its values. ⤢ picks in the browser the same way. Selecting another
target or node closes it.

### Code

The experience's own code ([the decision](../agents/research/2026-10-29-code-in-the-editor.md), `panels/CodePanel.svelte`;
writing a plugin: [plugins](plugins.md)): the plugins stored for the experience and the ones the content declares (compiled by
the content build – opening one reads its files next to the compiled module, `files.json` naming them; Save keeps a copy).
A plugin is a folder of files (#352, 6.11.0): **one tab per file** under the picker, like Shadertoy's – `index.ts` first
(the entry: no close cross, no rename), the others after it – the editor's own `pill tab`s, as in a panel's head, each
file but the entry with the drawn close cross; a double-click (or F2, or the tab's menu – right click) renames one. The
close cross **deletes the file at once as its own saved change** (an instant delete must be
undoable): the stored files without it go to the API, so the editor's **Undo** (and History) brings it
back; the other files' unsaved edits stay edits; a file never saved just goes (asked first when it holds text). After an
undo or a revert the plugins follow like the draft (`plugins.afterRevert`: the list, the stage's copies, the open plugin
unless it holds edits). **+** (an icon button at the right edge, the shared context menu) adds a TypeScript file, a
fragment or vertex shader, a GLSL include or WGSL, or uploads files; a drop on the tabs adds files, a plugin's zip makes a new plugin (its id from the zip's folder). A Run's error
brings its file's tab forward and marks its line there. A plugin pushed from someone's folder (`osct plugin push`,
[plugins](plugins.md) "Your own folder") shows a strip *linked · ben's folder `aquarium`, pushed 2 min ago* with
**Unlink**; editing it here is allowed. The status line adds the files' count and the last bundle's size – above 256 KB
in red (`plugins.bundleSize`). The picker names
each by its name alone, the one with unsaved edits with an asterisk (*aquarium\**, #232: unchanged needs no mark, and
whether readers have the stored sources is the top bar's *draft only* / *live on …*); the open source is kept while
another tab shows (`plugins.code`), so a tab switch loses no edit.

- **The editor** is **Monaco** (loaded with the tab only – the reader and the other tabs carry nothing of it):
  TypeScript with the plugin type check's compiler options and declarations (`shared/plugins/type-check.ts`, #366 – the
  publish's and the `osct` CLI's) against `plugin-api.d.ts` (the module `osct-plugin-api`) and three's own types, so
  completion, hover documentation and type errors inline are the publish's; Tab indents,
  Ctrl+Enter runs, Ctrl+S saves; the colours follow the editor's day / night tokens. Every file of the open plugin is
  a model of its own (`file:///plugins/<id>/<name>`), so `./fluid` resolves and type-checks across the tabs and a
  shader import is a string. **Download** gives the plugin's folder as a zip (its files, `plugin-api.d.ts`,
  `shader-files.d.ts`, a `tsconfig.json`). **Run** bundles the files (`plugins/bundle.ts`: one file through sucrase,
  several through esbuild-wasm – its wasm loads with the first Run of a plugin with more than one file).
- **The saved sources are part of the live stage** (#269): every stage that starts – the workspace opens – gets each
  stored source the guard did not keep off by itself (#340, [The plugin guard](#the-plugin-guard), `plugins.autoLoad`):
  the text last run in this page if there is one, else the saved one, transpiled and installed one after the other –
  **before the first scene builds** (5.0.2: its nodes find what the code registers; every open waits for it), and each
  saved version is read once (`plugins.savedSource`, shared with the Logic view and the Log tab). A source stored under the id of a plugin the
  content declares wins over its compiled module (`keepPlugin`: the engine does not install that module over it).
  **Save** runs the saved text too. So the looks, components and node types of the experience's code are known to the pickers and the
  Inspector without a Run, on every visit. A line under the picker says what of the open plugin runs on the stage:
  *the saved version*, *edits not saved* (a Run), *failed* with the error – what ran before stays registered – or *not
  loaded*; another stored source that is not on the stage is named below it. A picker whose value no plugin registers
  says why instead of *unknown*: *loading the experience's code…*, *not loaded – reveal failed*, or *unknown – no plugin
  registers it*. **The way out of a hang**: a source whose module does not settle within 10 s stops the auto-load
  (the rest wait), and its mark stays in this browser (`osct-code-autoload:<experience>`), so the next open skips it and
  says so – fix it, then Run it by hand. Code that blocks the page (an endless loop) blocks the whole editor (#340); the
  mark is what gets the next open past it.
- **Run** tries the open text, saved or not: it transpiles the TypeScript in the browser (sucrase, types erased – no type check, that is the build's half);
  the stage imports the module and installs it in the stage's registry under the plugin's id (a second Run
  replaces the first) – in the editor's page, with the person's session ([The stage in the page](#the-stage-in-the-page-and-the-plugin-guard-340)) –,
  then builds the scene again: a material layer tints the video at once, a component shows under *add component* in
  the Inspector, a pass under *add pass*. Errors show under the editor and as a marker on their line (a transpile
  error, a plugin that imports a module – plugins import nothing, three.js is `api.three` – an invalid spec, an
  exception in `register`); the previous registration stays. The **log** under the editor has the plugins' lines from
  the stage, newest last: their `api.log` and their errors there (a build that failed, an error nothing caught); every
  Run starts it anew.
- **The saved files' verdict** (#366): when the tab opens, every stored plugin's saved files are type-checked with the
  publish's own check (`shared/plugins/type-check.ts`, in Monaco's worker), and a plugin again after each Save, a deleted
  file or an Undo that moved it (`plugins.checkSaved`, 300 ms later, so a run of saves is checked once). A plugin that would
  not publish is *(type errors)* in the picker and in the Library's scripts; for the open one a red line *will not publish –
  2 type errors in the saved files* and its first errors (file, line, message) show under the editor – a click opens the
  file's tab at the line. It is the saved state's verdict: Monaco's underlines are the open text's. A **known fault**
  (`shared/plugins/repairs.ts`) adds its name and **Repair** to the line – the same Repair as the publish overlay's
  (`plugins.repair`): only of the files it checked (saved again since, it checks them again instead), saved through the
  autosaver, the open plugin's other unsaved edits kept and given the repair too.
- **Save** stores the source (`/api/editor/experiences/{id}/plugins/{pid}`, a change recorded), **Delete** removes it –
  refused while the draft uses a type it registers (*used by entity castle – Delete anyway*). The Library lists the
  stored sources as its scripts and opens one here (**Open in Code**); a script file uploaded there is a source here.
- **A Run reaches no reader; Publish does**: the publish carries every saved source, type-checked and bundled in the
  browser as a Run bundles it, and the API puts it into the version (#78, [plugins](plugins.md) "Shipping it"). Unsaved
  edits stay behind; a source that does not build or type-check stops the publish with its file and line (#352, #366). A
  node whose component, node type, material, pass or look neither a compiled plugin nor a saved source provides is
  refused (409 `unknown-components`, `unknown-node-types`, `unknown-materials`, `unknown-passes`, `unknown-appearances`).

## Settings and new versions

- Settings (view, orbit, sky, desk, shake, origin, grid and snap, shading, the open tab, the widths, the sheet's height,
  the tree open or collapsed, the open sections) are stored per device. The session is not: it is the API's HttpOnly
  cookie ([who may use it](#who-may-use-it)).
- **A new version under an open tab** (#230): a deploy replaces the editor's code, but an open tab keeps running the old
  one until it reloads. The editor asks for `/editor/_app/version.json` every 5 minutes (SvelteKit's
  `version.pollInterval`, `editor/vite.config.ts`) and whenever the tab gets the focus or becomes visible; when the
  deployed version differs, a quiet bar says *A new version of the editor is ready* with **Reload** – at the foot of the
  window (it covers no tool), under the top bar on a phone, its buttons at the touch height. It **never reloads by
  itself**. With unsaved edits – a save still waiting, running, failed or held back, or the Code tab's source – it says *reloading now drops your unsaved edits* and offers **Reload after
  saving** (the page reloads as soon as nothing is left unsaved) and **Reload now**.
  The cross (*Later*) hides it; the next reload loads the new version anyway. A code file that fails to load – a lazy
  chunk such as Monaco after a deploy renamed it, or one a deploy still uploading has not delivered yet (#160) – shows the
  same bar, and the panel says what it could not load (until #230 the editor reloaded once on its own). The decision is
  `editor/src/lib/new-version.ts` (tested), the unsaved edits are collected by `unsaved.ts` (the autosaver and the Code
  tab register theirs), the failed loads by `stale-chunks.ts`, the bar is `NewVersionBar.svelte` in the layout. Locally the dev
  server never reports a new version (`updated` is off in dev); `vite preview` of a build does.

## UI rules

The rules are RULES #32 (the Scutoons dogma – `scutoons/agents/DESIGN.md` –, one control height, rows labelled in words, `<scrub-number>`, segmented
pills, icons, the sheet, the editor's token variant, help in the Info view, collapsible sections with a toggle) and
`agents/DESIGN.md` §9 (sections and toggles). What is the editor's own, in `editor/src/app.css` (not the reader's
design tokens):

- **Palette**: day (white, light greys, near-black text) and night (dark greys, white text), following the system,
  forced with `data-scheme` on `<html>`; no colour but the danger red; muted text at least 4.5:1 against its background.
- **Sizes**: `--control-height` 1.75rem with a mouse, 2.75rem (44 px) with a finger (`pointer: coarse`, #171; the top bar
  grows with it), square corners (`--control-radius: 0`), compact system type.
- **Focus**: one focus ring for every control (2px in the text colour – a field marks its focus by its border).
- **Numbers** are `ScrubNumber`: the whole field is the gesture – press and slide, **up or right raises, down or left
  lowers** the value, the two directions add up (the quadrant rule; Scutoons' fields should follow) – Shift ×10, Alt
  ×0.1, tap to type, ↑ ↓, Enter, Escape, the reset arrow inside the field. A comma or a dot is the decimal point (`1,5` is
  1.5), no exponent (`1e3` is refused) and no thousands separators; a behaviour rule's value is read the same way
  (`parseNumber` in `values.ts`). No native sliders and no native colour picker – the colour popover, in the top layer.
- **Choices and switches**: small enums as segmented pressed pills; every on / off – a row, a section's head, several
  items one below the other (*snap to*) – is the `Toggle` switch (`Toggle.svelte`, #241, #243): a track with a knob that
  slides right and fills the track while on, `role="switch"` with `aria-checked`, Space or Enter flips it, `disabled`
  dims it. The row's word is its label; it carries no *on* / *off* text (`words` adds a quiet value after the track where
  the value has words of its own, a variable's *false* / *true*). Measurements: `agents/DESIGN.md` §9.
- **Disabled** controls look it at a glance – dimmed, a not-allowed cursor, a select without its arrow – and say why in
  their help, never in a hint beside them.
- **Hover** styles only under `@media (hover: hover)`, so a finger's tap leaves no hover grey that looks pressed (#178;
  pressed and focus states stay unconditional, a test checks every stylesheet).
- **Icons** (Feather, `Icon.svelte`) only where a word makes no sense – step, replay, photo, close, the chain that links
  the scale axes – and in the tree, where type icons and the eye are every outliner's convention (Blender, Unity,
  Figma); each with a name and a tooltip.
- Brand UI (gold, serif) stays in the reader – the stage itself renders the reader's content unchanged. Texts are English
  (RULES #20).

## Where the code lives

| Piece | Where | Notes |
|---|---|---|
| The engine | `engine/src/` | `content/` (loader, accessors, `contentUrl`), `scene/` (`ArScene`, entities, trackers), `types/`, `utils/`; compiled by the app that imports it (`@engine/*`) |
| The reader's scene | `client/src/components/ar-bridges/ar/index.ts` | `createReaderScene()`: the engine with the 8th Wall tracker (`engine/src/scene/xr8-tracker.ts`), where its files are served, the dev flag and the reader's graphics options ([tracking](tracking.md) "What the app gives the engine") |
| The editor's stage | `editor/src/lib/stage/` | `stage.svelte.ts` (the workspace's `Stage`, in the page since #340), `stage-types.ts` (what the stage and the panels share), `plugin-run.ts` (Run's half: import and install), `stage-core.svelte.ts` (the stage itself: the simulation, owns the gizmo; gives the engine the dev flag and the device storage like the reader), `gizmo.ts` (TransformControls, hover), `mock-tracker.ts`, `mock-stage.ts` (+ `plywood.ts`, `linoleum.ts`, `oak.ts`, the desk tops' drawn looks), `preview.ts` (view, orbit, pan, sky, the desk's top, shake, origin, grid and snap, hidden targets; `viewSummary`), `stage-layout.ts`, `progress.ts` (the simulated progress), `event-log.ts` and `narrative.ts` (the scene's timeline, variables and tap buttons in the Inspector) |
| The demo's key model | `editor/tools/key-model.mjs` | the demo experience's animated key (`fixtures/demo/entries/key/key.glb`, 7 KB, one clip `rattle`) written as glTF binary by a Node script – no Blender; `node editor/tools/key-model.mjs` regenerates it, a test checks the committed file is the script's |
| Draft and session | `editor/src/lib/content.svelte.ts`, `session.svelte.ts`, `api.ts` | the draft through the engine's loader (`baseUrl` = the draft endpoint, `assetsBase` = the import's), the token for its requests |
| The API layer | `editor/src/lib/api.ts`, `storage.ts`; `shared/api/` | every call through one `request` (the session cookie and the CSRF token on writes – #207, a 401 that ends the session, the API's errors as `ApiError` with their details); the answers typed once with the MCP server (`shared/api/editor.ts`); `getExperience` reads an experience's tree once for the stage, the environment and the top bar and reads it again after any write to the experience (`fresh` for the experience page); `errorText` the one error line; the two-step confirmations through `confirmationStep` (`shared/api/errors.ts`); the settings in localStorage through `storage.ts` (`osct-…` keys, blocked storage tolerated) |
| Panels and controls | `editor/src/lib/panels/`, `components/`, `values.ts` | Tree, the Inspector (`EntityPanel` with `SceneView` and `EntryForm`; the tabs in `panel-tabs.ts`), Library, Code, Environment, Passes, the Log (`LogPanel`, its lines in `stage/log-entries.ts`) and the Variables (`StageVariables`) tabs (#337); `ScrubNumber`, `Segmented`, `Toggle`, `Section`, `Icon`, `FileField`, the toolbar's `ToolGroup` and `ToolMenu` (`GridSnapMenu`, `ViewMenu`); the floating panels `FloatingPanel` with `floats.ts` (placement, pure) and `floats.svelte.ts` (a workspace's set, the panels menu) (#308), the tabs' arrangement in `float-tabs.ts` (#318); the rows from the contract; the rule editor `BehaviourRules.svelte` with its logic in `behaviour-edit.ts` (a condition and a set value in `components/ExpressionField.svelte`), a scene's and the experience's rules in `LogicRules.svelte` with `logic-edit.svelte.ts` (their saves), the variables in `VariablesEditor.svelte` with `variables-edit.ts`; the Library's filters and picks in `library-pick.ts`, its scope, groups and sort in `library-scope.ts` (`AssetTile`, `AssetDetails`, #330), a tile's drag onto the tree and the rename rule in `library-drag.ts` / `library-drag.svelte.ts`, its code files in `library-code.ts` (`CodeFiles`, `CodePreview`), the new target's choices in `new-target.ts`; the tree's rows and their selection in `tree-rows.ts`, a selected entry's form in `EntryForm.svelte` (its logic in `entry-edit.ts`, its words outside the form in `entry-view.ts`), the scene section's in `scene-view.ts` (#227); the Logic panel `LogicPanel.svelte` (#239, #334) with its canvas `LogicCanvas.svelte` / `LogicBox.svelte` (`@xyflow/svelte`, lazy) and the pure logic model in `lib/logic/` (`project.ts`, `navigation.ts`, `flow.ts`, `layout.ts`, the ops in `apply.ts`, what fits in `palette.ts`), its menu `LogicMenu.svelte`, the Library's `LibraryNodes.svelte` and their drag in `logic-drag.svelte.ts` |
| The experience's texts and search | `editor/src/lib/ExperienceSearch.svelte`, `experience-search.ts`, `ExperienceTexts.svelte`, `experience-texts.ts`, `panels/ExperiencePanel.svelte`, `panels/NewEntryForm.svelte`, `entries.svelte.ts` | [Texts](#texts-entries-and-the-experience), [The experience search](#the-experience-search), [Inspector: the experience](#inspector-the-experience) |
| The Code tab's plugins | `editor/src/lib/plugins.svelte.ts`, `plugins/compile.ts`, `stage/plugin-run.ts` | the stored sources, Run (transpile with sucrase in the page; import and `installPlugin` on the stage, rebuild), the plugins' log; `plugin-guard.ts`, `plugin-guard.svelte.ts`, `components/PluginGuardPrompt.svelte` – the prompt before others' code (#340) |
| The Code tab's editor | `editor/src/lib/plugins/monaco.ts`, `code-editor.ts`, `plugin-api.d.ts`; `editor/tools/plugin-api/` | Monaco (a lazy chunk, its workers bundled by Vite), the keys, theme and download; `plugin-api.d.ts` generated from `engine/src/scene/plugins.ts` by `npm run plugin-api` (the build runs it; Checks fails when the checked-in file differs) |
| Routes | `editor/src/routes/` | `(app)/` – the editor behind its sign-in gate (`+layout.svelte`): `+page` (sign-in, experiences, import), `[experience]/`, `[experience]/[scene]/`, `[experience]/landing/` (#356), `admin/` |
| The landing workspace | `editor/src/lib/LandingStage.svelte`, `landing-draft.ts`, `landing-pick.ts`, `landing-edit.ts`, `panels/LandingSection.svelte`, `panels/LandingTexts.svelte`, `panels/LandingShop.svelte`; `ui/landing/`, `ui/brand/` | [The landing workspace](#the-landing-workspace-356); the piece is the reader's (`@ui/…`, an alias like `@engine/…`); the dev server serves the reader's `public/assets/ui/` and `assets/deps/` so its pictures and QR library load as on an instance |
| The API | `server/api/src/Experiences.php`, `ContentVersion.php`, `ContentStore.php`, `Editor.php`, `Plugins.php`, `ExperienceTexts.php` | [server](server.md) "Editor data", "Plugin sources", "Texts" |
| Book layout import | `scripts/layout/extract-layout.py` | sheets and printed geometry from the designed PDFs |

Stack (#157): **SvelteKit 3** with adapter-static 4 (a single-page app, `index.html` the fallback, base path
`/editor`), Svelte 5, Vite 8, TypeScript 6, Vitest 5; Node 22.17 or later. SvelteKit's configuration is in
`editor/vite.config.ts` (`sveltekit({...})` – there is no `svelte.config.js`). `src/lib` is imported as `#lib/…` with
the file's extension (`#lib/api.js`, `#lib/TopBar.svelte` – `imports` in `editor/package.json`); `@engine/…` and
`@shared/…` (and `@ui/…`, #356) are Vite aliases plus `paths` in `editor/tsconfig.json` (which extends `$app/tsconfig`), because the
engine's own files import `@shared/…` too. Links and static files go through `resolve()` and `asset()` of
`$app/paths`, never a hand-built base path.

Tests: the engine's next to its code (`engine/src/**/__tests__`, run by the reader's vitest), the editor's tests
(`editor/src/**/__tests__`, `npm test` in editor/), the API test (`server/tests/api-test.php`, the editor flow
included). CI builds and checks the editor (`checks.yml`, job *Editor*); the image builds it next to the reader
(`Dockerfile`), Apache sends `/editor/*` to its `index.html` (`client/public/.htaccess`).

## Limits of this step

- Entities as node trees, files from the library (uploaded in the editor) or the content, targets with their printed
  image and placement, the entries' texts and the experience's. Renditions and transcoding stay with the
  content build. A target made in the editor tracks in the reader after a publish: the 8th Wall engine makes its
  image-target data from the printed image at runtime (`engine/src/scene/xr8.ts`), nothing has to be compiled. Events
  between nodes and pages are the plugin API's (`api.events`, since 1.1) and the `behaviour` component's; the experience's own
  code is the Code tab.
- One page format and the `book` layout template; the templates of the concept (`sheet`, `cover`, `sleeve`, `wall`)
  come with the content (issues #60, #61).
- The plugin API ([plugins](plugins.md)) has components, material layers, materials, procedural textures, passes, node
  types, parameter labels, text files, feedback buffers, events, variables in scopes, the progress and the scene, and
  rules without code are the `behaviour` component (#88); declared variables (with a type, a default and a write list)
  and bubbling event scopes come when a work needs them. The content build compiles the content source's plugins
  locally or in CI; the Code tab's go with the publish as the browser transpiled them – no type check (#78, #266).
- What the stage cannot simulate of a reader's game: consulted entries (no entry view), a reader's stored progress
  (the stage's progress lives while the workspace is open – leaving to the scene list starts a new game), two
  scenes on one stage (the mock tracker reports the current scene's targets only; a `stage` variable survives the
  switch, a `scene` variable does not), the reader's UI around the scene.
- The pass registry (`engine/src/scene/post/`) is what `api.registerPass` calls: `registerPass` with the plugin as
  owner, and `unregisterPassesOf` on uninstall. The content names the built-in passes and, since schema 2.21, a pass
  a plugin of the experience recorded (#216); a pass of a Code tab source goes with the publish, which carries the source
  (#78). *Make it code* for a built-in
  pass is not built.
- The bunny store against the real zone and MariaDB against the new tables are
  untested (SQLite and a storage double in the API test).
