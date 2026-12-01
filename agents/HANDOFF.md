# Handoff – where the OSCT orchestrator left off

## #305 Performance epic: planned and allocated · 2026-11-30

Orchestrator session "#305 Epic: Performance – Orchestrator" (Opus; models.json says Sonnet, so start the next one on Sonnet). The plan, allocation and calibration are [on #305](https://github.com/mandymozart/osct/issues/305#issuecomment-7272447908). Tickets #300, #15, #40, #302, #303, #301, #304 and #298 are now native sub-issues of #305. Labels `complexity:S/M/L` were created and set. #305 is in the In progress lane. No worker has been dispatched yet.
- **Calibration source**: the agents tracker, `GET <APP_URL>/observations.php` (bearer `API_TOKEN` from `C:\Development\agents\.env`), joined with `GET /api/usage?project=…` through `workflow_trace.attribution` (runs → meter_keys → measurements → `meter_ref.id`). Scripts: `C:\Development\tools\osct\orch-calib.py` and `orch-tokens.py` (copied from this session's scratchpad). Findings: wall time median 1.8× the estimate (flat 12-min defaults 3.5×, 20–30 min estimates held); token forecasts median 6.9× too low; ≈4.5 M input per reviewed unit; OSCT plan reviews need one fix round in 12 of 14 cases. Estimates come from these medians, never flat defaults. Record `timing-estimate` and `input-forecast` per stage before dispatch, so that OSCT collects its own pairs.
- **Queue**: 1 baseline (#300/#40 measure; the S22 part needs the phone) → 2 #15 check, superseded or not (Haiku, read-only, may run beside 1) → 3 #300 loading policy (L) → 5 #302 KTX2 (L, schema MINOR) → 6 #303 AVIF (needs AVIF target tests on S22 and iPhone) → 7 #301 sound codec (builds on #437 MP3 levels and #477) → 8 #304 release step (the staging run needs Tilman's yes; production is his). Stage 4, #40 frame rate, goes wherever a phone session fits. ≈31 h calibrated wall time sequential, ≈97 M input forecast.
- **Done 2026-11-30**: stage 2 closed #15 as superseded (`osct content sync`, `delivery import`) and filed #479 (staging's 15 trial videos still point at the legacy `staging/<build>/` folder, so `--delete-old` must wait). Stage 1 shipped as **6.31.1** (merge `a0757815`, staging deployed): `npm run perf:baseline` + `docs/performance.md`. Review 1 FIX (9 items), recheck PASS. Baseline: LCP 8.34 s, app ready 7.48 s, scan ready 24.13 s, 3.47 MB to scan ready. Five ranked causes are on #300 and in the doc. Raw runs: `%TEMP%\osct-shots\305-baseline\`.
- **Estimate vs actual** (tracker items `osct-perf-stage/*`): #15 check 30 min → 2.5 min, 2 M → 114 k tokens; baseline 90 min → 52 min with one fix round, 9 M forecast → ≈0.85 M agent tokens (probably without cached input – compare against the booked usage rows before reusing the ratio).
- **Stage 3 done 2026-11-30/12-01: #300 loading policy shipped as 6.32.0** (develop `adb40816`, docs `d40dae9f`, staging health 6.32.0). Plan `agents/research/300-loading-policy-plan.md`: review FIX (6 must, 10 should) → recheck PASS. Build: steps 0–5 and 7 by two Opus workers; independent build review PASS + one short should-fix round (window cap binds unknown-size Library files; RUNNING before first load leaves the scene idle). Big find: the preloader had sent **nothing** – `isContentUrl` dropped every absolute CDN/Library URL; fixed with `isPreloadableUrl`. Tilman's decisions: 1024 maps on phones (built, step 7), *Prepared* targets tested in the S22 session, groups as loading windows → **#480**.
- **After (headless, median of 3)**: scan ready 24.13 → **17.36 s**, xr.js 8.89 → 2.69 s, → scan ready 3.47 → 2.66 MB, first window content none → +3.99 s; 10 of 14 targets met. **Missed**: app ready 6.63 s (≤5.5), LCP 7.47 s (≤6.3), steps found loaded 1/11 (≥6), steps bytes 13.94 MB (≤11.5). Causes and S-sized fixes in `docs/performance.md` "Why the four misses" and [#300 comment 7294957064](https://github.com/mandymozart/osct/issues/300#issuecomment-7294957064): (a) engine shares the line with the config → `xr-tracking.js` after config + files.json, files.json after first render, AR chunk at main.js; (b) a newer window run awaits an older run's in-flight video, harness counts the next window's low-priority preload as step bytes; (c) 1024 maps saved 3.3 MB but the working preload adds entry pictures (+2.7 MB) and whole-file videos (+1.0 MB) – **Tilman decides** whether the window preloads entry pictures/videos. Raw runs `%TEMP%\osct-shotsÀ-after\`.
- **Estimate vs actual (stage 3)**: 330 min / 17 M forecast → timing-start 21:26Z, PASS+deploy+docs 23:18Z ≈ **1 h 52 m**; agent tokens ≈ 1.9 M (plan 0.44 M, plan review 0.34 M, builds 0.77 M, build review 0.18 M, docs 0.19 M; without cached input). The plan's own estimate was 445 min of worker time – workers took ≈ 50 min of build time. Tracker item `osct-perf-stage/loading-policy-001` has estimate, start, PASS and finish.
- **#300 follow-up done 2026-12-01: 6.32.1** (develop `0a887f6a`, docs `5f342865`). Tilman decided: the window preload skips videos and entry pictures (MEMORY 2026-12-01). Fixes (a) xr-tracking.js after config + files.json, files.json after first render, AR chunk at config done only with plugins; (b) newer window run doesn't await older loads, harness counts a step's own downloads (≤ 300 ms); (c) window without videos/entry pictures. Build review PASS + one should-fix round. **Staging, median of 3: app ready 4.89 s, LCP 5.76 s, scan ready 17.61 s, steps found loaded 8/11, steps bytes 9.33 MB – all 13 headless targets met** ([#300 comment 7296664670](https://github.com/mandymozart/osct/issues/300#issuecomment-7296664670)). Estimate 120 min / 4.5 M → ≈ 48 min, ≈ 0.6 M agent tokens. Open, not decided: the warm-up `preloadScene()` of the current scene still fetches its videos and entry pictures in idle time.
- **Cleanup**: worktree `.claude/worktrees/agent-abc9be47c6d3d2296` was locked by its agent process at the end – remove it (`git worktree remove`), plus local branch `worktree-agent-abc9be47c6d3d2296`.
- **Stage 5 #302 KTX2 – plan done (2026-12-01)**: `agents/research/302-ktx2-plan.md` on develop (`909dfaab`), Opus plan, independent review on Fable (Tilman's choice): FIX (1 blocker: texture identity) → recheck PASS with 4 build conditions (end of the plan). Summary and the 7 decisions [on #302](https://github.com/mandymozart/osct/issues/302#issuecomment-7303420028). Tracker item `osct-perf-stage/ktx2-001` has estimate 360 min / 17 M and start; the plan is ≈610 min, proposed as two merges #302a (reader + contract, ≈330) and #302b (encoding + Library, ≈260).
- **#302a shipped (2026-12-01)**: 6.33.0 (merge `3295fecd`) KTX2 in the reader + contract 7.1, Opus build, Fable review FIX (loader in the three chunk) → recheck PASS; dormant on staging (no .ktx2/transcoder requests, 2.66 MB before scan ready). 6.33.1 (`6149c297`): the perf harness measures its CPU throttle – two of three 6.32.1 runs had a weak throttle, so the real figures are app ready ≈ 5.4 s and LCP ≈ 6.5 s (target ≤ 6.3 **missed**). Tilman's 7 decisions are at the end of the plan and [on #302](https://github.com/mandymozart/osct/issues/302#issuecomment-7323543111).
- **Next**: (1) the LCP lever – `getCredits()` (`engine/src/content/game-config.ts:562`, credits page on connect) is 415–457 ms ≈ 40 % of blocking before app ready (S/M, ask Tilman); (2) #302b: content-build encoding, API variants (`variants_json`), editor model preview, `osct textures ktx2`, encode on upload (browser worker, glTF-Transform fallback), the 1.29× map-bytes gate (q96/q128), the three recheck nits A–C, backfill + Tilman publishes, measure. Tracker item `ktx2-001` still open (no pass/finish yet). Locked worktree `.claude/worktrees/agent-a9e69601206c22202` (and `agent-abc9be47c6d3d2296`) – remove later.
- **Waiting for Tilman**: S22/iPhone session (S22 column, 1024 look, *Prepared* recognition test, #480 window size, #40, AVIF target test).
- Usage reported (#305, billing_mode=subscription, get_usage 2026-11-30T08:04Z: plan limits apply, weekly 41 %, extra usage off).

## #373 closed · 2026-11-30

Epic #373 and #387 closed (Tilman did the devices and the FLAC test; osct republished as `e9454f955815`, demo still on its readable 6.0 build – republish when convenient). The epic and its 40 children sit in **Review on staging** on the board until the production deploy to main (Tilman's). Open around it: proposal #473 (after Tokyo). Backup `server/db-dumps/staging-20261130-023620-pre-6.29.0.sql` still on disk – delete only on Tilman's word. **Next epic: #305 Performance**, which Tilman starts in his own session (start from the three.js early plugin load noted under #477).
**Left to clean up** (the cleanup command was refused by the permission check – do it with Tilman's OK): the merged worktrees osct-373-rc, osct-develop-merge, osct-427-refit, osct-428-cues, osct-385-pulse, osct-433-sama-verify, osct-477-split, osct-478-spatial, osct-458-reconcile, osct-446-output, osct-474-map and their merged remote branches (feature/373-release-candidate, 427-harness-refit, 428-cold-cues, 385-module-pulse, 433-sama-verify, 472-trigger-targets, 477-sound-split, 478-spatial-insert, 458-spatial-reconcile, 446-output, 474-spatial-map).

## #373 follow-ups shipped · 2026-11-30

develop **6.31.0** (`7a21930e`): 6.29.1 re-fitted the #427 harness (reproduces #427: 7.656 / 11.049 dB, 6.021 dB) – #424–#427 closed; 6.30.0 the module pulse on the stage (#385); 6.31.0 the experience's sound before the camera, default cues in the graph, cold-tap readiness (#428). Lap tickets #379–#386 closed with evidence. Each merge: branch CI green, staging deployed. **Epic #373 now waits only on #387**: republish both books (a person), the #437 FLAC test on staging, devices (S22, iPhone – incl. #428's iOS first gesture and the #424–#427 listening), then delete the backup `server/db-dumps/staging-20261130-023620-pre-6.29.0.sql`.

## #373 shipped to staging · 2026-11-30

**develop = 6.29.0** (`ce4acc24`, merge of `feature/373-release-candidate`), staging deployed and migrated: health 6.29.0, both books (osct, demo) at content schema 7.0, live builds untouched. Backup before the cut: `server/db-dumps/staging-20261130-023620-pre-6.29.0.sql` (real accounts, local only); rollback = 6.27.1 (`2b99974b`) + that dump. Two independent build reviews with focused rechecks on #373; the last fix (editor DataCloneError) merged on the builder's proof by Tilman's decision. Closed: #430–#446, #452, #458, #459, #472, #474–#478.

**Open for the epic:** #387 – republish both books (a person), the #437 FLAC test on staging, devices (S22, iPhone), then delete the backup. Leftovers to check and close or carry: #424–#427 (in the release; the #427 PCM harness needs re-fitting to the new Master chain), #428 (part done in #439/#443: headless experience graph, in-graph default cues, cold-tap readiness, PCM), lap tickets #379–#386 (verify shipped, then close), #473 tween/blend proposal (after Tokyo). Known small items: a never-run project plugin is carried without `registered`; the entity-level Mix shows the scene's buses; three.js still loads at ~110 ms through the early plugin load; `scripts/tools-spatial-demo.mjs` writes the old Spatial marker; no editor UI to add a sound component (the Spatial insert makes it unnecessary).
**Tilman's test editor** (127.0.0.1:5185, worktree osct-373-browser, harness `%LOCALAPPDATA%/osct-workflow/373-browser/harness/`) – stop with a `stop` file there, remove the worktree and the `rc-editor-373` entry in .claude/launch.json when he is done.

## #373 Claude orchestrator checkpoint · 2026-11-29 (evening)

Orchestrator: Claude session "#373 Epic: Orchestrator" (Opus; models.json says Sonnet – start the next one on Sonnet). Workers were Agent-tool subagents (opus/fable), one build worker at a time; MariaDB run by the orchestrator per candidate (logs `%LOCALAPPDATA%/osct-workflow/373-mariadb/`). Queue kept by hand in `%LOCALAPPDATA%/osct-workflow/373-cue.db` (cue.py; the Claude adapter does not exist yet).

**Release candidate:** `origin/feature/373-release-candidate` (worktree `osct-373-rc`), app version still 6.28.5, content schema **7.0 (MAJOR, unreleased)**, plugin API 4.6. Lineage: integration a60009c6 → Library #430–#432/#459 → #472 → Mix #435 (own panel) → #458 → #446 → #474 → review fixes 828b3081 → round 7 (develop 2b99974b, #436, #437 with strict FLAC on the upload host, #441, #442) 9d9e1f98 → #452 25cf3e09 → #439 (running at this checkpoint).
**Reviews:** combined independent build review on eabd3e00 FAILED with 6 findings (#373 comment 7260273800); all fixed at 828b3081; focused recheck **PASS** (#373 comment 7260946419). Items added after 828b3081 (round 7, #452, #439, and what follows) need the second review.
**Owner decisions today** are in `agents/MEMORY.md` (2026-11-29 entries): no per-preset lanes, tweens after Tokyo (#473), binaural later, 7.0 MAJOR, Mix = option A as its own panel, Ableton triangle fader on the meter, TotalMix balance, lettered M/S, strip colour = node colour via one function, one experience-wide output mode, Headphones = listener setting.

**Update, later on 2026-11-29:** release candidate now `90ce8a03`+ on `feature/373-release-candidate` (#452 25cf3e09, #439 d3f17d5c, #444/#445 7b19a2f1, #440 90ce8a03 – each handoff is on its issue; open cold-reader proofs: #439, #440, #444/#445). Running: #443 haptics (writer in osct-373-rc) and #477 sound-engine code-split + Library Fundamentals + two Mix UI fixes (own branch `feature/477-sound-split`, worktree osct-477-split; merge into the candidate afterwards). A test editor for Tilman runs on 127.0.0.1:5185 (worktree osct-373-browser, harness `%LOCALAPPDATA%/osct-workflow/373-browser/harness/` – stop it with a `stop` file there, then remove the worktree and the `rc-editor-373` entry in .claude/launch.json). New tickets: #475 all-or-none, #476 publish-dialog race, #477. Decisions: osc/env stay core, shown as Fundamentals; reader loads sound only when needed (MEMORY 2026-11-29).

**Still to do, in order:** #444/#445 Assign persistence and reader timing · #440 (audio-rate LFO contract) · #443 haptics (cold proof needs #428 parts) · #438 (new work: per-request sampler queue, quality reselection vs #450, direct stop, authority token – the 20 cases on test/438-sampler-integration) · #475 all-or-none batch (strong reasoning) · #476 publish-dialog race · second independent review → fixes → one recheck → merge into develop with the version bump (MAJOR content schema → MINOR app bump per RULES #23?) → close passed tickets with comments (+ close lap tickets #379–#386 after checking) → #387.
**#387 inventory (read-only):** `%LOCALAPPDATA%/osct-workflow/387-inventory/inventory.md`. Staging 6.27.1, two books (osct, demo) at 6.0, no sound content; Migration7 dry run only relabels. Blocker for OSCT's publish: Kévin's `osct/blowup` index.ts:47 (`params.keep3D !== "false"`). Staging dump kept at `server/db-dumps/staging-20261129-172946-387.sql` (real accounts, git-ignored) until the migration is verified.
**Waiting for Tilman:** the five migration questions (freeze window with Kévin/Rudy and the blowup fix; factory bundle on staging's books; numbering – applied as recommended; republish both books after deploy; dump retention); the #437 FLAC staging test after deploy; devices (S22, iPhone).

**Current takeover, 28 November 2026.** Codex is parked. Start with the [Claude handoff for epic #373](373-claude-handoff.md) for the pushed feature branches, confirmed checks and next assignments.

A fresh orchestrator session starts here (`C:\Development\ORCHESTRATION.md` §1, "Fresh sessions"). The previous one
updates this file before it ends; it is the only state that carries over. Long sessions are expensive (≈ $1,360 list in
four days for one orchestrator, `agents/costs.json`), so sessions are short and this file is complete.

## Active #373 driver checkpoint · 2026-11-27

Use the shared multi-agent-efficiency skill linked from [ORCHESTRATION.md](ORCHESTRATION.md). Resume from this checkpoint and the issue evidence. Wait on the active Codex turn or test process until it completes, fails, or needs attention. Use included-credit sessions only. Keep this epic local. Preserve the branch, release and device gates in the project rules.

- **Integration** `01a2150a-a953-7b43-b915-d46ec1685a21` is wiring Assign into the normal Logic canvas from `9465f137` in `C:/Development/osct/osct-445-assign`. Nine focused route-picker tests passed. Browser slot is free pending a ready fixture. #442 observer/Inspector and local PCM passed, with timed follower and shared Master open. #443 independent validator and adapter passed at `ec550f82`, with cold-click routing tied to #428. [#442 visual proof](https://github.com/mandymozart/osct/issues/442#issuecomment-7224927832)
- **Reviewer** `01a219a4-aea0-7082-8eff-a363322006f6` has used the plan review and recheck for #440–#443 and #444/#445. Their build reviews remain available. #440 timed LFO and #441 timed cutoff depend on #450. #441 older-edition retention depends on #437. #437's focused recheck awaits the complete fix bundle. [#441 cold proof](https://github.com/mandymozart/osct/issues/441#issuecomment-7224622952) · [#437 checkpoint](https://github.com/mandymozart/osct/issues/437#issuecomment-7223856040)
- **Planner** `01a21994-6e2a-7983-93bc-322327922f86` recorded #437's FLAC validation options. Owner decision pending on same-host validation versus an authenticated OSCT-operated service. Continue independent work while it is open. [FLAC acceptance](https://github.com/mandymozart/osct/issues/437#issuecomment-7223835857)
- #429 and #450 exhausted their focused build rechecks and remain parked with recorded findings. #428/#439 passed plan review. #438's sampler integration depends on #437. #409 passed research review and is closed. [#429 findings](https://github.com/mandymozart/osct/issues/429#issuecomment-7223366609) · [#450 finding](https://github.com/mandymozart/osct/issues/450#issuecomment-7221866211)
- The account-wide included allowance displayed 100% used while the host still explicitly allowed ordinary usage. Verify fresh availability before dispatch. Stop if the host denies it. The account snapshot cannot attribute usage to a role or ticket.
- Tokyo is the first supported reader. Pre-Tokyo reader compatibility and the PixiJS/XYFlow optimization proposal are outside the implementation queue. Keep existing authored-content migration and the rest of the Tokyo gates. [Rollout handoff](https://github.com/mandymozart/osct/issues/387#issuecomment-7222985720)

## Usage receipt · 2026-11-28

- mandymozart/osct#373 · session `01a21993` · orchestration checkpoint after Assign browser pass and FLAC resumption. Coordinated #437 Library verification, #434 plan review and #452 preview planning. Live receipt: four cumulative per-day/model entries, four updated, zero removed, estimated list price $69.8105.
- At the tracker check, Reviewer `01a219a4` had three rows across #373 and #434. Integration `01a2150a` and Planner `01a21994` had no rows. These worker sessions span multiple tickets. Preserve posted rows and reconcile round coverage from dispatch and transcript evidence before booking more.

## Workflow checkpoint · 2026-11-28

- Follow the shared agents workflow and cost-booking rules from the canonical checkout. Dispatch with the qualified owning issue first and a stable, versioned gate identity. Keep the formal verdict, original timestamps, evidence links and per-round receipts together. Use a separate metered assignment when the owning ticket changes.
- Active gate `osct-437-library-delivery-v1`, mandymozart/osct#437. Integration owns the build and test evidence. Collect one local Library acceptance covering import and regeneration using both server encoding and browser fallback, exact private original, full frame count and three playable levels. Keep the original independent findings and focused recheck as evidence. The owner clarification is [on #437](https://github.com/mandymozart/osct/issues/437#issuecomment-7233756423). This gate has no confirmed verdict or verified finish yet.
- Use the actual dispatch and verdict timestamps for tracking. Role-specific usage for historical mixed-ticket rollouts remains unreconciled under agents#33. Preserve current rows and avoid full-session replays.

## Night run queue · 2026-11-28

1. Integration continues the in-flight #437 build to a safe checkpoint. Reviewer's active #434 focused plan recheck may run in parallel. [Amendment](https://github.com/mandymozart/osct/issues/434#issuecomment-7231912075)
2. Finish #434's routing eligibility, joined scene/experience limiter and meter proof. The routing resolver is independently cleared. Hold the integrated work on any surviving contract blocker. Keep #435 and #446 as downstream consumers. Use one independent build verdict with one focused recheck.
3. Review and build #452. Use the normal Library and preserve the waveform, view thumbnail and item fallback coverage. Verify a slow orbit, preview-only standard stage and static thumbnail, then attach captioned screenshots. [Stage amendment](https://github.com/mandymozart/osct/issues/452#issuecomment-7231064923)
4. Release the browser slot after every measured run. Wait on the active turn or process handle. On failure preserve the exact revision, evidence and queue position, then continue eligible independent work. Publish only authorized local evidence and ticket updates.
5. Keep a stable versioned gate identity per stage. Record dispatch, evidence and formal verdict timestamps, plus separate metered receipts where available. Preserve mixed historical rows for agents#33. Resume from this queue and the saved evidence, starting at the first unfinished check.

## Verified timing checkpoint · 2026-11-28

- #434 round 4, worker `01a22060`, turn `01a22136-a987-7d71-a508-0fa1241eb91f`. Codex reports start epoch 1795853560, finish epoch 1795853607 and elapsed 47.445 s. This is the worker turn wall interval for the peak-tap checkpoint, not full stage cycle time or active time. [PCM results](https://github.com/mandymozart/osct/issues/434#issuecomment-7236442995). One tracker usage unit updated, per the worker receipt.
- Future gate records use actual start/finish and verdict timestamps with source links. Record estimates and limits only when evidenced before the start, and keep worker wall time, stage wall time and active time distinct. Leave unsupported boundaries unknown. Run workflow-sync dry-run, write and readback before claiming a timing receipt.

## Live timing backfill · 2026-11-28

- The [epic timing receipt](https://github.com/mandymozart/osct/issues/373#issuecomment-7237053278) supersedes the pending sync above. The tracker returned 58/58, 41/41 and 12/12 new facts. Replay confirmed all 111 and the six existing facts. All 78 event timestamps matched the authenticated report, including 29 starts and 17 finishes. The 12 open clocks include worker turns, builds and a review with outstanding findings.
- First published plan through independent PASS took 4h 33m 12s on #434 and 7h 39m 06s on #452. Their dedicated build clocks began at 04:19:07.966Z and 08:17:11.716Z respectively. The #437 two-route browser fixture took 2m 47.420s from slot grant through publication. Its revised delivery gate awaits independent acceptance.
- #434 has one dedicated meter linked to its build. Its input total is unknown. Preserve historical mixed usage rows. Reviewer has the single accounting verification handoff. At readback, Outcomes listed 29 epic items and verified the existing #428/#439 item. Private replay files are in `%LOCALAPPDATA%/osct-workflow/373-timing/manifest-{existing,a,b,c}.json`. Use the same item identities for subsequent events.

## Sound Lab live-edit fix · 2026-11-28

- Native #373 child [#453 passed independent local build review](https://github.com/mandymozart/osct/issues/453#issuecomment-7237376432) at `9ba5f2ba` on `feature/373-sound-lap2`. The local preview on port 5175 serves this fix. Release integration is pending. Disposable browser tests covered both graph and placed samplers, audible pitch, Inspector and card edits, card movement, one sustained voice, tracking counts and cold persistence. Captures and traces are in `%LOCALAPPDATA%/osct-workflow/453-proof/`.
- Stage clock `persistent-sound-lab-editing`: 09:16:00.509Z builder dispatch through 09:38:28Z independent PASS, 22m 27.491s. The live tracker contains the initial findings, focused PASS, both clocks and both runs' links. Builder `01a22170` (gpt-6.2-astra, #453) implemented and fixed the three findings in two rounds; cumulative receipt $6.8302 estimated list. Reviewer `01a2217b` (gpt-6.2-astra, #453) reviewed and rechecked all three, 32 independent recheck tests; cumulative receipt $1.6031 estimated list. Root mixed-session usage remains under agents#33.

## Starting a session (in this order)
1. Read `CLAUDE.md`, `agents/RULES.md`, `agents/PLAN.md`, the top of `agents/MEMORY.md` (older entries: `agents/archive/`, see its README),
   [the shared ORCHESTRATION.md](C:/Development/agents/ORCHESTRATION.md) (its §11 "Models and usage" and
   [models.json](C:/Development/agents/models.json) set the model per kind of task – read them, never a copy), the
   [shared skills catalog](C:/Development/agents/skills/README.md) (orchestrator shift, worker, handoffs, cost booking;
   host differences in [hosts.md](C:/Development/agents/skills/hosts.md)), `agents/ORCHESTRATION.md`, then this file.
2. Find or create the session's issue and start the session title with `#N` (RULES #30).
3. `git status` in `C:\Development\osct\osct` (other sessions' uncommitted work is not yours), `git log --oneline -5`,
   `gh issue list --repo mandymozart/osct --state open`, and `https://osct.porschuetz.de/api/health`.
4. Tell the SCUTOONS orchestrator you took over (session "Arch Linux cyberdecks audio/video suite"; send by name).
5. Continue with "Next" below. Before ending: update this file, commit it, add your own cost entries to
   `agents/costs.json` (§10).

## Tools outside the repository
- `C:\Development\tools\osct\bump.py <repo root> <version> [date]` – the version bump (use the absolute root
  `C:/Development/osct/osct`; a relative path fails on Windows). Without `## Unreleased` in the changelog, add the
  entry by hand.
- `C:\Development\tools\costs\transcript_cost.py <transcript.jsonl>` – cost of a local session (§10).
- `C:\Development\tools\osct\night-log.md` – the night log up to 2026-11-01 (history, not instructions).
- Git Bash rewrites a leading `/` in `gh api` paths: write `repos/…`, not `/repos/…`.

## State (2026-11-21, end of the night shift)
- `develop` = **4.4.0**, staging healthy (FTPS deploy, `POST /api/admin/migrate` ok). This shift shipped 3.21.1 (empty
  `on`), 3.21.2 (local MariaDB init), 4.0.0 (#334 L-T5, schema 5.0: logic per scene/experience, expressions, typed
  variables, Migration5 – staging migrated), 4.1.0 (#334 L-T6, schema 5.1, plugin API 3.1: ports from the specs),
  4.2.0 (#87 store per experience), 4.3.0 (#322 T2 `osct content export`), 4.4.0 (#322 T6 `osct delivery import`).
- #87: content moved to `osct/staging/osct/` (8844 files) and `osct/staging/demo/` (6104 files); old `staging/` and
  `demo/` stay until `--delete-old` (≈ 2026-12-21). `OSCT_CONTENT_BASE_URL` set on the GitHub environment *staging*
  (`…/osct/staging`); the repo-level value still says `…/staging` – production needs `…/osct/production` before its
  first deploy.
- Staging DB: Tilman gave MariaDB access (`server/.env` `STAGING_DB_*`, never print); `scripts/db/pull-staging.sh`;
  local PHP needs `-d extension=pdo_mysql`. Raw dump `server/db-dumps/staging-20261120-204638.sql` (git-ignored, real accounts).
- The staging MCP (`osct-mcp-develop`) is stale (`list_books` not found) – update only while no MCP process runs.
- Worktree `.claude/worktrees/agent-a5e702acc37ba4bd3` (branch `feature/87-store-per-experience`, merged) has a stale
  index (251 staged changes = the branch's old state); left in place, safe to remove once checked.
- Concepts: `agents/research/2026-11-20-logic-nodes-shared-concept.md` (§5.9 ports from the code, L-T15 preview,
  L-T16 graph fragments), `2026-11-20-logic-basic-nodes.md` (B1–B9; B2/B7 done in 4.0.0, B8/B9 largely in 4.1.0),
  `2026-11-20-importer-export-plan.md` (#322 T1–T9).

## Next
1. #322: the remaining tasks of the importer/export plan (T5 delivery endpoint, T8 MCP deliveries – branches exist,
   check their state –, T9 retire `import-delivery.ts`).
2. Logic follow-ups from L-T5/L-T6: set-param action, video play, engine events, audio node, plugin-level `uses`,
   the stage following `goto`; then basic nodes once Tilman decided B1/B3–B6.

## Waiting for Tilman
- #346 import/export (zip package, PDF/image quick starts, Start page): decisions 1–10 in the concept §5, drafts in `agents/design/import-export.html`.
- Basic nodes: B1, B3 (functions – agree the names with scutoons#702), B4, B5 (once, wait), B6.
- Demo: re-import with all 14 plugins (the local DB has 2), then export it into `fixtures/demo` (#322 decision (b)).
- #322 decision 2 (export archive).
- Remove the old GitHub variables (`CONTENT_BASE_URL`, `BUNNY_*` without `OSCT_`) – no workflow reads them any more.
- L9 for SCUTOONS; the XR idea (deck renderer + 8th Wall tracking) to debate.
