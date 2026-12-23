# Pairing Buddy

Your pair programming companion for test-driven development and clean architecture.

A Claude Code plugin that enforces TDD, SOLID, and Clean Code practices. Plan features with tracer bullet methodology, design UX systems, and build with full TDD workflows. Human review checkpoints keep you in control.

## Installation

```bash
/plugin marketplace add pairingbuddy/pairingbuddy-marketplace
/plugin install pairingbuddy@pairingbuddy-marketplace
```

### Channels: stable and experimental

Pairing Buddy comes in two channels, two plugins in the same marketplace:

| Plugin | Installs from | What the tag passed first |
|--------|---------------|---------------------------|
| `pairingbuddy` (stable) | release tags `vX.Y.Z` only | the full test suite and a smoke run, and the release was cut with a CHANGELOG entry |
| `pairingbuddy-experimental` | tags `vX.Y.Z-exp.N` only | the full test suite and a smoke run. New work lands here first, so it changes more often and may still have rough edges |

The marketplace pins each plugin to one tag, so neither ever installs from an untagged commit. Both are invoked the same way, `/pairingbuddy:code`, `/pairingbuddy:plan` and `/pairingbuddy:design-ux`, so nothing you type changes when you switch.

Only one channel can be on at a time. With both on, Pairing Buddy says so at session start and refuses every prompt until you turn one off.

**Switch to experimental** (in a terminal, then restart Claude Code):

```bash
claude plugin marketplace update pairingbuddy-marketplace
claude plugin disable pairingbuddy@pairingbuddy-marketplace && claude plugin install pairingbuddy-experimental@pairingbuddy-marketplace
```

Without the stable plugin installed, run only the `install` part.

**Switch back to stable:**

```bash
claude plugin disable pairingbuddy-experimental@pairingbuddy-marketplace && claude plugin enable pairingbuddy@pairingbuddy-marketplace
```

Claude Code has no single command that swaps two plugins, so each switch is one line of two plugin commands. After the first switch, experimental is installed, and later switches to it use `claude plugin enable` in place of `install`. Run `claude plugin update pairingbuddy-experimental@pairingbuddy-marketplace` to move to a newer experimental tag.

## Usage

### Code

```
/pairingbuddy:code <describe what you want to build or fix>
```

The orchestrator classifies your task and runs the appropriate workflow:

| Task | Workflow |
|------|----------|
| **New feature** | Enumerate scenarios → Write failing tests → Implement → Refactor |
| **Bug fix** | Write regression test → Fix → Verify |
| **Refactoring** | Verify tests pass → Scope changes → Refactor → Verify again |
| **Spike** | Exploratory coding without tests (research and prototyping) |

Supports plan execution mode: point `/code` at a plan MD file and it iterates through tasks with automatic checkbox tracking and Claude Code Task visibility.

**Run it in Claude Code's auto mode.** There is no separate flag: auto mode is what lets a gate pass by itself when its evidence is complete. In manual mode the cost is yours to pay: you approve each workflow start in a permission dialog, and every gate stops and waits for you to type its approval at the prompt.

#### Fewer prompts

The first run in a project asks once before each stage starts ("Run a dynamic workflow?"). That prompt is your consent to spend tokens on the stage, so pb never answers it for you. Pick "Yes, and don't ask again" and later runs in that project start their stages quietly.

pb allows these by itself, with no prompt:

- Its own CLI calls (`node <plugin>/cli/pb.mjs <verb>`) in their bare form, with no `cd`, `;`, `&&`, pipe, quotes or redirect: before a run, `status`, `unit open`, `unit status`, `run open` and `plan next`; during a run, every verb but `publish` and `pr refresh`, which ask each time because they reach GitHub.
- Loading its internal stage skills, such as `pairingbuddy:intake`, which only load instructions.

In auto mode a stage start that passes pb's stage-order checks is allowed by pb itself, since auto mode has no prompt to give your consent in and a classifier denial would stop the run.

#### A night on its own

To leave a run going overnight, close the interactive session and start pb's supervisor from the repo, in a plain terminal you leave open:

```
node <plugin>/cli/pb.mjs human watch --session <session id> --plugin-dir <plugin>
```

It runs the session headless in auto mode and starts it again whenever a turn ends with work left: after a usage limit resets, after an API outage (backing off), or straight away. It stops on what only you can fix (the account, the login) and ends when pb says nothing can go on without you; then everything waiting is in `/pb-questions`. Keep the Mac awake (`caffeinate -dims`).

Its skills and agents look at files with Read, search with Glob and Grep (or one plain `find` or `grep` where a Claude Code build leaves those out) and keep Bash to one plain command, so a compound shell command does not stop a run on a prompt.

### Plan

```
/pairingbuddy:plan
```

Produces a sequenced, TDD-ready task list using tracer bullet methodology:

1. **Discover** — Brainstorm requirements with adaptive Socratic questioning
2. **Structure** — Analyze/create/update architecture documents
3. **Decompose** — Break into thin end-to-end tracer bullet slices
4. **Sequence** — Write rich, self-contained task descriptions with checkboxes

Output is a markdown plan document ready for `/pairingbuddy:code` execution.

### Design UX

```
/pairingbuddy:design-ux
```

Creates production-ready design systems with three-tiered token architecture:

1. **Explore** — Establish domain grounding and design intent
2. **Architect** — Make strategic layout, color, and typography decisions
3. **Generate** — Produce three-tier tokens (global → alias → component)
4. **Build** — Create preview and example HTML with Playwright feedback
5. **Critique** — Evaluate using 6-pass UX analysis framework
6. **Validate** — Check structural correctness of all artifacts

### Solo Mode

```bash
node /path/to/pairingbuddy/cli/pb.mjs human watch --plan plan.md --plugin-dir /path/to/pairingbuddy
```

Solo Buddy runs a plan file unattended: `pb human watch` drives a normal headless session under the auto gate policy, with the normal workflows. Run it from your project's checkout. It works in a new worktree beside the checkout, on the branch `solo/<plan name>`.

| Option | Description |
|--------|-------------|
| `--plan <file>` | The plan to run |
| `--session <id>` | Go on with an existing session instead of starting a plan |
| `--plugin-dir <path>` | Use a specific plugin directory |
| `--hours <n>` | How long to watch |
| `--use-api-key` | Bill to API key instead of Max/Pro subscription |

**Operational notes:**

- It refuses to run on `main`, `master` or a protected branch.
- On macOS it runs `caffeinate -i` while it runs, so the Mac does not idle sleep.
- It unsets `ANTHROPIC_API_KEY` unless you pass `--use-api-key`.
- When it ends, it writes a short summary of what got done, what is parked and the open questions, and prints where it is.
- Plan checkboxes are the durable state: run it again with the same plan to go on.

## Documentation

- [Architecture](./ARCHITECTURE.md) - Design philosophy and system structure
- [Contributing](./CONTRIBUTING.md) - Development setup and release process
- [Changelog](./CHANGELOG.md) - Version history

## Support

- **Issues**: [GitHub Issues](https://github.com/pairingbuddy/pairingbuddy/issues)
- **Marketplace**: [pairingbuddy/pairingbuddy-marketplace](https://github.com/pairingbuddy/pairingbuddy-marketplace)

## License

MIT License - see LICENSE file for details © 2025 Alberto Prieto Löfkrantz

---

*Built by [Alberto Prieto Löfkrantz](https://albertoprietolofkrantz.dev/)*
