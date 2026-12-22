# Claude Code Context

Pairing Buddy is a Claude Code plugin that orchestrates TDD workflows through specialized agents.

## Quick Reference

**Run tests:**
```bash
uv run pytest
```

**Run mod tests:**
```bash
claude plugin test .
```

**Run specific test file:**
```bash
uv run pytest tests/agents/test_agent_structure.py -v
```

**Lint and format:**
```bash
uv run ruff check .
uv run ruff format .
```

## Architecture

See [ARCHITECTURE.md](./ARCHITECTURE.md) for:
- Design philosophy (WHAT vs HOW separation)
- Testing strategy (BDD outer-to-inner, test layers pyramid)
- Agent and skill structure (36 agents, 21 skills)
- State management via JSON files (64 schemas)
- Spike workflow (exploratory coding without TDD)
- Planning workflow (tracer bullet methodology)
- Design UX workflow (design systems with three-tier token architecture)
- Extensibility patterns

## Project Structure

```
pairingbuddy/
├── agents/           # Plugin agents (36 total, invoke via Task tool)
├── skills/           # Skills (21 total, run in main context)
│   ├── coding/       # TDD orchestrator skill
│   ├── planning/     # Planning orchestrator skill
│   ├── designing-ux/ # Design UX orchestrator skill
│   └── */            # Reference skills (writing-tests, etc.)
├── contracts/        # Single source of truth
│   ├── agent-config.yaml    # Agent definitions
│   ├── skill-config.yaml    # Skill definitions
│   └── schemas/             # JSON schemas for state (64 total)
├── cli/              # The pb command line (pb.mjs) and the mod test runner
├── workflows/        # Built stage workflow scripts, one per stage
├── workflows-src/    # Sources the stage workflows are built from (shared/, stages/)
├── hooks/            # Claude Code hooks (SessionStart, PostToolUse)
├── mod/              # Claude Code mod (register.tsx, commands.ts, band.tsx, pane.tsx, view.ts, inputs.ts, poll.ts, alert.ts, pane-open.ts, report.ts, plan-page.ts, answer.ts, published.ts, ask.ts, assets/, *.test.tsx, testing/, fixtures/); writes only reports/, isolated from the shell hooks
├── shared-node/      # Pure ESM shared by the CLI, hooks, workflows and the mod (labels, ledger, stage graph, glance, plain names, gate-passed rule, baseline judging, now-building block, end state, stacking rule, plan window and page, what the plan runs now, cap on unfinished units, pane height budget, the one look of every HTML page)
├── commands/         # Slash commands (/pairingbuddy:code, /pairingbuddy:plan, /pairingbuddy:design-ux)
└── tests/            # Structural tests (~2114)
```

## Key Conventions

### Agents
- Agents define WHAT to do, not HOW (language-agnostic)
- Skills provide language/framework-specific HOW
- Each agent reads input JSON, performs one operation, writes output JSON
- State files live in `.pairingbuddy/` at target project root
- State is cleaned at task start (except `test-config.json`, `doc-config.json`, `git-config.json`, `human-guidance.json`; the `.pairingbuddy/reports/` folder is kept too, with `reports/runs/`, where pb keeps each ended run for the report of its whole task)

### Configuration
- `contracts/agent-config.yaml` is the single source of truth for agents
- `contracts/skill-config.yaml` is the single source of truth for skills
- Tests validate implementations match these contracts

### Testing
- Tests validate structure and contracts, not agent behavior
- Agent behavior is LLM-driven and not deterministically testable
- Structural tests are parameterized over config files
- Workflow control flow is tested by the JS harness `tests/js/harness.mjs`, run through `tests/test_js_suite.py`

## When Modifying

### Adding an Agent
1. Add agent definition to `contracts/agent-config.yaml`
2. Create agent file in `agents/<name>.md`
3. Register in `.claude-plugin/plugin.json`
4. Add schema if new input/output needed in `contracts/schemas/`
5. Run tests: `uv run pytest tests/agents/ -v`

### Adding a Skill
1. Add skill definition to `contracts/skill-config.yaml`
2. Create `skills/<name>/SKILL.md`
3. Add reference files if needed (reference.md, etc.)
4. Run tests: `uv run pytest tests/skills/ -v`

### Modifying Schemas
1. Update schema in `contracts/schemas/`
2. Update inline schema in relevant agent markdown files
3. Run `uv run pytest tests/agents/test_agent_schemas.py -v`

## Common Pitfalls

- **Don't add language-specific instructions to agents** - Put them in skills instead
- **Don't modify agent behavior without updating config** - Tests will fail
- **Don't forget to register new agents in plugin.json** - They won't be invocable
- **Keep definitions in sync** - Test terminology must match `contracts/test-terminology.yaml`
- **Focus warning is mandatory** - All agents must include the laser-focused warning from `agent-config.yaml`

## Changelog Convention

This project follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

**When making changes:** Add entries to the `[Unreleased]` section as you work. This accumulates changes between releases.

**When releasing:** Move the `[Unreleased]` content to a new versioned section (e.g., `[0.3.0] - 2025-12-17`).

## Releases

See [CONTRIBUTING.md](./CONTRIBUTING.md) for the full release process.

**Quick reference:**
1. Update version in `.claude-plugin/plugin.json`
2. Update `CHANGELOG.md` (move Unreleased to new version)
3. Commit: `git commit -m "Bump version to X.Y.Z"`
4. Tag: `git tag -a vX.Y.Z -m "Release description"`
5. Push: `git push origin main && git push origin vX.Y.Z`
