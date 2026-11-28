# OSCT Codex entry point

Read [CLAUDE.md](CLAUDE.md) for OSCT's project directives and [agents/ORCHESTRATION.md](agents/ORCHESTRATION.md) for its orchestration rules. For planned multi-agent work, follow the shared [multi-agent-efficiency skill](C:/Development/agents/skills/coding/with-project-management/multi-agent-efficiency/SKILL.md).

## Codex usage at the end of each round

Each independently metered worker files after every round, including planning, integration, review and fixes. Use the owning issue number from the dispatch in `mandymozart/osct` for `N`. Run this command from the worker chat and include the tracker project, ticket and session prefix from its live receipt in the handoff.

```powershell
python C:\Development\agents\costs\report_usage.py --project osct --issues N --role worker --note "osct#N — session <prefix> — round <round>: <work completed>"
```

Later rounds on the same ticket replay that rollout safely. Start a separate metered rollout when the owning ticket changes. Reconcile any existing mixed-ticket history against prior bookings before replay. The orchestrator verifies each worker receipt and reports its own coordination separately. See the [shared cost-booking skill](C:/Development/agents/skills/accounting/cost-booking/SKILL.md).
Keep that factual work summary with the receipt in each round's handoff so earlier rounds can still be checked after a cumulative replay.

## Workflow outcomes

For project `osct` (`mandymozart/osct`), use the shared [workflow booking procedure](C:/Development/agents/skills/accounting/cost-booking/references/workflow-booking.md) when dispatching or reviewing a plan, implementation, creative unit or other gated work. Carry the versioned unit and item through each handoff, record evidenced clock boundaries, and verify the gate and usage readback.
