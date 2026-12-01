# Orchestration and night shifts – OSCT's specifics

The general rules are workspace-wide: **`C:\Development\ORCHESTRATION.md`** (roles, resources, coordination between
projects, cloud sessions, the worker brief, merging, what needs Tilman, screenshots in the chat, lessons). Read it first.
This file adds what is special to OSCT. Where the last orchestrator left off: `agents/HANDOFF.md` (sessions are short, §1 "Fresh sessions"). Written after the first night shift, 2026-10-29/30 (1.26.4 → 1.36.x).

## Multi-agent efficiency

Follow the shared [multi-agent-efficiency skill](C:/Development/agents/skills/coding/with-project-management/multi-agent-efficiency/SKILL.md) with the workspace orchestration policy and OSCT's rules below. Use included-credit sessions for epic work and keep any limits and permissions specified for the run.

- Keep the driver context short. Record the approved queue and each handoff's role, ticket, starting commit, worktree, acceptance checks, result, candidate commit, evidence paths, and remaining gates. Use scripts or session and process handles for deterministic dispatch and waits. Wake the driver for completion, failure, a material state change, or an owner check-in. Keep detailed logs in files.
- Use scripts or ordinary models for routine coordination, implementation, and checks. Use stronger reasoning for high-risk contracts, migrations, data integrity, and reviews that need it. Give the independent reviewer a fresh, bounded brief with the approved scope, exact revisions, acceptance criteria, and evidence.
- Run one independent plan review and one independent build review per stage. Batch findings from each and allow at most one focused recheck of each. Record any surviving blocker and move to independent approved work. Run required suites at the stage gate and reuse applicable evidence tied to its tested revision. Keep targeted checks in the build loop.
- Track approved epic work as native GitHub sub-issues. Keep epic board status on the parent and put the current handoffs and blockers on the corresponding issues.
- When a review lands, post captioned screenshots inline in the review chat for confirmed visible behavior. Give the tested revision and concrete results for nonvisual behavior, and call out any owner decision or remaining gate.
- Use [COST-TRACKING.md](COST-TRACKING.md) for the usage ledger. At accepted-step and stage boundaries, record included usage by model, reasoning effort, role, and ticket. Record available cached input, uncached input, output, accepted steps, and full-gate runs. Compare usage per accepted step, review count, and elapsed time on similar stages. Mark unavailable usage figures as unavailable and keep subscription usage separate from list-price estimates.

## Branches, merging, versions
- No PRs: workers push a branch, the orchestrator merges into `develop` with `--no-ff` after green CI (Tilman,
  2026-10-29). `develop` deploys to staging (osct.porschuetz.de); `main` is production and needs Tilman.
- Branch prefixes: `feature/`, `bug/`, `hotfix/` only (RULES #26).
- Bump: what bumps is RULES #23 (features and every content schema change MINOR, fixes, chores and shipped docs
  PATCH, `agents/` / `docs/` / `*.md` alone none). The version lives in `client/`, `scripts/` and `mcp/`
  `package.json` (and lines 3 and 9 of their locks), `server/api/src/Version.php` and `VERSION` in `mcp/src/user.ts`;
  `bash .github/scripts/check-version.sh --strict`.
- A worker's new content schema row in `docs/content.md` has `next` as its app version; the orchestrator fills it.
- Board: the OSCT project (`gh project … 5 --owner mandymozart`), lanes Backlog → In progress → Review on staging.
  Closing an issue on `develop` needs a comment (develop is not the default branch, `Fixes #N` doesn't close it).
- After the deploy: `https://osct.porschuetz.de/api/health` shows the version; both "Deploy staging" runs are green.

## Contracts a worker must know
- Content schema: any change in `shared/` bumps the schema – MAJOR or MINOR (RULES #10) – then `npm run schema:lock`;
  `shared/api/` (the API's answers and rules) is outside the lock. A MINOR never breaks an older app: it only adds what
  an older app's engine can skip (`engine/src/content/forward-compatible.ts`, #220) – a change it cannot skip is a MAJOR.
- SQL: every named parameter once per query (MySQL refuses repeats, #161); LIKE through `Db::contains` +
  `ESCAPE '!'`. CI runs the API test on SQLite and MariaDB (#168); locally `docker compose up -d db`.
- The editor runs on SvelteKit 3 since 1.35.2: imports `#lib/…` with extension, links through `resolve()`.
- `verbatimModuleSyntax` is on everywhere since 1.36.1: type-only imports as `import type`.
- Install with `npm ci`; a new dependency with `npx npm@latest install` (local npm 11.4.2 crashes on peer deps).
- PHP: `/c/php/php-8.3.24/php`.

## Checks per area (one at a time)
- editor: `npm run check`, `npx vitest run` (and `npm run build` for config changes)
- client / engine: from `client/`, `OSCT_CONTENT_DIR=fixtures/content npm --prefix ../scripts start`, then
  `npx tsc --noEmit` and `npx vitest run`
- scripts: tsc, vitest · mcp: tsc, vitest (PHP on PATH for the e2e test) · server: `php server/tests/api-test.php`
- plugin API stubs: `npm run plugin-api -- --check` in `editor/`

## Running the editor for screenshots (workers that need a look)
- PHP API from the main checkout `C:\Development\osct\osct` (its local SQLite holds the demo book `demo` and the test
  account): `php -S 127.0.0.1:8080 -t server server/api/index.php`.
- The reader's dev server serves the demo's media and plugins: from the main checkout's `client/`,
  `npx vite --mode http --port 5174 --strictPort --host 127.0.0.1`.
- The worker's own editor: `npx vite dev --port <518x> --strictPort --host 127.0.0.1` in its worktree's `editor/`.
- Sign in with the local test account `editor@osct.test`: `POST /api/auth/request`, the code from the newest mail in
  `var/mail/mail.log` (the subject starts with it; `server/api/db/mail.log` until the API's first start after #197
  moved it), `POST /api/auth/verify`; localStorage key
  `osct-editor-session`. Never commit the code or token; sign out at the end.
- Headless Edge over CDP (`--headless=new --remote-debugging-port=<93xx> --user-data-dir=<temp>`) and a small Node 22
  script: `Page.addScriptToEvaluateOnNewDocument` for the token, `Emulation.setDeviceMetricsOverride` (and touch) per
  width (360 / 768 / 1280).
- Edits save themselves (#259): take every trial edit of the demo draft back with *Undo edits* before leaving the page
  (a reload forgets what it goes back to), or type the old value back. Re-importing book `demo` from
  `https://buildingfictions.b-cdn.net/demo` is allowed (local test data).
- The S22: `adb` (PowerShell), `adb forward tcp:9444 localabstract:chrome_devtools_remote` (Chrome or Brave), CDP
  `Input.dispatchTouchEvent` for gestures; the local editor reaches it through `adb reverse` (the editor dev server
  listens on IPv6 only – forward 127.0.0.1 to `[::1]`).

## Ports in use when OSCT runs at night
8080 API · 5174 reader · 5175–5199 editors · 9333–9399 headless Edge · 9444 the phone's DevTools. Tell the other
project's orchestrator before taking others.
