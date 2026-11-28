# Claude handoff for OSCT sound epic #373

28 November 2026, Europe/Berlin. Tilman parked Codex development until Thursday, 3 December, to conserve allowance. The Codex heartbeat is paused. Claude can pick up the work when Tilman starts a Claude session. Local authoring at localhost:5175 has a user draft. Use isolated fixtures. Keep one writer per checkout and fetch the remote feature branches first.

Start the integration checkout at `feature/373-mix-playback-integration`. Read `agents/373-mix-playback-integration.md` **on that branch** for verified routing, visit and audio timing evidence. This file is on the handoff branch `feature/373-sound-lap2`. In a fresh clone, read it with `git show origin/feature/373-sound-lap2:agents/373-claude-handoff.md`. Run `git fetch origin` and verify each worktree with `git status -sb` and `git rev-parse HEAD`. Several lanes contain selected ports from divergent histories. Integrate the named changes on the combined branch after checking what it already contains.

## First assignments

| Ticket and branch | Last result | Claude's first action |
| --- | --- | --- |
| #430 `feature/430-library-instruments` e6d978c0 | Authenticated save, reopen and two independent placements passed. Real audio showed separate pitch. 1,293 editor, 1,360 reader and 17 MCP tests passed. Browser proof precedes two ES2021 substitutions. | Retain this evidence for the shared build review. “Nested sampler” is a test graph. |
| #431 `feature/431-library-presets` e44f6646 | Implements normal preset selection, rules and links. Checkpoint adds reserved port and stale projection cleanup after 331355cc. SQLite, type checks and 40 focused tests passed during development. Full editor 1,289/1,293 and reader 1,358/1,361. UI proof stopped at Library selection. | Fix reader behaviour grammar expectations and SceneSound mocks, investigate Logic editor mock, add-menu expectation and generated plugin API. Rerun the normal picker, control, rule, A→B→own, independent placements, and MariaDB. |
| #432 `feature/432-instrument-publish` e353bb6b | Untested WIP. All twelve PHP/SQL files are committed. Implements first draft of locked closure, revision-checked publication and staged digest verification. Based on an early #431 interface. | Reconcile with #431 and #459, wire editor compile/receipt, cold reader, frozen media and editable export/import. Exercise concurrent edit/publish, old edition, SQLite and MariaDB rollback and transfer into an empty experience. Connect managed delivery with #387. |
| #433 `feature/433-sama-instruments` 7eb26984 | Six synth voices and eight named presets. 224 effective values and eight seeded dry renders matched the pinned donor. Sustained wind checked. | Use #431, #432 and #450 at the pins below. Verify compound trigger delivery at the same frame in two placements, cancellation, nonempty LFO routes, separate ringing FX tails, wet PCM and cold publication. |
| #459 `feature/459-sama-factory` 68400203 | Factory 1.1.0 has 15 code providers, one sama instrument, eight presets and visible Mandy Mozart credit. First normal Library placement saved. Earlier package checks 20/20, SQLite install/update 8/8, protection/clone 7/7. Two of 13 stereo FX comparisons differed by one 128-frame block on the second return, max 0.036 dB. | Resume the interrupted second placement, independent edit and FX clone from the normal Library. Fix or isolate the Inspector-focus selector, rerun final-revision suites, both databases and reverse references. Preserve the v1.0 package. |
| #434/#435/#446 `feature/373-mix-playback-integration` a60009c6 at handback | Combined reader typecheck and 1,412 reader tests passed on product merge 9fadae8b. #435 and #446 were clean at start commit 1ff75199. Full Mix and Output UI are still open. | #435 builds the shared Mix entry with scene/experience routing and live meters. #446 uses that entry for Output, one Master and the actual Headphones setting. Check routed duck and stereo meter lifetime. See integration log for suite results, source pins and later handoff-only commits. |

![Reopened test instrument placements with independent settings](reference/373-handoff/independent-placements-reopened.png)

#430 local browser proof. Two placements of the same Library test instrument retained individual settings after reopening.

![Versioned factory instrument and its author visible in the Library](reference/373-handoff/factory-instrument-library.png)

#459 local browser proof. The Library displays the factory item and Mandy Mozart credit. The second placement and clone checks were interrupted.

## Listener and release gates

1. Listener audio leads. Keep clean output, beat and phase through scene/editor stalls, and A→B→A visit ownership. Start with #429 and #449–451. #450 `12e657f2` has standalone sample-frame evidence. Multi-leaf all-or-none timing/cancellation and #451 visual snapshots remain open. Reader 3D follows. Pixi/XYFlow stays in proposal.
2. #452's capped recheck on `02ed8c8a` still reproduced a stale in-flight sidecar on close/replace/reopen. Retain the reproducer and resolve it at the integrated gate. Cover waveform, thumbnails and slow-orbit 3D preview. [Review finding](https://github.com/mandymozart/osct/issues/452#issuecomment-7240500320)
3. Keep the existing OSCT sampler as the only sampler. Include sama code voices, FX and eight presets in the factory bundle. Every factory item and the bundle display **Mandy Mozart**. Preserve provenance. Tokyo is the first supported reader. Keep server media processing and the browser fallback. [Factory scope](https://github.com/mandymozart/osct/issues/459#issuecomment-7240722589)
4. One independent plan and one independent build review per stage, each with at most one focused recheck. The Library/sama plan passed its focused recheck. The next gate is **one combined build review** on the exact integrated commit. Post numbered findings together and captioned screenshots of confirmed features in the review. Keep scoped issue/board tracking and record separate worker runtime, stage time through acceptance and usage by ticket/model/role. [Approved plan](https://github.com/mandymozart/osct/issues/373#issuecomment-7240386954) · [Controlling technical amendment](https://github.com/mandymozart/osct/issues/373#issuecomment-7240367427)
5. #387 comes last. Reconcile remaining epic children into the same candidate. Use the existing printed-target S22 and iPhone Safari handoff on the release revision and a handset-reachable build. Report actual audio unlock, spatial output/width, loss/reacquisition, headphone switch, duck and continuity. Rehearse authored-content migration on a fresh staging copy, verify backup/restore, idempotence and both DBs. Then perform the coordinated migration and staging deploy under OSCT rules and verify version, workflows and cold editor/reader. The previous staging observation was 6.24.2. [Hardware handoff](https://github.com/mandymozart/osct/issues/387#issuecomment-7240681550) · [Release gate](https://github.com/mandymozart/osct/issues/387)

## Evidence and bookkeeping

Local worker artefacts are under `%LOCALAPPDATA%/osct-workflow` (430-proof, 431-proof, 459-library, 459-fx-final, 373-finish). Never copy authentication logs or private staging backups into Git. Prior mixed Codex session 01a21993 has existing cost entries under agents#33 reconciliation. Preserve them. Dedicated round receipts below were read back from the tracker. Durations are transcript turn start through completion; stage acceptance remains open. Prices are estimated list USD.

| Ticket | Session | Turn start and finish UTC | Duration | Receipt | USD |
| --- | --- | --- | --- | --- | --- |
| #430 | 01a22269 | 13:47:38 – 14:24:51 | 37:13 | b3ca0c5aca336deeeefb44ba72195ed46d34ec58 | 4.3405 |
| #431 | 01a2227e | 14:10:58 – 14:35:10 | 24:11 | d99e031df42f67ff47d305e07db0f5f20b843ceb | 2.3034 |
| #432 | 01a2228b | 14:25:07 – 14:33:58 | 08:50 | e9dbf6d16a04ecaca3048edc228b3d41b4d5ba23 | 0.9461 |
| #433 | 01a2226a | 13:48:39 – 14:10:46 | 22:06 | ecafbeb9d994070aa9d9f188d0a7615c56e3a589 | 1.9053 |
| #459 | 01a2226a | 13:49:24 – 14:34:22 | 44:57 | 0a7c08f337265c121fdd34b28ce646752dec819b | 5.3867 |
