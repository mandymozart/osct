# #373 Mix and playback integration ledger

Initial checkpoint on November 28, 2026. Local branch `feature/373-mix-playback-integration` started at `344be134`. Refreshed `origin/develop` at `5e41b70b` is ancestral (0 remote-only / 110 local commits). The OSCT project board already has #373 in progress. The release coordinator owns the final shared migration and staging gate.

## Candidate disposition

| Issue | Candidate and evidence | Integration decision or next gate |
| --- | --- | --- |
| #419–#422, #459 | Inactive factory manifest, installer and protection each passed independent reviews at `f3d0d503`, `2af14ad1`, `cf0c95d9`. #422 has no candidate in the inspected refs. | Release coordinator owns factory activation/expansion and donor assets. #387 proof already carries the first three. |
| #387 | `4605db9a` fixtures → `27f5710e` candidate → `a9206b4a` dry run → `0b39b074` disposable apply → `3628c90e` historical reader → `07b15a82` release path → `22da8e82` frozen reader. | Held for migration/release path and factory alignment. Exact cumulative tip is a clean textual merge against the start. Rehearsal, rollback, Tokyo devices, and shared migration have separate evidence. |
| #409, #449 | Recorded audio-clock method and prior cold-reader output measurements. First hit sometimes attenuates at the shared compressor. | Compare listener output on the combined graph and final limiter. |
| #424–#427 | Accepted spatial stack `03452dc9` → `6d55d88d` → `92abb953` → `7bd1960e`. [Final local PCM PASS](https://github.com/mandymozart/osct/issues/427#issuecomment-7238496588). | Integrate the accepted cumulative spatial changes. Recheck against the combined reader/editor lifecycle. Physical listen remains separate. |
| #428/#439 | [Shared focused plan PASS](https://github.com/mandymozart/osct/issues/428#issuecomment-7223223954). No implemented branch identified. | Requires accepted #429 ownership and the real cold gesture, fallback and final-mix fixture. |
| #429 | `6722cc57`; [focused recheck findings](https://github.com/mandymozart/osct/issues/429#issuecomment-7223366609). Active worker `01a2226a`. | Pending in-flight plugin generation fencing, same-visit reattachment state, and reentrant tracking retirement. Verify on the exact successor before #450. |
| #430–#433 | #430 worktree starts at `344be134`, #433 donor scope includes eight presets. | Release coordinator owns instruments, presets, publication/export and donor port. |
| #434 | `8663ba35`; resolver, 16 offline cases and render-time stereo peaks. [Peak checkpoint](https://github.com/mandymozart/osct/issues/434#issuecomment-7236442995). Active worker `01a22060`. | Final limiter, persistent identities, shared ownership and teardown gates. Keep preview/worktree with current owner. |
| #435 | Full Mix, no prior GitHub handoff or existing branch found at intake. | Dispatch after #434 and the required dynamics/playback contracts. Actual graph editing, scoped routing, detach and held peaks. |
| #436 | `cdae4c78` tested API/MCP candidate with diagnostic fix. | Exact independent follow-up verdict pending in the inspected records. |
| #437 | `b3f74a29`; [two-route FLAC/WAV browser PASS](https://github.com/mandymozart/osct/issues/437#issuecomment-7233917358). | Needs acceptance/suite readback and rebinding with #438/audio lifetime. |
| #438 | Consumer path `c458199f` passed 57 focused cases. Test-only `14a2ec0f` demonstrates 20 failing deferred sampler cases. | Pending sampler convergence with #437 and #450. Keep failing tests out of the accepted integration tip until the implementation is ready. |
| #440 | `881f22d7` cold project-provider and envelope/VCA measurements. | Audio-rate LFO contract blocker remains pending #450 integration. |
| #441 | `2573070a` passed cold convolver PCM and asset-IR checks. | Scene sound resolver overlap. Align published providers with combined lifecycle and factory manifest owner. |
| #442 | `1b859a63` cold witnessed video follower and registered-insert PCM. | #434 owns the final shared output integration. Preserve selected placement and separate legacy RMS. |
| #443 | `ec550f82` local synchronous haptic/validation slice, plan recheck PASS. | Cold reader gesture proof depends on #428 and #429. |
| #444/#445 | Plan recheck PASS. `6d978350` merged; route ID, depth, phase and offset persisted (schema 7.0, TS + PHP guards), engine applies them at control and audio rate (tests), knob ring edits depth, bundle survives reload (harness 5195, screenshots `osct-shots/444-445`). | Cold reader timing proof (publish → clean reader, stems vs. reference) and Inspector route arcs are pending. |
| #446 | No prior GitHub handoff or existing branch found at intake. | Dispatch after #435, #434 Master, #442 ceiling and spatial Headphones contract. |
| #447/#448 | Closed as proposal material. | Outside the implementation queue. |
| #450 | `177293cd`; [focused recheck](https://github.com/mandymozart/osct/issues/450#issuecomment-7221866211) resolved three findings. | After #429, dispatch only if no incumbent. Frame 3073 onset must be readable at frame 3200 before frame 3584 delivery, with no duplicate and no cancelled readback. |
| #451 | [Amended visual handoff](https://github.com/mandymozart/osct/issues/451#issuecomment-7220343942) has no implementation candidate in the inspected refs. | Dispatch after #450 onset contract and accepted #429 visits. First actual draw correlation and audio continuity remain open. |
| #452 | `4d4cbaca` has a browser-tested Library preview candidate and an independent plan PASS. | Build review still needs evidence. Preserve its local preview. |
| #453–#457 | Already in the base. [Final independent #457 PASS](https://github.com/mandymozart/osct/issues/457). | Preserve Stick visibility, authored/live behavior and Logic continuity during conflict resolution. |
| #458 | `e717710e` directly based on `344be134`. Active owner. | Preserve its worktree and preview. Reconcile implementation with spatial stack after exact handoff. |

## Initial Git ancestry and overlap

Left/right counts are relative to the starting branch. Overlap counts are shared changed paths since the listed merge base. Conflict locations are from an uncommitted `git merge-tree` simulation. A clean text merge does not exercise runtime contracts. Ancestor entries identify other tips in this table.

| Candidate | Merge base | Left / right | Candidate ancestors | Shared paths | Text conflicts |
| --- | --- | ---: | --- | ---: | --- |
| `4605db9a` | `a119cdab` | 10 / 7 | `cf0c95d9` | 1 | — |
| `a9206b4a` | `a119cdab` | 10 / 12 | `4605db9a`, `27f5710e`, `cf0c95d9` | 1 | — |
| `27f5710e` | `a119cdab` | 10 / 10 | `4605db9a`, `cf0c95d9` | 1 | — |
| `22da8e82` | `a119cdab` | 10 / 19 | `4605db9a`, `a9206b4a`, `27f5710e`, `0b39b074`, `3628c90e`, `07b15a82`, `cf0c95d9` | 1 | — |
| `0b39b074` | `a119cdab` | 10 / 14 | `4605db9a`, `a9206b4a`, `27f5710e`, `cf0c95d9` | 1 | — |
| `3628c90e` | `a119cdab` | 10 / 16 | `4605db9a`, `a9206b4a`, `27f5710e`, `0b39b074`, `cf0c95d9` | 1 | — |
| `07b15a82` | `a119cdab` | 10 / 17 | `4605db9a`, `a9206b4a`, `27f5710e`, `0b39b074`, `3628c90e`, `cf0c95d9` | 1 | — |
| `cf0c95d9` | `a119cdab` | 10 / 5 | — | 1 | — |
| `03452dc9` | `c939fefa` | 9 / 1 | — | 5 | `docs/CHANGELOG.md`, `engine/src/scene/__tests__/scene-sound.test.ts`, `engine/src/scene/ar-scene.ts`, `engine/src/scene/scene-sound.ts` |
| `6d55d88d` | `c939fefa` | 9 / 6 | `03452dc9` | 5 | `docs/CHANGELOG.md`, `engine/src/scene/__tests__/scene-sound.test.ts`, `engine/src/scene/ar-scene.ts`, `engine/src/scene/scene-sound.ts` |
| `92abb953` | `c939fefa` | 9 / 8 | `03452dc9`, `6d55d88d` | 5 | `docs/CHANGELOG.md`, `engine/src/scene/__tests__/scene-sound.test.ts`, `engine/src/scene/ar-scene.ts`, `engine/src/scene/scene-sound.ts` |
| `7bd1960e` | `c939fefa` | 9 / 14 | `03452dc9`, `6d55d88d`, `92abb953` | 5 | `docs/CHANGELOG.md`, `engine/src/scene/__tests__/scene-sound.test.ts`, `engine/src/scene/ar-scene.ts`, `engine/src/scene/scene-sound.ts` |
| `6722cc57` | `a119cdab` | 10 / 2 | — | 1 | `engine/src/scene/ar-scene.ts` |
| `8663ba35` | `c939fefa` | 9 / 3 | — | 3 | `engine/src/audio/__tests__/sound.test.ts`, `engine/src/scene/scene-sound.ts` |
| `cdae4c78` | `a119cdab` | 10 / 3 | — | 1 | `docs/CHANGELOG.md` |
| `b3f74a29` | `a119cdab` | 10 / 6 | — | 4 | `editor/src/lib/panels/EntityPanel.svelte`, `engine/src/audio/__tests__/sound.test.ts`, `engine/src/scene/scene-sound.ts` |
| `c458199f` | `a119cdab` | 10 / 4 | — | 2 | `engine/src/scene/ar-scene.ts` |
| `14a2ec0f` | `a119cdab` | 10 / 5 | `c458199f` | 2 | `engine/src/scene/ar-scene.ts` |
| `881f22d7` | `a119cdab` | 10 / 3 | — | 1 | — |
| `2573070a` | `a119cdab` | 10 / 7 | — | 2 | `engine/src/scene/scene-sound.ts` |
| `1b859a63` | `a119cdab` | 10 / 5 | — | 4 | `editor/src/lib/panels/EntityPanel.svelte`, `editor/src/lib/panels/SoundModuleFields.svelte`, `engine/src/scene/scene-sound.ts` |
| `ec550f82` | `a119cdab` | 10 / 1 | — | 0 | — |
| `6d978350` | `a119cdab` | 10 / 3 | — | 3 | `editor/src/lib/panels/LogicPanel.svelte` |
| `177293cd` | `a119cdab` | 10 / 2 | — | 2 | `engine/src/scene/scene-sound.ts` |
| `4d4cbaca` | `c939fefa` | 9 / 1 | — | 0 | — |
| `e717710e` | `344be134` | 0 / 1 | — | 0 | — |

Scene sound is the primary cross-stage seam. The spatial stack and #429 also overlap in AR lifecycle. #437 and #442 both touch the Entity Inspector. #445 overlaps the accepted Logic and Stick work. Integrate successive verified contracts, then exercise owner lifetime, provider resolution, routing and PCM on the combined revision.

## Round handoffs


### Round 1 candidate

Integrated the reviewed #424–#427 chain through `7bd1960e`. The merge preserves the live Sound Lab graph edits and adds the spatial renderer hook, pose lookup and proof harness. The combined reader fixture build, TypeScript and all 1,362 reader/engine tests (135 files) passed. Svelte check reported zero errors and warnings. The original Claw PCM evidence remains attached to its reviewed revision.

The #434 worker returned `2c5e8ce6` after 31 focused tests and client type-check. Its [handoff](https://github.com/mandymozart/osct/issues/434#issuecomment-7240261349) confirms that the ready #442 stereo limiter must be provisioned before any graph acquires the shared output. Final PCM and genuine #429 owner turnover are open. #429 remains active. #452 independent reviewer `01a22269-8255` is active. #458 also contains the spatial adapter and renderer with additional distance controls. It will need an explicit reconciliation of shared files with the deeper #425–#427 renderer lineage when the protected owner hands back.

Round 1 live receipt for project osct, ticket #373, worker session 01a22269. One entry added in one unit, all priced, $0.8978 estimated list. The note records the ancestry, conflict and ownership audit, spatial integration at c436790e and its checks, and the limiter/lifetime gates.
### Round 2 candidate

- Dynamics insert `df7e9118` preserves spatial returns on named inlets and exposes the generated plugin declaration to the reader's TypeScript fixture check. Bus and Master ownership `2f1088f4` preserves both paths together.
- `8d2d5f70` supplies #442's shared, stereo-linked limiter at audio unlock, with one preparation per context, the initial authored ceiling and the native compressor fallback when worklets cannot load. TypeScript and 42 focused tests passed. The combined graph needs native PCM verification.
- `a817f787` combines #429's lifecycle fixes at `049232db` with spatial routing. TypeScript and 1,392 tests passed. The dedicated reader browser run verified zero stale plugin registrations, persistent visibility across the same visit and a single loss-driven redirect. Its optical and integrated sustained-audio proof remain open. The [#429 handoff](https://github.com/mandymozart/osct/issues/429#issuecomment-7240345193) includes the worker receipt.
- `e41652cf` adds the #438 direct consumer slice at `c458199f`. TypeScript and 63 focused tests passed. The deferred sampler failures and real compound audio-frame activation remain open.
- #452 received two independent build findings at `4d4cbaca`: stale sidecar bytes on a warm reopen and a leaking object URL after failed texture decode. Keep its assigned correction and one focused recheck open.
- #450 assignment is clear to dispatch from the combined revision. The existing `177293cd` worktree is clean and reserved as evidence. The [cross-ticket plan PASS](https://github.com/mandymozart/osct/issues/373#issuecomment-7240386954) also establishes the compound ingress/atomic render-owner contract. Treat this separately from the first existing standalone onset fix. Publish distinct claim and acceptance evidence for each.

### #450 integration build dispatch record

Definition `osct-sound-workflow/sound-implementation-through-independent-pass@1`. Item `osct-sound-stage/audio-clock-combined-followup`, scope #450's dedicated local candidate on `e41652cf`, prior candidate `177293cd`, linked issues #373, #429, #438, #449, #450 and #451. Start at dedicated dispatch. The existing integrated playback gate owns the acceptance clock and closes it at its published decision. Forecast 2,000,000 inclusive input tokens across this dedicated builder and the applicable bounded review of its exact candidate, including retries within the scope. No approved token cap recorded. Requested included credits. Verify the actual funding route from the launch/provider evidence. Preserve the prior #450 stage review and focused recheck.
### Dispatch and outstanding contracts

#450 worker `01a22279-2682-7571-a819-0928743c57c3` owns `C:/Development/osct/osct-450-audio-clock-integration`, separate from the checked-in historical candidate. The forecast, item and dispatch timing were stored and replayed (3/3 records; no build verdict). See the [published #373 checkpoint](https://github.com/mandymozart/osct/issues/373#issuecomment-7240412133) for its claim and combined status.

Round 2 live receipt for project osct, #373, worker session 01a22269. One cumulative priced entry was updated, with zero added or stale entries removed, for $2.1539 estimated list. Its factual note covers the dynamics, Master, limiter, reader visit and direct consumer checkpoints above and the #450 dispatch. Attempt `01a22269-f6db-7780-9eb9-91c8a2a29fc1`, OpenAI Codex. Funding and actual charge are unknown. Cost guidance `52d9641`.

- **Persisted routes:** `SceneSound` wires the runtime scope, but production hosts do not supply `SoundOptions.busIdentities` or `busSends`. The only callers populating them are focused fixtures. `SoundData` currently has no authored bus identity or send fields. Before full Mix, coordinate the local authored contract and schema reservation with #387. The fixed test is the same-label/same-local-key case in the [passed #434 amendment](https://github.com/mandymozart/osct/issues/434#issuecomment-7231912075), including namesake recreation refusal and explicit repair through publish.
- **Native PCM:** an adapted local copy of the existing #434 harness builds successfully. It uses the same prepared Master limiter and measures a −12 dB ceiling, opposite-polarity stereo, a transient between reads, signal detachment, digital silence and held reset. The byte-identical #442 worklet passed the pure detector reference at −6 dB (0.501187 amplitude in both overload directions, quiet-channel recovery 0.816497 / 0.932493 / 0.975166, coherent 0.35 + 0.35 sum limited once). This is a reference calculation. Browser PCM and the routed duck remain open. The browser slot request is logged on #373.
- **#435 dispatch conditions:** Confirm the real identity/send contract, #434 opening/closing and Master/duck PCM, and a single live graph reference for Logic and Mix before issuing the full editor packet. Use one path for autosave and one active meter poller owned by visible Mix. Treat held peaks independently from authored fader values.
- **#446 dispatch conditions:** Start after #435 and the #434 Master contract and use the accepted spatial Headphones setting once #458 reconciles or the already-measured setting is expressly admitted. Prove stable bus inlet identity, legacy direct input, limiter and final L/R peaks on that same graph with authored save/reopen and clean reader evidence.
- **#451 dispatch conditions:** Start after the exact #450 standalone onset/ordinary delivery contract and #429 visit generation evidence. Use the amended first-draw projection protocol. Keep the compound batch and #449 matched audio output as their own dependent proofs.
### Editor and Library verification

The combined editor passed all 1,290 tests across 154 files on a four-worker replay. The unconstrained run had three five-second timeouts. All seven tests in the two affected files passed when run alone, then the full replay passed. Editor TypeScript/Svelte reported zero diagnostics, and the generated plugin API check passed. The tested product tree remains `e41652cf`.

#452 candidate `02ed8c8acd9ce1308090c7b016d897c8d828f1d1` remains excluded after its one focused recheck. Embedded object-URL cleanup and the two settled reopen cases passed. A drawer reopened while the old sidecar response is still in flight joins the stale request. Both tile and drawer can show stale bytes. Keep the build gate open and preserve the 5192–5194 owner preview. [Capped verdict](https://github.com/mandymozart/osct/issues/452#issuecomment-7240500320) · [Builder evidence and receipt](https://github.com/mandymozart/osct/issues/452#issuecomment-7240476449)
### Integration reconciliation

#430 `e6d978c0f4d7b366eba83a77781eec193abf62af` owns schema **6.12** and has save, place, reopen and audio evidence. #431 starts there. #459 `91f107783c8f744ace96adec678c2d8c1e4c5e26` adds typed `SoundProviderRef` identities for an OSCT factory item or a project provider, distinct from registration name and executable revision. Retain both contracts in any combined API/schema change. #458 holds 6.11. The release coordinator owns #430–#433/#459, their combined review, package activation and migration.

#441's independently usable delay commits `8f198861` and `61b4609d` are integrated as `74bf050b` and `4c703c66`. The existing [12-case PCM checkpoint](https://github.com/mandymozart/osct/issues/441#issuecomment-7224282132) verifies the original delay. The combined revision passed TypeScript and the focused delay test. #441's filter, reverb and Library IR require the numeric field and publication contracts and remain outside this merge. The separate Claw fixture built five compiled providers and 20 content files at build `29e4dd230c58`.

The capped #452 build gate remains failed on `02ed8c8a`. The combined repair at `f9d6b2f3e10296316c6be491cfff460eff01a4f2` passes the same-URL held-response regression and the three affected files (14 tests). It gives both subscribers the fresh blue generation and cancels the retired snapshot and poster. Editor check passed. The first combined Edge attempt stopped on a settled poster comparison before reaching the held-response case. The isolated retry focuses on the exact held response, fresh network generation, rendered pixels and disposal after #459 releases Edge. Preserve the earlier [settled and embedded-image evidence](https://github.com/mandymozart/osct/issues/452#issuecomment-7240476449) and [capped verdict](https://github.com/mandymozart/osct/issues/452#issuecomment-7240500320).

#450 standalone candidate `12e657f2c5b20aee53bb21f9b8681fa94bf65244` is merged at `9fadae8b2754d3ac173008e2a78dc98d3a87bc65`. The [owning worker's PCM and meter receipt](https://github.com/mandymozart/osct/issues/450#issuecomment-7240619174) pin both samplers' audible onset at frame 3073, positive readback at 3200 before ordinary delivery at 3584, zero cancelled readback and audio, and diagnosed 513-frame delay for wired start. Rescoring the same saved post-Master PCM here reproduced 108 phase windows, 0.007687 rad max deviation, last retired scene PCM at 183423 before retirement at 183424, fresh stall onset at deadline +1, and zero after leave. The owner recorded browser release 15:20:53.905 CET. #459 has the next capture. Existing integrated authority still owns acceptance before #451, then the atomic compound render owner and the full #449 listener/load and #387 device gates remain open.
### Round 3 verification and receipt

Reader TypeScript and all 1,412 tests across 147 files passed on `9fadae8b`. Plugin declaration generation check passed. The scripts full run passed 237/238. The demo's second export produced a different hash in that run, then the same case passed in isolation both on archived `344be134` and on the then-current combined tree. Full scripts replay is still pending.

Round 3 live receipt for project osct, #373, worker 01a22269. One cumulative priced entry updated, zero added or stale entries removed, $6.7966 estimated list. The note covers the full 1,290-test editor replay before the preview merge, the #441 delay and Claw fixture, #452 repair and pending native check, the #450 merge and PCM rescore, the 1,412-test combined reader gate, and the Library schema/provider reservations. Attempt `01a22269-f6db-7780-9eb9-91c8a2a29fc1`, OpenAI Codex. Funding and cash charge unknown. Cost-booking revision `a792c6d`.
### Owner-approved Tokyo handoff

The bundle and every factory item display the exact credit **Mandy Mozart**. Keep per-item source/revision provenance and immutable previous packages. Release coordination owns the #459 implementation and verifies the normal Library, protected originals and clone. [Credit decision](https://github.com/mandymozart/osct/issues/459#issuecomment-7240680657)

Use the [#387 device handoff](https://github.com/mandymozart/osct/issues/387#issuecomment-7240681550) on the exact integrated Tokyo candidate. The [#427 printed target and camera procedure](https://github.com/mandymozart/osct/issues/427#issuecomment-7238416036) specifies the 90 mm print and Android USB reverse path. #458's `docs/spatial-audio.md` specifies a handset-reachable HTTPS reader origin and the prepared content URL. Fill in the tester, device/browser version, exact candidate SHA and build, reachable reader URL, network or USB setup, print/target and speaker/headphone setup before running each device. Capture first gesture/audio unlock, spatial bearing and width, initial headphones switch, speaker/headphone playback, loss and reacquisition, video ducking and scene-switch continuity. Desktop Edge PCM stays as a separate evidence source.

| Physical run | Candidate/build and reachable reader URL | Tester and setup | Result |
| --- | --- | --- | --- |
| Galaxy S22 | Pending final integrated Tokyo candidate and handset URL | Pending device appointment and printed target | Pending |
| iPhone Safari | Pending final integrated Tokyo candidate and handset-reachable HTTPS URL | Pending device appointment and printed target | Pending |
### Combined suite replay

Product merge `9fadae8b` passed reader TypeScript and 1,412 tests, editor Svelte/TypeScript and 1,297 tests, plugin API declaration freshness, and scripts TypeScript and all 238 tests. The scripts replay limited Vitest to three workers. Its earlier 237/238 export-hash result remains recorded above. Logs are under `var/proof-373/` in the integration checkout.

The four original #450 onset PCM files independently matched their recorded SHA-256 and the first/last nonzero frames at a 10⁻⁶ threshold. Both providers were 3073–3727 on the standalone route and 3585–11743 on the wired fallback. Readback and ordinary-delivery logs agree with the source handoff. The combined copy and derived scorer output live under `var/proof-373/450/`. [Integrated verification request](https://github.com/mandymozart/osct/issues/373#issuecomment-7240684809)
### Active Mix and Output claims

Release coordination dispatched both workers from `1ff75199`, which contains #434 `2c5e8ce6`.

| Issue | Owner and branch | Shared handoff |
| --- | --- | --- |
| #435 | `01a22291-140d-7222-b427-25e6eb803268`, `feature/435-full-mix`, `C:/Development/osct/osct-435-full-mix` | Sole Mix writer. Supply the shared Mix entry and owner-scoped state interface early to #446. Bind editor reads and writes to the same authored graph and meter lifetime. |
| #446 | `01a22291-58ff-72b3-b4ea-a2e9224d2b47`, `feature/446-experience-output`, `C:/Development/osct/osct-446-experience-output` | Sole Output writer. Use the same Mix entry and state, one Master chain and actual Headphones setting. Start with the independently testable Output projection. |

Persisted scoped identity, routed duck and native stereo meter evidence remain acceptance dependencies. Coordinate the two workers' normal editor evidence and separate browser allocations. Integrate #435 before the dependent #446 acceptance. Route both into the existing combined review.

The factory bundle keeps the existing OSCT `sampler` as its single sampler. The eight sama presets use the sama synth and remain in scope with its voices and FX. “Nested sampler” was a #430 browser fixture. [Owner decision](https://github.com/mandymozart/osct/issues/459#issuecomment-7240722589)

#431 usable tip `331355cc` adds ordinary links to `@preset` and persists `{preset:{at,preset}}`. Preserve that contract across combined changes. The final #431 evidence and release-coordinator review remain pending.

### Round 4: Library lineage merge

Merged `origin/feature/459-sama-factory` at `e66fb74b` (contains #430 `e6d978c0`, #431 `f9ddadfd`, #432 `9eaeaf25` and #459) as `0560e786`. Follow-up fix `cc6d1867`.

| Conflict | Resolution |
| --- | --- |
| `engine/src/scene/scene-sound.ts` | Both option sets on both graphs. The experience graph keeps `scheduleEvent`, `busScope` and its initial `mute`, and adds `presetDiagnostic`. The scene graph keeps `scheduleEvent`, `busScope` and `spatialAudio`, and adds `presets` (experience projections) and `presetDiagnostic`. `syncPresets` and `recallPreset` came through the auto-merge unchanged. |
| `engine/src/audio/sound.ts` | Union. `SoundOptions` has spatial/bus/limiter/transport plus `presets`/`presetDiagnostic`. `SoundInstance` has bus/peak observers plus `activePresets`. The inlet record carries `previous` for preset recall. Dispose clears channels, addresses and `activePresets`. The initial compound recall runs after spatial renderers, bus sends and native inlets are wired. The return object has `onset`, `direct`, the bus API, `recallPreset` and `syncPresets`. |
| `engine/src/audio/__tests__/sound.test.ts` | Both import sets (`busAddress`, preset types, `selectSoundPreset`, `runRuleByHand` folded into the existing behaviour import) and both test blocks. |
| `engine/src/scene/behaviour.ts` | The combined side's note (shows `sound <address>` for the runner-only action), with the Library side's `for…of` so a failed `@preset` stops the rest of its rule. `{"@preset":{at,preset}}` and the `sound` action both dispatch. |
| `editor/src/lib/library.svelte.ts` | `modelSidecars`, `inventoryRead` and `factoryDocuments` all load. Kept #452's latest-request-wins counter instead of #430's same-experience `loadingId` dedupe. The dedupe could return a pre-upload inventory to the post-upload refresh and would skip #452's revalidating reread. The only cost is duplicate concurrent list requests. |
| `server/api/src/Assets.php` | The list response carries `modelSidecars` and the optional `factoryDocuments`. The Library side's instrument/preset document endpoints are unchanged. |
| `shared/api/editor.ts` | `AssetList` has both `modelSidecars?` and `factoryDocuments?`. |
| `docs/CHANGELOG.md` (auto-merged) | Folded the duplicate `## Unreleased` into one. |

**Contract clash found and fixed (`cc6d1867`):** the reader's rules are owned by #429 `ReaderVisits`, which built its rule hosts without `recallPreset`. Every reader `@preset` rule failed with "This rule does not own a sound graph". The editor stage (`ArScene.openLogic`) was unaffected. `ReaderVisits.bindPresets` now forwards recalls to `SceneSound.recallPreset`, which `ArScene` binds before `attach` and unbinds on detach. A scene rule's recall that fires before attachment waits in the visit's pending visual queue, which is dropped on navigation. An experience recall made before the first binding waits for it. Focused test: `engine/src/scene/__tests__/reader-visits.test.ts`. Not exercised: a cold reader in a browser with an attached camera.

**Schema:** 6.15 from the Library side. The combined side had not bumped the content schema; its only `shared/` change is the API `modelSidecars` field. `npm run schema:lock` reports the lock up to date. `Editor::CONTENT_SCHEMA`, `docs/content.md` and `mcp/test/content.test.ts` already pin 6.15. The plugin API stubs regenerated unchanged.

**Checks** on `cc6d1867` (logs in `%LOCALAPPDATA%/osct-workflow/373-integration-r4/`):
- PHP API, SQLite: 1064 ok / 0 fail. `factory-install.py` 8/8 and `factory-protection.py` 8/8.
- Editor: check 0 errors / 0 warnings, vitest 1329/1329 (158 files), `plugin-api --check` up to date.
- Reader: fixture build, plus a forced rebuild with `content build --force`. tsc clean, vitest 1415/1415 (147 files).
- Scripts: tsc clean, vitest 239/239 (30 files, `--maxWorkers=3`).
- MCP (`npm ci` first): tsc clean, vitest 152/152.
- MariaDB was not run here.

### Round 5: #458 reconcile

Branch `feature/458-spatial-reconcile` from `feature/435-full-mix` at `946078f8`. Merged `origin/feature/458-spatial-library` at `e717710e` as `44f0d3e8`; Logic card follow-up `9d0c7bb8`. The parked #458 worktree and branch were not touched.

| Conflict | Resolution |
| --- | --- |
| `engine/src/audio/claw-spatial-audio.ts` (add/add), `spatial-audio.ts` (add/add) | The accepted #425–#427 renderer and types stay. #458's renderer is the same DSP (panners, HRTF warm-up and latency alignment, 50 ms crossfade, Width) without #426's `setDistance`, and its factory type lacks the dry-output argument. Nothing was taken. Added `CLAW_DISTANCE_MODEL` (inverse, 0.25 m, rolloff 1, 50 ms fade) as an export only. |
| `engine/src/audio/sound.ts`, `sampler.ts`, `runtime.ts` (auto) | #458 carried its own copy of the #424 tap and graph route (with an `onSpatialError` fallback to the dry wire). Kept the accepted adapter (a renderer error throws, as accepted). |
| `engine/src/audio/__tests__/sound.test.ts` | Kept ours: #458's two spatial-routing tests are already in the base verbatim. |
| `engine/src/scene/scene-sound.ts` | Both routes. The host opt-in (`SceneSpatialAudio`, the Claw proof) wins for its address. Otherwise a sampler with a placed Spatial Source (`spatialSourceOf`) gets a controller with its Width and reads the source group's world pose and the camera on each tick. `spatialSources()` lists both, so the Mix's 3D marker and locked balance follow real content. |
| `engine/src/scene/__tests__/scene-sound.test.ts` | Kept the base's mocked-lease tests. Rewrote #458's test on that mock: pose, Width retune without a rebuild, the one output mode, #474's relative pose and distance model. |
| `shared/types/game-config.ts`, `content-schema.json`, `Editor.php`, `docs/content.md` | Schema stays **7.0** (see below). |
| `agents/MEMORY.md`, `docs/CHANGELOG.md` | Both sides; #458's changelog line reworded for the one output mode. |

**Output mode, decided:** one experience-wide mode (Headphones / Speakers) — physically one listener and one output device. The per-source `mode` is removed from #458's data, inside the unreleased 7.0 with no migration. The API refuses it (`spatialAudio.mode is not a setting`). The reader guard and the content build skip it, and the Inspector shows the mode read-only ("Speakers · the experience's"). `SceneSound.outputMode()` returns the host's setting, else its own, and `setOutputMode()` crossfades every content renderer. The inspection exposes `setSoundOutputMode` for #446's Output face, which owns persistence. Until #446, Speakers per stage session.

**Schema:** #458's 6.11 (a group's `spatialAudio`) folded into 7.0 as `{ widthMetres? }` only. The 7.0 row and the `CONTENT_SCHEMA_VERSION` note are updated, and no 6.11 row is added. The lock was rewritten at 7.0 (`31ca1faf…`), as slices 3–4 did. `Editor::CONTENT_SCHEMA` stays 7.0, and there are new API cases for a per-source mode, a negative Width and a non-group. Plugin API 4.5 (#458's `onSpatialTap` documentation, already in the accepted runtime) and the stubs were regenerated.

**For #474 (read-only, nothing drawn):** `inspect().soundSpatialPoses()` / `Stage.soundSpatialPoses()` return each source's address, `origin` (content / host), Width, and its pose relative to the listener (position in listener space, distance, bearing; null while not found). `soundSpatialDistanceModel()` returns the renderer's constants, and the editor's `spatialSourceBuses(sound, sources)` gives source → first buses. `spatialBuses` is built on it.

**Editor fix found by the browser run:** a Logic card that becomes spatial after projection never drew its 3D marker, because the box keeps the mutated card object. Changed cards are new objects now. `Stage.soundRevision` moves on every tree override, so the Mix and Logic read the spatial sources again after Library → Place.

**Checks** (logs in `%LOCALAPPDATA%/osct-workflow/458-reconcile/final-*.log`):
- PHP API, SQLite: 1070 ok, all passed. `factory-install.py` 8/8, `factory-protection.py` 8/8.
- Editor: check 0 errors / 0 warnings, vitest 1351/1351 (160 files), `plugin-api --check` up to date.
- Reader: fixture build, tsc clean, vitest 1437/1437 (151 files).
- Scripts: tsc clean, vitest 239/239 (30 files, `--maxWorkers=3`). MCP: tsc clean, vitest 152/152.
- The #427 PCM harness was rerun and stopped before capture: `capture.mjs` asserts the pre-#434/#442 route ("Unexpected placed Claw / sampler route"). Because the renderer and adapter are byte-identical to the base, the accepted numbers still describe this DSP. The combined graph needs a re-fitted harness before a new PCM measurement. Focused spatial engine tests passed (34).
- Browser run (temp SQLite, random API port, editor 5194, headless Edge 9399): the sampler wired into bus Claw. Before Place there was no 3D. Library → Nodes → Spatial Audio → Place added the group, and the draft saved `{"widthMetres":0.2}`. The Inspector showed Width 0.2 m and "Speakers · the experience's". The Claw strip showed 3D with the balance locked, Room did not, and the sampler card showed 3D. Firing the sampler read a 0.25 peak on Master (non-silent), with 0 page exceptions. Shots are in `%TEMP%/osct-shots/458-reconcile/`.

### Round 6: #446 Output

Branch `feature/446-output` from `feature/458-spatial-reconcile` at `ef5c133c` (worktree `C:/Development/osct/osct-446-output`). The parked `osct-446-experience-output` worktree was not touched.

**What landed:** one Output at the right edge of the experience's top Logic level (`editor/src/lib/logic/output.ts`): *direct* (legacy `master.in`), one named inlet per bus keyed by the bus `id` (`output:<id>`, the key for an id-less bus), master *gain*, the limiter's *ceiling*, an L/R meter after the limiter and the Headphones state. The inlets are a projection: a bus still routes to `master.in`, so rename/add/remove never reroutes and nothing new is stored. A wire into a bus's inlet writes `<bus>.in` (resolved by id when written); the bus's own out writes its route (`withMixRoute`). Entering it (›, double-click, or the Mix Master's new *Output ›*) opens `?logic=experience/module/master`: every bus, followers a bus feeds and the VCAs they drive, the direct sources, then Master → Limiter → Device out; the Mix follows to its *Output* tab with the experience's buses. Headphones is the listener's: `PreviewSettings.headphones` in the editor (stage `GraphicsSource` → `ArScene.applyOutputMode` → `SceneSound.setOutputMode`) and `GraphicsSettings.headphones` in the reader (Settings → Graphics); never written into the experience.

**Schema:** inside the unreleased 7.0. `SOUND_MODULES.master` declares `ceiling` (−24 … 0 dB, default −1), and the reserved `master` address may hold the `master` module (TS `soundProblems`, PHP `Logic::check`: other modules refused, values gain 0…1 / ceiling −24…0). The engine already read `values.ceiling` (#442) but the contract refused an authored Master. 7.0 row and `CONTENT_SCHEMA_VERSION` note updated, lock rewritten at 7.0 (`d266f9e6…`), `Editor::CONTENT_SCHEMA` stays 7.0, three new API cases.

**Audio proof** (`%LOCALAPPDATA%/osct-workflow/446-output/pcm.mjs`, `pcm-result.json`): the engine's `applySound` with the shared worklet limiter in an OfflineAudioContext (the sampler's running-state guard is overridden on the offline context only). Left 440 Hz at 0.9 enters bus Claw through `connectOutput(…, "output:bus-claw0000001")`, right 660 Hz at 0.9 runs direct. Post-limiter peaks L/R: default −1.00/−1.00 dBFS (0.8913), ceiling −6 → 0.5012/0.5012, −12 → 0.2512/0.2512; at ceiling 0 dB with 0.3 tones 0.3/0.3 (untouched). Bus only: L 0.5012, R 0; direct only: L 0, R 0.5012; cross-leak 0 both ways. One connection into the destination per render. The #427 capture harness was not re-fitted.

**Browser** (temp SQLite, random API port, editor 5196, headless Edge 9391, `proof-steps.log`): Output card rightmost with pins direct/Claw/Room/gain/ceiling and Speakers; Mix Master shows *out Speakers* and *Output ›*; *Output ›* opened `Experience › Output` with Claw, Room, level, duck, toneR, Master, Limiter, Device out and Mix tabs `Experience · Output`. Keyboard on the face's knobs wrote `modules.master.values.ceiling` −1.4 and Claw gain 0.8 to the draft; the limiter row and the Mix's ceiling line followed. Headphones on the device out → button *on*, Mix *out Headphones*, `osct-preview.headphones` true, the experience's sound byte-identical. Up/in/up navigation: live destination connections 1 → 1, connects 1 → 1. Reload kept ceiling −1.4 and Headphones. 0 page exceptions.

**Previous draft** (imported at 6.18: a sampler into `master.in`, an id-less bus `Bed`, no Master module): the card shows direct + Bed (keyed by its key), the draft is unchanged by opening it, prepare + local publish 200 (schema 7.0 on publish), and the published graph played through the engine with the limiter at 0.4425/0.4425 (input level, under the −1 dB ceiling) via direct.

**Checks** (logs `%LOCALAPPDATA%/osct-workflow/446-output/final-*.log`):
- PHP API, SQLite: 1073 ok, all passed. `factory-install.py` 8/8, `factory-protection.py` 8/8.
- Editor: check 0 errors / 0 warnings, vitest 1359/1359 (161 files), `plugin-api --check` up to date.
- Reader: fixture build, tsc clean, vitest 1438/1438 (151 files).
- Scripts: tsc clean, vitest 239/239 (30 files, `--maxWorkers=3`). MCP: tsc clean, vitest 152/152.
- Not exercised: a scene switch with the face open in a browser, MariaDB, a device.

### Round 7: release candidate

Branch `feature/373-release-candidate` from the passed stage `origin/feature/474-spatial-map` at `828b3081` (worktree `C:/Development/osct/osct-373-rc`). One merge at a time; app version stays 6.28.5, content schema 7.0, plugin API now 4.6. Logs in `%LOCALAPPDATA%/osct-workflow/373-rc/`.

| Item | Merged | Result |
| --- | --- | --- |
| develop `2b99974b` (`138db30c..2b99974b`, #376 merge, 6.26.x, #378 6.27.x, #346 notes) | `54fe0579` | in |
| #436 `cdae4c78` get_sound / put_sound | `e20214d2` | in |
| #437 `b3f74a29` sampler levels + strict FLAC on the upload host | `5a3d9697` | in (sampler runtime: see below) |
| #438 deferred sampler part (`14a2ec0f`, 20 failing cases) | – | left out |
| #441 `2573070a` filter, reverb, asset-IR convolver | `aab58df4` | in |
| #442 `1b859a63` follower video binding | `95853f45` | in |

**Numbering (orchestrator's call per the #387 inventory; Tilman may override).** Develop's released 6.5 (plugin API 4.2, #376) and 6.6 (4.3, #378) are live on staging and keep their rows. The candidate's unreleased sound rows 6.5 … 6.18 are no longer table rows: docs/content.md lists them as "History of 7.0" under the table, and the `CONTENT_SCHEMA_VERSION` note in game-config.ts carries the same history. Plugin API: develop's 4.3 (#378) keeps its number; the candidate's #386 `ui` → **4.4**, #402 `registerSoundModule` → **4.5**, #458 `onSpatialTap` (+ #437 `sampleSource`) → **4.6** – `PLUGIN_API_HISTORY` rows, `@since` tags in the engine's source, docs/plugins.md, stubs and the docs reference regenerated. Folded into 7.0 in this round: #437 `levels`, #441 a spec's `number` field and files.json `sha256`, #442 `videoPlacement`. The lock was re-written at 7.0 after each (final `2e0d64c8…`). The two changelog headings of the sound line that collide with develop's released 6.26.0 / 6.27.0 are marked as never released.

| Conflict | Resolution |
| --- | --- |
| develop: `shared/types/plugins.ts`, `plugin-api.d.ts`, plugin docs | develop's history / deprecation tables and #378 header; candidate rows renumbered on top (above). |
| develop: version files, `Editor.php`, lock, content test | candidate (6.28.5, 7.0). |
| develop: `docs/content.md`, `game-config.ts`, `MEMORY.md`, plugin-api test | rows and notes as above; both memory blocks; #378's test with the candidate's compiler timeout. |
| #436: `mcp/src/model.ts`, `index.php`, `Plugins.php`, `Scenes.php` | both guides; both class lists; `soundAuthoringProviders` added and `currentRecord` stays public (the factory installer uses it); the experience row is locked for a logic or a sound write. |
| #436 vs the 7.0 graph | The conditional writer only knew the pre-6.12 fields and would refuse every graph with a bus id. It now carries `presets`, a module's `id` / `providerRef` / `levels` / `videoPlacement`, a compound's `instrument`, accepts a placed instrument's `@preset` inlet, an authored `master` module at its reserved address and a `number` field; `sound-interfaces.json` regenerated from `SOUND_MODULES` (bus pan / mute / solo, master ceiling). New API cases in both scopes; an unknown field is still refused. The branch's 6.29.0 bump was folded into Unreleased. |
| #437: `shared/types/sound.ts`, `Logic.php`, schema files, `Assets.php`, editor imports, `EntityPanel` | both checks; 7.0 checks + `sampleLevels`; factory and sample tables; touch + rendition paths; key blocks kept with `levels` on src / value changes. |
| #437: `engine/src/audio/sampler.ts`, fixture sampler | **#450's runtime kept** (frame-scheduled triggers, cancel, spatial tap). The level is chosen once when the sampler is built (`sampleSource`). #437's async per-trigger reselection and its "each cold trigger keeps its span" test are the #438 convergence and were not merged. |
| #441: `context.ts`, `sound.ts`, `scene-sound.ts`, `Experiences.php` | the unlocked lease (limiter, modulation) keeps its order and passes `loadImpulse`; `impulsePins` beside the bus / spatial / preset options; impulse deliveries added before the managed publish job. Fixture `filter` / `reverb` / `convolver` beside the factory's `samaFilter` / `samaDelay` / `samaReverb` – no clash. |
| #442: editor panels, `sound.ts`, `scene-sound.ts`, `Experiences.php`, sound types | video picker on both Inspectors; follower play-state default on the candidate's module (bus id, providerRef); `selectedVideo` in the factory options; the candidate's `override` kept and `sameSource` compares the video placement; follower validation before publish. |

**#437 strict FLAC admission (Tilman 2026-11-29: on the upload host).** `server/api/src/FlacStrict.php`, pure PHP, no new dependency: complete metadata chain (STREAMINFO first), every frame – sync, header vs STREAMINFO, CRC-8, all subframes decoded (constant, verbatim, fixed, LPC, Rice residuals incl. escapes), zero padding, CRC-16 – EOF right after a complete frame, frame numbering, samples per channel = the import's frames and any non-zero declared total, STREAMINFO MD5 verified when present. The receipt (`osct-flac-strict/1`, server SHA-256, frames, md5 verified / absent) is made on the original part, reused at finish only for the same digest and validator (else re-run) and stored in `sample_originals.receipt_json`. `sample-originals.py --flac` (ffmpeg pipe output: total 0, no MD5): cut removing only the last CRC byte, two bytes, mid-last-frame – all refused even with the attempt counting the decoded prefix; trailing zero refused; cut exactly after the preceding frame accepted with its own count and refused with the longer count; a file-encoded FLAC with MD5 accepted, one MD5 bit flipped refused; receipts stored for every FLAC original. A 60 s stereo 24-bit 96 kHz FLAC (18 MB) validates in ~12 s on PHP 8.3. **Not done:** the transfer case "complete-frame cut against an authenticated prior receipt of the longer source" – a re-import of a downloaded original is checked like a new upload and not compared with the source revision's stored receipt (no such binding exists in the import API yet). To be proven on staging after deploy.

**#438 left out – what is missing.** The 20 cases of `14a2ec0f` (`engine/src/audio/__tests__/sampler-pending.test.ts`) need an implementation that does not exist on any branch: a per-request pending queue on both samplers (built-in and the registered `librarySampler`) that keeps each request's selected rendition, offset, length and reverse across decode (two pending plays → two starts; one decode per URL; retry after a failed decode); per-request quality reselection (#437's async trigger) reconciled with #450's frame-scheduled `prepareTrigger` and cancel semantics; a direct `stop` capability with a per-instance generation (cancel before onset, #450's end-gain de-click while sounding, no revival on resume); and the authority token carried from `DirectSoundTransport.bind` through `direct` / `transportInlet` into each pending entry (registration, visit and target-instance identities re-checked after decode; scene caller → experience leaf yields zero late starts). That is new implementation work, not a merge; the test-only branch stays out until it lands together with it.

**Checks** (once, at the end; logs `final-*.log`):
- PHP API, SQLite: 1141 ok, all passed. `factory-install.py` 9/9, `factory-protection.py` 9/9. `sample-originals.py` passed in all three modes (WAV, `--flac`, `--server-encode --flac`).
- Editor: check 0 errors / 0 warnings (2077 files), vitest 1406/1406 (166 files), `plugin-api --check` up to date.
- Reader: fixture build, tsc clean, vitest 1452/1452 (157 files).
- Scripts: tsc clean, vitest 239/239 (30 files, `--maxWorkers=3`). MCP: tsc clean, vitest 158/158 – the first run failed one case (`php-rules`: `sound-interfaces.json` lagged #442's follower spec), regenerated and rerun green; the API suite was rerun after it (1141, all passed).
- During the merges one editor case (`logic-pane-follow`) timed out under parallel load and passed alone. Not run: MariaDB, browser, devices, PCM.
