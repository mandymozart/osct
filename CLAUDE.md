# OSCT – Agent entry point

AR companion app for Kévin Bray's book *Onion Skin & Crocodile Tears*: the reader app in `client/`, the engine it
shares with the editor in `engine/`, the editor in `editor/`, content build and osct CLI in `scripts/`, accounts and
editor API in `server/`, the MCP server in `mcp/`, shared content contract in `shared/`. The book content
lives outside the repository (`OSCT_CONTENT_DIR`); `fixtures/content/` is the test fixture.

Before working, read:
- `agents/RULES.md` – project rules (stack, naming, versions, issues, what must not be removed)
- `agents/PLAN.md` – the restructuring plan (phases, checkboxes, open decisions)
- `agents/MEMORY.md` – dated decisions and open items
- `agents/archive/` – closed history moved out of PLAN.md and MEMORY.md (verbatim; read only to look something up, see its README.md)
- `agents/SCENES.md` – the scene concept (an experience is an ordered list of scenes with surfaces; replaces page numbers, #307)
- `agents/STRATEGY.md` – where this goes: scutoons-animus-ar, a white-label core; data sovereignty (milestone 2)
- `agents/ORCHESTRATION.md` – OSCT's specifics for orchestrating sessions and night shifts (the general rules: `C:\Development\ORCHESTRATION.md`)
- `C:/Development/agents/skills/coding/with-project-management/multi-agent-efficiency/SKILL.md` – shared efficiency skill for planned multi-agent work, queue driving and review
- `agents/HANDOFF.md` – an orchestrator session starts here: where the last one left off, what is next, what waits for Tilman
- `agents/DESIGN.md` – measured design spec (colors, gold gradient, sizes, buttons) – before any styling
- `agents/reference/README.md` – design PDF, rendered frames and extracted placeholder images
- `README.md` – the index of `docs/` (architecture, content, CDN, server, deploy, i18n, tests)

First, before any edit: find or create the session's GitHub issue, put it in its lane on the OSCT board and
start the session title with its number (`#N …`) – `agents/RULES.md` #30.

While working:
- Tick items in `PLAN.md` as they land (`[~]` in progress, `[x]` done).
- Bump the version and add an entry to `docs/CHANGELOG.md` for every shipped change (`RULES.md` #23 – changes
  only in `agents/`, `docs/` or `*.md` need no bump).
- Add new decisions to the top of `MEMORY.md` with a date; add rules to `RULES.md`.
- Never remove a feature, page, component or manager that the plan does not list as removed.
  If something seems obsolete, add it as an open item in `MEMORY.md` instead.

For a dispatched or reviewed workflow unit, follow the [workflow outcome booking instructions](AGENTS.md#workflow-outcomes).
