# Review of #401–#404 for #373

Reviewed independently on 26 November at `4654e7f3`. The four original changes are `8ab86b13`, `1dcf903c`, `7d7d1888` and `bd7bf90f`. Findings below concern behavior still present at the reviewed revision.

### P1 · #402 · A published book can omit a sound module its reader requires

The publish check builds its list of provided types with `Editor::recorded`, then checks components, node types, materials, passes and looks. It omits sound module types. A sampler on a node, scene or experience can therefore name a plugin the publish request omitted. A clean reader validates sound modules before running plugin code and rejects an unknown type. A related mismatch occurs when a saved source renames a sound type and an older set of registrations accompanies the publish. The server's name comparison ignores sound types and accepts the stale Interface.

**Checked locally.** Called the actual PHP helpers with a single declared sound type. `recorded` omitted the sound category. `sameTypes` returned true for declared `oldName` and a source registering `newName`. Traced the publish and reader guards in source. No publish request was sent.

**Acceptance.** A disposable book with one custom sampler opens in a clean reader when its matching compiled plugin is included. Omitting the plugin or sending stale registrations fails before a version is produced. Exercise node, scene and experience instances. [Publish check](../../server/api/src/Experiences.php) · [Recorded types](../../server/api/src/Editor.php) · [Reader guard](../../shared/guards/game-config.ts) · [Module validation](../../shared/types/sound.ts)

### P2 · #402 · A valid registration can disappear from the draft’s plugin inventory

A sound plugin may pass a string constant as the type to `registerSoundModule`. The engine and build use the resolved string. The API derives both its pending sound-type list and its in-use check by scanning source text for a quoted first argument. Calling the PHP helper with a constant produced an empty list. For a draft awaiting its first recorded Interface this can block reopening. It can also make an in-use plugin appear unused in the Library. This affects editable project plugins even when the factory uses literals.

**Acceptance.** Save a plugin whose type is a constant. Verify the draft opens after reload and the Library reports the referencing card. Preserve that identity through ZIP transfer, re-registration and removal of the final use. Use a registration record that matches the saved source revision. [Source scanner and use check](../../server/api/src/Plugins.php) · [Editor load](../../editor/src/lib/content.svelte.ts)

### P2 · #403 · Clearing a blank entity canvas can move the author up a level

With Follow on, a blank-pane right-click clears the workspace selection before opening Add. Except at the experience level, that clear selects the scene. The navigation effect then takes an entity view back to the scene. A pin captured in the entity view can be applied to the scene layout. A plain click on the blank entity canvas can also move the breadcrumb. The #403 test calls the blank handler twice but does not mount the following Logic panel. The navigation test explicitly expects the entity → scene transition for this selection.

**Acceptance.** In Follow mode select a child, enter its entity Logic view, then click and right-click blank space. Confirm the breadcrumb stays put and the add action uses the displayed level and pointer coordinates after saving and reopening. Capture the canvas context for the operation and decouple clearing highlights from navigation. [Pane handlers](../../editor/src/lib/panels/LogicCanvas.svelte) · [Panel](../../editor/src/lib/panels/LogicPanel.svelte) · [Navigation test](../../editor/src/lib/logic/__tests__/navigation.test.ts)

### P2 · #401 and #404 · Replacing an uploaded file leaves standalone samplers on the old version

The picker saves a valid versioned Library URL. Library **Replace** creates a new URL and promises to update its uses. The relinker traverses target, entity and entry JSON, and two environment fields. It skips samplers stored in scene and experience Logic. The Claw node and a standalone card can consequently use different versions of the same asset after one Library replacement.

**Checked locally.** Seeded an in-memory SQLite database with a scene sampler and an experience sampler pointing to the same v1 URL. Called the real PHP relinker with v1 and v2. It returned zero. Both sampler sources still named v1. This concerns replacing the shared Library asset. Selecting a different file directly on the Claw follows a different path.

**Acceptance.** After Library Replace, verify the new version in an existing Claw, a standalone scene sampler and an experience sampler, including legacy `values.sample`. Check reload, reader export, Library usage counts and change history. [Picker persistence](../../editor/src/lib/panels/EntityPanel.svelte) · [Library replace and relink](../../server/api/src/Assets.php)

## Scope and evidence

- **#401.** Its original commit supplied the standalone card and Page cable. The epic’s #402 report explicitly superseded the extra fixture card with the existing Claw. The fixture and its README now agree. A standalone sampler remains a supported authoring path covered by the relink finding.
- **#402.** Inspected staged registration, replacement by the same owner, cleanup, recorded specs, TypeScript declarations, ZIP transfer path, draft load, publish and strict reader validation. The existing engine test exercises install, conflicting owner, re-registration and uninstall on newly created graphs.
- **#403.** Inspected pane coordinates, selection, Follow navigation and position persistence. The reported prior browser test started from a selected Claw in a scene. The deeper entity-level interaction still needs a browser regression.
- **#404.** Inspected the picker, upload auto-selection, node and standalone persistence, runtime source precedence and the Library replace path. The plugin sampler reads its explicit source first and falls back to an older saved sample field.

Verification here used source inspection and focused PHP probes on local synthetic data. The earlier suite results and browser reports on [#373](https://github.com/mandymozart/osct/issues/373) are historical. This review did not rerun the full suites, transfer a live book, audition playback, or test a printed page. Schedule the missing-plugin and replacement regressions with the factory bundle work before rollout. [#387](https://github.com/mandymozart/osct/issues/387)
