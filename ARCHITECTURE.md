# Pairing Buddy Architecture

> Your pair programming companion for test-driven development and clean architecture.

## Table of Contents

- [Overview](#overview)
- [Design Philosophy](#design-philosophy)
- [Architecture](#architecture)
  - [Components](#components)
  - [Orchestrator-Agent Pattern](#orchestrator-agent-pattern)
  - [State Management](#state-management)
  - [Flow](#flow)
- [Testing Philosophy](#testing-philosophy)
  - [RED-GREEN-REFACTOR Cycle](#red-green-refactor-cycle)
  - [Test Terminology](#test-terminology)
  - [FIRST Principles](#first-principles)
  - [Four-Phase Test Structure](#four-phase-test-structure)
  - [Test Status Verification](#test-status-verification)
- [Testing Strategy for Pairing Buddy Itself](#testing-strategy-for-pairing-buddy-itself)
  - [BDD Approach: Outer to Inner](#bdd-approach-outer-to-inner)
  - [The Test Layers Pyramid](#the-test-layers-pyramid)
  - [Contract-Driven Development](#contract-driven-development)
  - [Test Catalog](#test-catalog)
  - [What We Test vs What We Don't](#what-we-test-vs-what-we-dont)
- [What is Implemented](#what-is-implemented)
  - [Agents](#agents)
  - [Skills](#skills)
  - [JSON Schemas](#json-schemas)
- [Extensibility](#extensibility)
- [Solo Mode](#solo-mode)
  - [Design for Extension](#design-for-extension)
  - [Adding Language/Framework Support](#adding-languageframework-support)
  - [Future Extensions](#future-extensions)
- [Key Design Decisions](#key-design-decisions)

---

## Overview

Pairing Buddy is a Claude Code plugin that orchestrates Test-Driven Development (TDD) workflows through specialized agents. It migrated from a nested skill-based architecture to a flat agent architecture with Python pseudocode workflows and JSON contracts.

**Core principle:** A skill acts as orchestrator in the main context, invoking self-contained plugin agents via the Task tool. Agents communicate through JSON state files, creating a predictable, testable, and extensible system.

---

## Design Philosophy

### Separation of Concerns: WHAT vs HOW

**Agents define WHAT to do at a high level.** They do NOT include:
- Language-specific syntax (e.g., pytest patterns, JUnit annotations)
- Framework-specific patterns (e.g., Arrange-Act-Assert, Given-When-Then)
- Testing strategies (e.g., "use mocks", "use fixtures")
- Implementation details (e.g., "use parameterized tests")

**Skills provide language/framework-specific HOW via progressive disclosure.** This enables:
- **Extensibility by design**: Add new languages (Java, JavaScript, Go) without changing agents
- **Framework flexibility**: Support multiple testing frameworks (pytest, unittest, JUnit, Jest)
- **Separation of concerns**: Agent logic is stable; skill content evolves

### TDD as First-Class Citizen

The entire architecture is built around the RED-GREEN-REFACTOR cycle:
1. **RED**: Write failing tests first (tests should fail because production code doesn't exist or doesn't match spec)
2. **GREEN**: Write minimal code to make tests pass (no gold-plating)
3. **REFACTOR**: Improve code quality while keeping tests green

### Human Checkpoints

The system includes human review points to prevent:
- Runaway automated changes
- Infinite refactoring loops
- Coverage loss during refactoring
- Misaligned implementations

### Four Principles

**One stall rule.** pb stops only when tries make no progress: `STALL_AFTER` tries in a row that left no fewer failing
(`stallAfter` in `shared-node/limits.mjs`), and futile-rerun (identical inputs are never rerun) is the only other rule.
A retry must bring something new: a step's try refused as the one before it while nothing that feeds it changed, or one
that names its blocker again, ends that step's tries at once (`repeatsLast` in `cli/pb.mjs`), whatever the step. pb fixes
its own seeing inside the checkpoint first (a runner for a test file, the file a covering runner takes, a test name escaped
for its runner's pattern flag), so what is left goes the usual way: a test to the build's end, a tidy left as is.
No other count ends a loop: no stage stops on how many agents it spawned, every high finding gets a refuter, the early
full suite after a GREEN runs again while the failures outside the task get fewer (`earlySuiteDue` in
`shared-node/full-suite.mjs`), and reworks born of a review have limits of their own (Rework limits, below). A parked
unit is taken up again by futility alone: only for a cause it was not tried for yet (`retryCause` in
`shared-node/auto-route.mjs`).

**Auto mode has one definition.** Auto mode means no human answers in this session: Claude Code's auto permission mode, the
auto gate policy, `claude -p`, or a Solo run (`isAutoMode` in `shared-node/auto-mode.mjs`). The hooks read the session's
permission mode through it; the gate hook records the verdict on the ledger, and the CLI reads only that (`autoRunOf`), so
an env var set on a Bash call is no one's word. In auto mode pb keeps going as far as it can; outside it a stop is fine,
since Claude Code asks the human anyway.

**A unit that cannot get fully green never blocks the plan.** No parked unit blocks the units that depend on it: a unit
that is not green keeps its green part, `pb unit park` records its last green commit (`lastGreenSha`,
`shared-node/full-suite.mjs`), and a dependant opens there, never on the red tip, with a doubt pb decided that names what
it was built without (`partParentDoubt`, `shared-node/stack.mjs`), for the end review.

**Never spend a model call to run a command.** Every pb command a stage runs rides on an agent the stage spawns anyway:
as the agent returns, the `runner-return` hook runs the commands that follow it under the return's key and puts pb's
record in the return (`pb_call`), which the stage reads as the step's answer (`judgingCommands` in
`shared-node/call-results.mjs`: a checkpoint, a snapshot, the docs step with the full suite and the finish, a lint, the
build's finish after a coverage check with no gap, the rollback of a fix its check did not keep). A stage's opening
commands ride on its first call, which reads its args (`OPENING`). A runner agent runs only what nothing rode: the call
that reads a stage's args (answered whole by the hook), a stage's finish after a review, and the rare paths (a stop, a
send-back, a long job still running). `tests/js/agents-per-task.test.mjs` counts the agents of a new feature of ten
tests, stage by stage, and fails when the count grows.

**Review once per task, not per test.** The safety net is the one review of a task: no TDD cycle has a review of its own.

**One fixer per review, checked once.** Every finding of a review that stands goes to one fixer, whose fix one course
check judges: kept, kept but for a missed finding (its lens is left as is), or rolled back. Nothing is retried, and what
the fix does not answer is left as is for the human at the gate (`fixLoop` in `workflows-src/shared/fix-loop.mjs`). A fix
pb refuses as new behaviour drops none of its findings: each, with what the fix declared, goes on by what it changes
(`workRoute`), to the build or the refactor route (`assertNoEdgeBehaviour` in `cli/pb.mjs`; Progress rule 5). Only
a high finding gets a refuter (`rankLensReturns` in `shared-node/lens-merge.mjs`): every other finding stands as
said.

**Plan to PRs unattended: the human comes in at the end.** From plan to a list of pull requests (or a stack) pb never waits
on the human. In auto mode G:type takes the classifier's type, the gate record keeps what it stood on, and the classifier's doubt is a
decision pb made on the unit's questions, so the draft shows it; a test whose
rebuilds stopped making progress is cut by pb (recorded, listed as a check a person still runs, reversible at the end);
a runner with no selector whose command pb knows gets one, applied as a recorded config change; what pb's own proof left
changed pb puts back from git; and pb creates a plan's base branch itself (it holds only the trunk's commits), while a
moved trunk never holds the plan between units. A gate the human answered with words of their own is pb's to decide
in auto mode (`pb gate eval`: their words become guidance, the gate passes as the policy passes it, its record keeps what
they said, and the end review lists the decision); a checkout pb cannot make ready opens its unit with the problem as a
doubt pb decided, so the units that do not depend on it go on; and `pb human watch` takes over a run whose owner
session's process is gone from this host. Every decision pb would ask is decided by pb and recorded: a question takes one
of its own offered options (what pb was handed, such as the session's recommendation, else the first option, else to go
on as the task says: `pbAnswer` in `shared-node/questions.mjs`; pb never matches the human's earlier answers to a new
doubt by shared words, which answered doubts with replies about something else; what the human decided reaches every
step in the task, the plan and the guidance, and never another question's or unit's text: a doubt whose words name
another unit is answered as the task says, and another unit's work the unit needs is the plan's `Depends on` line, a
restack `pb plan next` raises: `restackAct`, carried out between tasks by `pb unit rebase --onto`; outside auto mode the
human is asked first), written into
the task (`writeDecision`, `shared-node/task-decision.mjs`); a config change pb derives (a runner for a test file no runner
takes, setup or fix commands, generated entries, any `pb config propose`) is applied at once and known to every pin. A
runner pb adds owns only what it was added for: the nearest folder above the file with a package manifest, else the file's
own folder, its id that folder's path (`runnerFor` in `shared-node/ready.mjs`); and a change stands, so pb never applies
a runner under a key a config change already decided, a removal included (`withRunners` in `cli/pb.mjs`). A test file
the tree holds that no runner takes, and pb adds none for, holds up only its own tests (Progress rules 0 and 2): they are
set aside with no agent (`rows.aside`, `takenRows` in `shared-node/test-run.mjs`), every other test builds, and the
build's end settles them as tests that never ran here, naming the file and the runner it lacks; a file the tree no longer
holds needs no runner and is named nowhere. Its
caps bound the work and never stop a plan: `pr.stack_depth` defaults to 100, and at a cap pb waits for
earlier work to finish, never asks. One publish rule for every unit under auto: once G:publish passes, the unit's pull
request opens as a draft at once (`gh pr create --draft`, stacked as always), its body listing what pb decided and the checks
only a person can do (How to test locally), so CI runs and the human sees every draft on GitHub in the morning; what pb
decided never holds a unit (G:publish weighs the unit's questions only outside auto, `queueReason`). pb keeps the drafts in
`run/drafts.json` (`shared-node/drafts.mjs`), in the project's store (the main checkout's, see Plan store). The human comes in at the end only, with one approval: "Mark all ready" in
`/pb-questions` (`pb human ready all`) marks every draft ready for review, parents first. Words typed there as
`<unit>: what to change` reverse a decision: that draft waits, and `pb status --action` names its fix (`pb unit fix`),
which goes to the same draft. Genuinely stuck never waits on the human either (Progress rule 4): a stuck unit whose
retries brought nothing new (`retryCause`) is settled by pb before anything else moves (`settlesItself` in
`shared-node/parked-view.mjs`). `pb unit switch` ends its stuck run, moves its branch back to its green work (its ended
tasks; what the run built past them is kept under a rollback ref; never under the commit where it takes its base in, the
base merge and its mend, which are not its work: `greenWorkAt`), records its open tasks as skipped by pb (a park every reader of the plan reads the same way, `planTextNow`, so the settle,
publish and `pb plan next` agree on what is left), and names
the open part as a decision pb made (`decideInUnit`), so it publishes its green part as a draft whose body lists the
open part under "Likely defects left for review"; a unit with no ended task stays parked with its doubt
(`tests/js/stuck-unit-draft.test.mjs`, `tests/js/auto-settles-parked.test.mjs`). `/pb-questions` offers each config change to keep or reverse. The secret, credential and
personal-data safeguards run before the draft push as before any push: a hit holds only that unit. Outside auto the human
approves each publish at G:publish, which lists what pb decided and changed (`endReviewFacts` in `shared-node/gates.mjs`). Every ask
fits the question box: one builder (`shared-node/bounded-ask.mjs`) bounds each gate question and every /pb-questions dialog,
its full detail on the page it names. Every decision can be given whenever the human is there and is kept until pb needs
it: a unit's leak hits are one decision, kept by fingerprint (`tests/js/every-ask-answerable.test.mjs`).
`tests/js/plan-to-prs-unattended.test.mjs` runs a plan with a missing runner, a stack deeper than 3 and a rework question
to its end with no human answer, and tests each kind of decision. pb runs its own commands, and a check stays only when it
protects the user's code or the human's decisions: pb never stops on its own bookkeeping (which older test a case names, a
recount of its own records, a reply it could not read, a stall of its own session, a body it lost). Whose dirty file is one
rule: what pb's own test runs wrote is put away, and every other dirty file is the human's, never touched and never a
reason to refuse.

**Nothing approved unseen.** pb never asks the human to approve, keep or reverse something without showing, on screen and in
plain words, what it is and why. One function builds that summary from the stored record (`approvalSummary` in
`shared-node/approval-summary.mjs`): a config change reads "file › key: old → new. Why: reason", its values in short form
(a runner as its command, folder and pattern); a plan base step reads why it is due and what pb pushes. Every approval line
comes with it: `pb config propose`'s output, G:publish's end review, /pb-questions (with Keep it and Reverse it, so the
human answers in the dialog), the questions page and the report. `pb human config show [<n>]` prints the changes waiting
for the review again; it only reads, so the session may run it. `tests/js/approval-summary.test.mjs` greps that no source
builds a `human config reverse`, `human base` or `human cut-test` line without the summary beside it.

**One door.** Everything the human answers is an item /pb-questions offers as plain choices, with its summary, and
picking one runs the pb human verb. One function maps a verb to its choice (`doorChoice` in `shared-node/human-door.mjs`),
and `doorItems` lists the items beyond the questions and the parked units: the config changes pb made, the run's gate (or
a gate the human answered stop at), and the actions of a kept refusal (`run/human-wait.json` `actions`: a base step, a
[HUMAN] task, an accept, a cut, a leak). pb's messages never print a `!… pb human …` line: `humanCommand` returns the
choice and where (`"Create the base" in /pb-questions`) and records the verb, which `runVerb` keeps as the wait when its
refusal names it; the raw line (`humanLine`) stays on the record and in the report. What the human starts themselves runs
from `/pb-questions done <n>`, `skip <n> <why>`, `accept`, `adopt` or `allow <folder>`; `/pb-questions <kind>` asks only
that kind. A parked unit's [HUMAN] task is asked with "I did it" (`pb human parked <id> done`).
`tests/js/human-door.test.mjs` checks each kind's choice and verb, and greps that no source but the report names one.

**One source per fact.** Each fact pb acts on has one place it lives and one function that reads it. Every check, verb,
hook, workflow and the mod reads it through that function. A copy kept for speed is derived from the source and never
written on its own. `tests/js/one-source.test.mjs` greps that only the one function reads each source:

| Fact | Where it lives | The one reader |
|---|---|---|
| The task's text, answers included | `ledger.task` | `stageArgs` (`shared-node/stage-args.mjs`): a stage's first call (`pbStart`) reads its args from pb, answered by the runner-return hook, so whatever the session relays is never read |
| The attempt and plugin root a stage runs at | the ledger and pb | `stageArgs`, through the same first call; the tap records a stage's run by its name alone |
| A config change pb knows of (applied, accepted, or the human's own edit) | `run/config-known.json` | `isKnownConfig` (`shared-node/config-known.mjs`): every pinned-hash check, the run's, the unit's and publish's, from the pin the run or unit opened with |
| Which stage may start now | the ledger, the task type's graph and gates, the unit's base | `nextStart` (`shared-node/next-start.mjs`): `pb status` names that start and the gate lets only it through |
| Whether a plan task is done | its plan box (ticked, or skipped), with pb human task done's mark beside it | `taskDone`, `handDoneTitles` and `humanRecorded` (`shared-node/plan.mjs`), over the unit's tasks as `readUnitPlanTasks` (`shared-node/next-unit.mjs`) reads them: the plan views, the plan verbs, publish and the G:publish facts |
| Behaviour with no test | `tests.edgeGaps` (task end joins the scenarios the coverage check and the review left, `withUntestedGaps`; a decision written into the task once its test list exists adds its behaviour as `decision-<n>`, `shared-node/task-decision.mjs`) | `edgeGapStates` (`shared-node/edge-behaviour.mjs`): status, the build's hand-off, task end's send-back and the doubts G:publish lists |
| A parent PR closed without merging | the PR state gh gives | `closedParentReason` (`shared-node/stack.mjs`), at unit open and at the unit's status |
| Conflict markers left | the unit's recorded merges and the tracked files | `conflictHold` (`shared-node/unit-end.mjs`): the publish run's open and pb publish |
| The task's type | G:type's answer on the typed task | G:type (`selectorReason` names a missing selector there); run open guesses none from a branch name |
| Whose dirty file this is | `tree.written` in the ledger (what pb's own test runs wrote) | the files there are pb's, put away (`putAwayWritten`, at task end and publish); every other dirty file is the human's, never touched and never a reason to refuse, and holds only a merge or rebase of the unit (`dirtyHold`, `shared-node/auto-route.mjs`) |
| Whether the session may ask the human | pb's next step for the session (`shared-node/auto-read.mjs`) | `workCanMove` (`shared-node/auto-route.mjs`), read by the gate's `questionDenial` and the Stop hook alike: under auto nothing is asked while work can move, and carrying the guidance over always can |
| What a G:publish approval binds | the gate record's `changeId` (with title, body, labels, coordination, base and target) | `changeMoveReason` (`shared-node/approval-carry.mjs`): the gates' void check, the answer's binding and a pure rebase's push |
| Everything that waits on the human | the unit's `questions` (`run/plan-questions.json` with no unit open), each with a `kind`: question or note; the config proposals are the project's, in `run/proposals.json`, which no run's or unit's end removes, each numbered once and never renumbered; an older `unit.openNotes`, `run/config-proposals.json` and queued proposals are folded in on read (`healHumanQueue`) | `readQueue` (`shared-node/unit-files.mjs`, the mod's in `mod/inputs.ts`) puts the store's proposals in the record (`withProposals`), read by `humanQueue` (`shared-node/human-queue.mjs`): pb human config, the pane, the band, /pb-questions, the questions page, the report and G:publish (`queueReason`); only a question can be answered or settled |
| The scenarios the build stands on | `stages[code-scenarios].handedOn` | `scenariosKeyOf` (`shared-node/standing-scenarios.mjs`) |
| The task's test rows, renames applied | the newest test list with `tests.renamed` | `taskTestRows` (`shared-node/test-run.mjs`); a finished test a list left out is put back from `perTest` |
| Final check results | `ledger.finalChecks` | `shared-node/final-check-results.mjs` |
| Whether a smaller suite is approved | the human's G:publish answer (a lower count, with its lost files, is a doubt there; files gone while the count holds are no loss); only a file no runner reaches is red | `judgedShrink` (`shared-node/suite-shrink.mjs`) |
| Whether pb is stuck (the hold class) | the run's facts | `holdFrom` (`shared-node/auto-route.mjs`), which an auto gate reads too (`askingHold`) |
| Whether a finding, an undone refactoring step or a question about them still stands | the finding's `where`, the commit it was judged at (`subjects[].head`, the fix checkpoint's `sha`, `leftAsIs.head`, a question's `places`) and git's diff from there to HEAD | `laterFixJudge` (`shared-node/stale-findings.mjs`): G:task-end's triage, the refactor's undone steps, and `rejudgeUnitAtHead` before answers are settled, a gate is weighed or the pull request is drafted |
| Whether the full suite is green on HEAD | the recorded suites (`ledger.tests.full`, the unit's task and rebase suites, each with the head and tree it ran on) | `fullRunStanding` / `suiteAtHead` (`shared-node/full-suite.mjs`): task end, a stage's finish, the gate facts, the refactor scope (through `pb test --full`'s `standing`), the unit's end and publish |

### Guardrail principles

Structure in pb is guardrails, not rigid rules: flexible enough to get the work done.

1. **Green is the goal; guardrails protect its meaning.** A guardrail checks the intent (is it tested, proven able to
   fail, nothing lost?), not the usual shape, and takes a valid state whose intent holds. A planned test that passes at
   once because the behaviour is there is taken once pb's tiny mutation sees it fail (`provedByMutation`); a planned test
   already there that fails for the right reason is its RED with no edit; a task whose behaviour is all built ends done,
   each test proven; tests moved, merged or renamed on purpose are no loss while the suite runs as many tests
   (`shared-node/suite-shrink.mjs`). Only real lost coverage counts, and then as a doubt at G:publish, never a stop.
   `tests/js/guardrail-intent.test.mjs` runs each case.
2. **When stuck, ask why before retrying.** A retry must bring something new: a fact, an approach, a fix. The same thing
   twice on an unchanged tree is no retry: stop retrying and diagnose.
3. **Fix the cause at its own level.** pb cannot see a result: pb fixes its seeing (runner, matcher, escaping, config),
   never the agent. A wrong plan is re-planned; a broken environment pb repairs. Only a real code problem goes back to the
   coding agent.
4. **Genuinely stuck is rare and never stops the night.** pb commits the green part, names the open part as a doubt in the
   draft PR, carries on, and re-plans what depended on it.

### Progress rules

How pb keeps moving without special cases. Agents decide WHAT; pb enforces deterministically, and never guesses meaning
from wording.

0. **Keep going as far as you can.** The principle the rules below serve. While any work can go on, nothing stops the
   run: a stuck unit is parked, or carried by a draft with its doubt (rule 4), and the next work starts. Only a line only
   the human can type waits, and other work goes on meanwhile.
1. **Meaning is declared, not guessed.** Where pb needs to know an item's kind, the agent or plan that writes the item
   declares it in a schema field, and pb validates and enforces it. A missing declaration takes the safe route, never a
   loop. Declared today:
   - **what a piece of work changes, which decides who does it**, the one router wherever pb sends work (`workRoute` in
     `shared-node/auto-route.mjs`). Behaviour (a defect the review found, or behaviour the code lacks) is the build's,
     test first; a repair that changes no behaviour (types, doubles, lint, structure the fixer can do) is the safety
     net's repair-only fixer's, and structure it cannot do as a fix the refactor route's; a doubt about meaning or scope
     is the human's, under auto pb's default answer, carried into the draft. Declared as a lens finding's `changes`, a
     step's `new_behaviour` and `new_structure` items, and the session's `pb question add --new-behaviour`, kept as the
     question's `changes` and its item's `kind` (an older question's `defect: true` reads as behaviour); a question whose
     findings were all declared structure (`structureFindings`, kept too for the findings `pb question add` names) is
     structure, so its rework runs on the refactor route and the run it was raised in no longer owes those findings. Undeclared, an
     accepted answer is a repair the fixer does or declares; anything else is behaviour. Only declared behaviour becomes a
     test case the build is handed (`pendingEdgeGaps`, `edgeGapsToHand` in `shared-node/edge-behaviour.mjs`): an answer
     that marks a case covered is the cut with the decision as its reason, and a rename or a move is the fixer's or the
     refactor route's; a refused step's own approach is none, and pb's own answer to a doubt offering no option or act (a note
     about stacking or scope) is no work at all;
   - a step's behaviours: one per `new_behaviour` item, each kept whole as one gap;
   - which symbols a finding is about: a lens finding's `symbols`, looked for at HEAD (`shared-node/finding-standing.mjs`).
     None declared is unclear, and the finding is still queued; a finding whose file HEAD no longer holds never stands;
   - whether an answer changes anything: pb's own answers (go on as the task says, a settled note) and the option a
     question declares keeps the work as it is (`keep`, from `acting` in `shared-node/gates.mjs`). A typed answer equal to an
     offered option's label, or to its words before the first colon, is that option with its declared kind (`chosenOption`
     in `shared-node/questions.mjs`). Any other answer is work, an item (rule 5; `decisionBehaviour` in `shared-node/task-decision.mjs`);
   - which answer pb gives a question: one of that question's own offered options (`pbAnswer` in `shared-node/questions.mjs`),
     never another answer matched to it by shared words;
   - who answered: the answer's `answeredBy`, pb under auto, else the human, which every label reads (`decisionLine` in
     `shared-node/task-decision.mjs`, `reworkTask` in `shared-node/questions.mjs`). A note the session files in the guidance
     is never the human's decision;
   - that a case leaves the task: the cut (`tests.cut`, `pb human cut-test` with its reason), of a test, a test case of the
     scenarios or a gap handed back. Under auto the session runs it, and it is pb's decision the end review lists. No build
     plans or cycles a cut case, and a gap it names, or one a cut test was written for, is the human's with the cut's
     reason (`edgeGapStates` in `shared-node/edge-behaviour.mjs`), never owed at the task's end. A cut drops only work pb
     still owes: a test already in the tree (a row marked existing) stays on the list and in its file, and every step
     keeps it (`testRows` in `shared-node/test-run.mjs`, `assertTestsKept`);
   - whether a unit promotes: a `Promotes:` line under its heading (`promotesToMain` in `shared-node/human-step.mjs`).
   - which final check a result names: one the task declares, the unit's in a publish run (`unitFinalChecks` in
     `shared-node/final-check-results.mjs`), else its scenarios' and plan steps'. `pb final-check` refuses any other id and
     lists the declared ones.
2. **Facts come from the tree at HEAD, not stored records.** A claim pb acts on is recomputed at HEAD before pb acts on
   it: conflict markers and dropped base work (`shared-node/detector-born.mjs` retires a detector's question once it no
   longer fires), a finding still standing (`shared-node/finding-standing.mjs`, `shared-node/stale-findings.mjs`), a red
   suite (the checkpoint's own run), a closed test green (the whole of its file passes at HEAD through the runner that owns it, once no open row of the task is left there: `runClosedTests` in `cli/pb.mjs`), whether publishing force-pushes a fix unit's PR branch (its PR head is not in the
   branch's history: `rewrittenBranch` in `shared-node/approval-carry.mjs`), and whether a step would be refused (its precondition, rule 3, read again each time
   pb names it). A "done" pb recorded is such a claim, never an agent's report: a listed test is done when HEAD holds it
   and it is no placeholder (a row names a test, not a path: a row whose file the tree no longer holds follows its test to
   the test file that declares it, with its records, and one whose test only another row's file declares is covered by that
   row: `testRows` in `shared-node/test-run.mjs`, the one read of the rows, through `followed`, the one follower, which the
   existing tests a covered record names go through too), a finding the review called fixed is fixed when the change since it was judged reached its
   file, the test file the ownership rule and `related_tests` tie to it, or a file its fixer declared, at any lines, or
   when an existing test the build declared covers a case (`already_covered`) sits in one of those files, HEAD holds it
   and the suite on HEAD's tree is green; a finding a decided question names (its `places`, which `pb question add` records for the findings refused then) whose answer declares no change (`decisionBehaviour`: pb's go-on or the declared keep, never its words) is kept as it is, a doubt the draft lists with the answer (`keptDoubts`) and never owed again, while an answer with an act is owed by its item (a decision gap) while that is unbuilt, so the stage whose step does it can run, and judged by these rules again once that step built it with a change (`unbackedDone` in `shared-node/preconditions.mjs`, checked where the claim is made: every `pb stage finish` refuses on it, so the stage's own fix loop goes on, and `pb task end`'s precondition is the same call), a suite counts only for the
   HEAD it ran at, and a red one only for the inputs it ran under (`parkInputs`, kept with the record; none kept is
   stale: `fullRunStanding` in `shared-node/full-suite.mjs`), so the stage, the build's mends and a tests-red stop's
   clearing run it again rather than act on the stored red, and a unit with no commits of its own has nothing to publish.
3. **pb never names a step the next command would refuse.** Each verb a route can name with a refusal on the run's
   state exposes that refusal as its precondition (`shared-node/preconditions.mjs`: `pb task end`, `pb publish`,
   `pb run open`, `pb unit status`, `pb unit switch`), a function that reads and never writes. The verb refuses with it,
   and where `pb status --action` chooses the step (`stepFor` in `shared-node/next-action.mjs`, and so the Stop hook, the
   band and the pane) each candidate is taken only when the step it names passes (`firstPassing`): the parked units' step,
   then the run's own. A line only the human types holds only the step of the verb that asked for it, named or refused
   (rule 0): a leak decision holds the publish, and a code run open on the unit's accepted work goes on meanwhile. It is
   asked exactly when such a block stands, read from the run as it is, never from a record that it was handed out: leak hits the human has not allowed
   are that block whether or not the refusal naming them was kept (`humanWaitOf` in `shared-node/human-wait.mjs`, read
   by the step, the fingerprint, the settle rule and `/pb-questions`), and a unit whose block is the unpublished unit it
   stacks on waits on that unit, held or not, so it is no question for the human (`waits-on-root` in `parkedRoute`,
   `shared-node/parked-view.mjs`). A failing step gives way to the next candidate. With none left the
   run waits for the human with the refusal as the reason, or under auto the unit is set aside with it recorded as a doubt
   and the next unit goes on. The plan steps the same way: `pb plan next` names the first unit with work that the open
   unit takes, by the one check `pb run open --plan` refuses with (`unitTakesProblem` in `shared-node/plan.mjs`). What a
   verb learns only by acting (a push the remote rejects, a suite that fails, a refusal past side effects) is no
   precondition: pb's next step is a function of the run's inputs and of pb's build, so the step and its inputs have one
   fingerprint (`stateFingerprint` in `shared-node/auto-loop.mjs`: HEAD, the branch, the tree outside pb's own state, the
   base's tip, the unit with its answers, the run's records with the task text, the parked units, the human's guidance,
   the config and pb's build), and a step told `STALL_AFTER` times on it is a loop (`loopHold`), set aside under auto the
   same way. Outside auto the Stop hook tells each step once. Any input that moves lets the step be tried again. Three
   guards stay, for what no precondition sees: a restore run's own step (`restoreRunOpen` in `shared-node/unit-end.mjs`),
   where `pb unit status` would not refuse but hold the base and name the run already open; a stage's rerun, judged on
   the stage's own inputs (`shared-node/futile-rerun.mjs`, `shared-node/stage-inputs.mjs`), as no verb refuses it; and
   a parked unit's take-up, which is not checked out, so the open run's fingerprint cannot see it. Every take-up is a
   step on a route, and `pb unit switch` records it with the inputs it runs on (`stepKey`: the route, the unit's head,
   base and pb build, `takeUpInputs` in `shared-node/auto-route.mjs`). One rule reads it, for the picker and the views
   alike (`parkedRoute` in `shared-node/parked-view.mjs`, `entryFacts` in `shared-node/parked.mjs`): a step whose last
   attempt ended on the inputs it would run on now is never named again. The unit settles with its doubt in its place
   when pb can (rule 4), else it waits, and the next work is named; only a moved input names the step again. A step the
   session sets aside (`pb status --action --skip '<why>'`) is such a step, pb's own park and never a wait only the human
   lifts: a parked unit's step, or the open unit parked, is recorded as ended on its inputs now (`recordOffer`), and a plan
   unit stands aside while the plan and `parkInputs` read as they did (`shared-node/route-skip.mjs`); the human keeps or
   reverses it in `/pb-questions`. `pb status` reads and never writes: a parked unit's stale stop is cleared by the switch
   that takes it up.
4. **In auto, a stuck unit opens as a draft carrying its doubt.** A unit that
   cannot go on (rule 3 finds no passing step, a stop past its retries, a cap, a loop, or a gate asking for something a
   draft can carry, once pb's own answer to it came back the same) is set aside and settled before anything else moves
   (`settlesItself` in `shared-node/parked-view.mjs`, first after an approved unit in `shared-node/parking.mjs`, and set
   aside to settle even when nothing else is left, `settles` in `shared-node/park-route.mjs`). pb keeps its green work,
   names the doubt on the unit, publishes it as a draft whose body lists that doubt under "Likely defects left for review"
   (`keptDoubts` in `shared-node/questions.mjs`: every G:publish doubt pb kept for the end review, a cut case and a gap left
   with their reasons and a failed final check among them, the first `KEPT_DOUBTS_SHOWN` and a closing line with how many more the
   end review and the report list (`folded` in `shared-node/bounded-ask.mjs`), written by `pb gate eval` with the body's other review lines),
   and goes on. pb's own
   skip of the open tasks is a park, not a decision about the work: its line keeps the inputs that could have stopped it
   (`parkInputs` in `shared-node/auto-loop.mjs`: the guidance, the config, pb's build, the base's tip), and wherever pb names
   a plan's next task a park whose inputs moved is lifted, so the task is owed again (`liftedParks`); while none moved it
   stays, so no loop. A task owed again, or never built, in a unit already published is work left (rule 5): the plan's
   picker names it (`unitState` in `shared-node/plan.mjs`), and `pb unit switch <unit>` or `pb unit open --plan` takes the
   unit up on its own branch as a fix on its pull request, named for the unit (`takeUpPublished` in `cli/pb.mjs`; `pb
   status --action` names the switch, `publishedOwing`; it refuses a dirty tree as a parked switch does, `unitSwitchProblem`),
   so its publish pushes to the same pull request. A unit whose pull request merged or closed is done as a pull request, and
   no step can take a task there, so the picker never names it: wherever pb names a plan's next task, gh's state of each
   published unit with a task left is read, and the tasks left in one merged or closed go to its follow-up (the unit the
   rework limit opens, `<unit> follow-up`, right after it, on the unit's own `Depends on` base; a follow-up already in the
   plan takes them: `closedUnitsFollowedUp` in `shared-node/rework-ledger.mjs`). The tasks move, so it happens once, and the
   follow-up owns them from then on. The human's skip stays final. Units
   stacked on it then publish on top of it (`retargetChildren` records their parent published), so no routing back to an
   unpublished root is needed beyond the units that wait on it by name. What still waits: the human's own stop or
   question, a later instruction of theirs at the gate, a unit that reaches main or releases (`Promotes:`), a `[HUMAN]`
   task, a unit stacked on one not published yet (it waits on that unit, not the human), a unit with no green commit,
   which stays parked with its doubt, and a unit `pb publish` refuses with a line only the human types (leak hits not
   allowed: `pb human leak allow all` or `leak refuse`), since the settle's draft would meet the same refusal: it waits
   on that line (rule 0), and with none left pb names the line. The human's answer ends that wait (an allow
   lets the hits through, a refuse answers them; both are in the fingerprint), and the same draft goes out.
5. **An accepted answer is work, and work reaches a step that can do it.** So is a plan task that never ran: publish
   names it as the unit's work left, which `pb plan next` names, never as a task record to make (`untickedTasks` in
   `shared-node/publish.mjs`). An answer pb accepts into the open run (a
   recommended rework it takes while the run is held, a decision that adds something, the human's answer to a stop) is
   kept as an item, a decision gap (`withDecisionGap` in `shared-node/task-decision.mjs`), never only as text in the task
   or the guidance, once the step that reads the task for its work list is done (the route's stage after intake: the
   scenarios step, a refactoring's scope, a config change's; `pastWorkList`). The route at hand does it first: the build's finish hands it to its
   placeholders step, and the safety net hands it to its fixer before its red route or its review, whatever its try
   counters say (`acceptedToHand` in `shared-node/edge-behaviour.mjs`, named by `pb snapshot` with the key that fix
   answers to). The fixer does it, or declares it behaviour or structure (`new_behaviour`, `new_structure`), which hands it
   on to the build or the refactor route. Who does each item is the one router of rule 1 (`workRoute`): behaviour is
   never that repair-only fixer's, so an item declared behaviour taken while the run is held sends the run back to the
   build at once, and behaviour not yet handed to a build pass goes to the build before any fixer takes a red check
   (`gapsForBuild` in `cli/pb.mjs`). What that fix did settles the item from pb's records (`triedState`): done by its
   commit, handed on as the gaps it named, or a doubt pb keeps with the reason: pb set the fix aside, or the fixer ran on it
   and changed nothing (it did all it can, rule 4), its own `no_change_reason` the reason; the draft lists it, the findings
   its question names go with it, and no step is handed it again. The
   safety net neither finishes nor sends the run back while an item was not handed (`refuseUntriedAccepted` in
   `cli/pb.mjs`). The answer is a changed input: it is in the task text and the unit, so the futile-rerun guard and the
   step fingerprint (rule 3) both see it. An item no step was handed yet is a reason for its stage to run, past its tries
   too: whether a stage may run again is one function (`stageRuns` in `shared-node/auto-route.mjs`, read by the cap
   `triesSpentAt` and the hold's route `autoDecide`), so the gate, `pb status`, the preconditions' route, the park and
   `pb question add` never disagree. Every recommended rework pb takes while the run is held becomes such an item; no
   counter is reset for it. The offer and the taking are one rule (`takesRework` in `shared-node/next-action.mjs`): status
   offers that way out on every hold pb moves in a code run (any route but HARD: a stop, spent tries, a refused verb such
   as `pb task end`, a loop), also where no park is possible and the run would otherwise wait, and pb takes it there; a
   hold only the human moves offers none and takes none. pb sends the run back to
   the stage that does it when that stage already ran (`backToItsStage` in `cli/pb.mjs`, by `workRoute`), so a refused
   task end gives way to the fix and is judged again after it. Each item buys the run that hands it, once: a repeat is
   no new item, so it buys none.
6. **A change is kept when it makes things strictly better.** Every step that keeps or rolls back an agent's change (a
   safety-net fix, a mend, a refactoring step, a config step, the docs step) asks one helper (`keptChange` in
   `cli/pb.mjs`, over `strictlyBetter` in `shared-node/strict-progress.mjs`): the change is kept when the checks pass, or
   when the set of failures shrinks and nothing new fails. Failures are compared at the finest grain pb reads
   deterministically: per check, then per test the runner names failing, else per error the check reports (an output line
   that names a place in a file, without its line and column: `diagnosticOf` in `shared-node/failure-signature.mjs`), else
   the check as it failed (its normalised output). The failures before are what pb measured on HEAD (`fullRunStanding`):
   the stage's full run, or the checks the last kept change ran (`tests.kept`); with none, only green is kept. Only a run of the same
   check over the same files shows a failure gone; anything failing that no run of that check failed before is new. Green
   stays the goal: a kept change that leaves a check red leaves the stage red, and the next fix goes on from it. A check
   that stops at its first failure hides what lies after it, so an error it shows only once another is mended counts as
   new: name both mends as one change.

### Rework limits

A rework round is worth it while it fixes more than it costs. The severity of what is left sets how far to go; it is
never unbounded, and hitting a limit never drops work. All of it is deterministic (`shared-node/rework-limits.mjs`, over
the rework ledger `run/rework-ledger.json`, `shared-node/rework-ledger.mjs`, in the project's store, so a follow-up in
another worktree goes on from its unit's rounds after that unit's worktree is gone), weighed at G:task-end under auto.

- **Rounds.** A round is a rework task: the rework a settled question names, whoever settled it (the human's
  `--rework` counts too), or with no plan a task opened from what the last task's review left. Each task end is an entry
  of the unit's ledger: its kind (build, rework, follow-up), the agents its run recorded, what its review left and what it
  sent on. One round is one rework task: G:task-end asks one question for everything that may have another round.
  A rework whose findings hold behaviour and structure (declared: a lens finding's `changes`, a step's `new_structure`)
  runs as two tasks, each on a route that can do its items (`reworkParts` in `shared-node/questions.mjs`):
  the behaviour as a bug fix, then the structure as a refactoring (`reworkAlso` on the question). A gap declared
  structure is never work for the build (`structureGaps`): G:task-end hands it on as rework.
- **Classes.** serious (correctness, security, data loss: high severity, a behaviour risk, loss of work), messy
  (maintainability: medium), style (low). Failed final checks are serious, refactoring steps left undone messy.
- **Per class.** serious: rounds go on while each leaves fewer serious findings than the one before, and stop for good at
  the first that does not. messy: at most 2 rounds, the 2nd only if the 1st fixed at least half; 3 when the unit's first
  review found more than 10, never more. style: 1 round.
- **Progress.** Each round must leave fewer serious findings, or a weighted total (serious 5, messy 2, style 1) at least
  25% lower than the round before; a round that only moves problems around ends the rework.
- **Ceiling.** 5 rounds per unit, whatever the severity.
- **Cost.** Once the rounds' agents reach the agents of the unit's own build, rework in place stops.
- **Fingerprints.** A finding is its file and its claim's words (`claimWords`, `sameClaim` in `shared-node/lens-merge.mjs`;
  lines are left out, since a rework moves them). A finding that comes back reworded counts the rounds already spent on it.
- **At a limit.** What is green is committed as always; what is left becomes one follow-up unit in the plan (`Depends
  on:` the unit), named in the draft's notes: right after the unit, before its dependants, while serious findings are
  left, else at the end of the plan. With no plan, or once the unit has its follow-up, what is left is notes for the draft.
  A finding the limits hold back while others go on is accepted with a note, and the next review judges it again.
- **Only what still stands.** Before a follow-up goes into the plan, and again at `pb unit open --plan` of it, each carried
  finding is judged at the unit's head (`shared-node/finding-standing.mjs`): every symbol it declares (`symbols`) gone under `git grep`
  means it no longer stands, and it is left out with a note; a follow-up left with nothing is not added, or pb skips its
  task in the plan and opens nothing. A finding that declares no symbol, or one git cannot look for, is carried and said to
  be unclear. A follow-up opens with `--plan`, so it stacks on its unit's branch.
- **No reset through follow-ups.** A follow-up goes on under its unit's ledger (its task is a round; its rounds count
  against the same ceiling, class limits and cost), its scope is what it carries, the files its findings name (`pb snapshot`
  `followUpScope`: the safety net's fixer gets only findings there, and anything else its review finds is a note in the
  draft, never a rework or a fix), and it never opens another follow-up: at its limit what is left goes to the human's
  end review as doubts in the draft.
- **The human.** An explicit `--rework` still wins over pb's own answer, and counts as a round. The ceiling bounds pb's
  own repeated attempts only: a rework of pb's own past it is settled as keep with a note saying the ceiling was hit (the
  one rule, `ceilingKeeps` in `shared-node/rework-ledger.mjs`, which `pb plan next` reads too, so the settle line it names
  is `--keep`: `honouredVerb`), but
  work the human ordered (their answer) or a behaviour change a review declared (a defect) is built past it
  (`isOrderedWork` in `shared-node/questions.mjs`; Progress rules 0 and 5). A cap always routes onward: a plan's rework of
  pb's own that later rounds pushed past the ceiling is set aside the same way when `pb run open` reaches it, its box
  skipped by pb, so the plan's next task opens and the publish run never waits on it (`ceilingStops` in
  `shared-node/rework-limits.mjs`, `setReworkAside` in `shared-node/unit-files.mjs`; live: run open refused the rework,
  the publish run refused its missing record, and nothing moved the unit). A question asked in the publish run settles by its
  verb as anywhere (`settleVerbOf`): one settled as keep that declares no change is text the draft's body lists
  (`draftCorrections`), and a rework settled there runs as one (live: `--rework` printed keep and no task was added). Repetition on unchanged inputs is the
  futility rule's. Such work an older pb kept at the ceiling reads as answered and not settled (`answeredQuestions`), to
  settle as the rework it was, so a parked unit holding it, at a decision or to publish, is taken up for that work.
- **The drafter's defects.** The pull request drafter reads the unit's whole diff after its last review, so it reports a
  likely code defect as data (`defects`: file, line, what, why), never as prose. Each is a high finding: the pr-draft stage
  sends it to a refuter, and one that stands holds G:publish (`openDraftDefects` in `shared-node/gates.mjs`). Under auto,
  or once the human picks "rework first" there, `pb gate eval` weighs them by these limits (`publishDefectDecision`, a
  `publish` entry of the ledger, no round itself): what may go on is one rework task and the publish run ends; what is past
  a limit is a note, and pb writes every defect left so far into the draft's body itself (`withDefectsForReview`, a
  section the lint's trim never cuts) and weighs G:publish on that draft: never a redraft (live, each redraft named a new
  set and the loop never ended). Once a publish left its defects at the limits, a later draft's new ones are left at
  once and never hold the gate. A defect a rework took on that the drafter finds again is left at once. One exception
  keeps a confirmed break from going out as a doubt: when the limits would leave defects their refuter answered and did
  not knock down (confirmed, not merely unrefuted), those get one more rework round together, known ones among them. It is
  once per unit: the weighing that sends it is marked `confirmedRound` in the ledger, the ceiling makes room for that one
  round and nothing after it, and what is unrefuted, or new after that round, is a note as above (live, T12a: a confirmed
  defect that broke a core command went out as a likely defect). The other stages' free-text notes name no defect pb must act on: the docs writer
  runs right after the safety net's own review of the same diff, and every unit's code is read again by the drafter.
- **Identical repeats.** A round that leaves what the one before it left makes no progress, so it ends the rework at
  once, as the one stall rule ends a repeated try (`shared-node/limits.mjs`, which reworks do not count against).

---

## Architecture

### Components

```
pairingbuddy/
├── .claude-plugin/plugin.json    # Register agents and skills
├── agents/                        # Plugin agents (36 total: TDD/spike, design-ux, planning and PR drafting)
│   ├── curate-guidance.md
│   ├── classify-task.md
│   ├── enumerate-scenarios-and-test-cases.md
│   ├── create-test-placeholders.md
│   ├── implement-tests.md
│   ├── implement-code.md
│   ├── identify-test-issues.md
│   ├── refactor-tests.md
│   ├── identify-code-issues.md
│   ├── refactor-code.md
│   ├── verify-test-coverage.md
│   ├── scope-refactoring.md
│   ├── run-all-tests.md
│   ├── update-documentation.md
│   ├── commit-changes.md
│   ├── draft-pull-request.md      # Sonnet; writes the PR body
│   ├── setup-spike.md
│   ├── explore-spike-unit.md
│   ├── document-spike.md
│   ├── brainstorm-requirements.md
│   ├── solidify-architecture.md
│   ├── decompose-tracer-bullets.md
│   ├── sequence-tasks.md
│   ├── design-ux-explorer.md
│   ├── design-ux-architect.md
│   ├── design-ux-token-generator.md
│   ├── design-ux-visual-builder.md
│   ├── design-ux-critic.md
│   ├── design-ux-validator.md
│   └── design-ux-gallery-generator.md
├── contracts/                     # Structure definitions and schemas
│   ├── agent-config.yaml         # Agent structure requirements (single source of truth)
│   ├── skill-config.yaml         # Skill + frontmatter requirements
│   ├── test-terminology.yaml     # Shared definitions for test-related agents
│   └── schemas/                  # JSON schemas for state contracts (63 total)
├── skills/                        # Skills (run in main context)
│   ├── coding/                   # TDD orchestrator skill
│   ├── planning/                 # Planning orchestrator skill
│   ├── designing-ux/             # Design UX orchestrator skill
│   ├── using-pairingbuddy/       # Entry point skill
│   ├── writing-tests/            # Reference: test patterns
│   ├── writing-code/             # Reference: code implementation
│   ├── refactoring-code/         # Reference: refactoring
│   ├── enumerating-tests/        # Reference: test enumeration
│   ├── committing-changes/       # Reference: git commits
│   ├── creating-pull-requests/   # Reference: stand-alone PR bodies
│   ├── stacking-branches/        # Reference: stacking a unit on an open dependency PR
│   ├── setting-up-spike/         # Reference: spike setup (goal, units, code location)
│   ├── curating-guidance/        # Conversational: curates human guidance in main (outside Solo)
│   ├── decomposing-tracer-bullets/ # Reference: tracer bullet methodology
│   ├── sequencing-tasks/         # Reference: task sequencing for TDD
│   ├── differentiating-designs/  # Reference: design differentiation
│   ├── applying-design-principles/ # Reference: UX principles
│   ├── critiquing-designs/       # Reference: design critique
│   ├── building-components/      # Reference: component patterns
│   ├── generating-design-previews/ # Reference: preview templates
│   └── generating-exploration-gallery/ # Reference: gallery templates
├── commands/                      # Slash commands
│   ├── code.md                   # Entry point: /pairingbuddy:code
│   ├── plan.md                   # Entry point: /pairingbuddy:plan
│   └── design-ux.md              # Entry point: /pairingbuddy:design-ux
├── tests/                         # Test suite (~2114 tests)
│   ├── agents/                   # Agent structure and contract tests
│   ├── skills/                   # Skill structure tests
│   └── contracts/                # Test utilities
├── hooks/                        # Claude Code hooks
│   ├── hooks.json               # Hook registration (SessionStart, PostToolUse)
│   ├── session-start.mjs        # Injects using-pairingbuddy skill at session start
│   ├── guardian.mjs             # Session drift guardian (time-based workflow reminder)
│   └── solo-progress.mjs       # Solo mode progress tracker (async PostToolUse hook)
└── .pairingbuddy/                # Runtime state (gitignored)
    ├── *.json                    # TDD state files during workflow
    ├── solo-status               # Solo mode current progress (plain text, overwritten)
    ├── solo-progress.log         # Solo mode progress history (append-only, timestamped)
    ├── hooks/                    # Hook state (injection timestamps per session)
    ├── run/                      # The run's state; in the main checkout also the project's store:
    │   │                         #   proposals.json, drafts.json, rework-ledger.json (shared-node/project-store.mjs),
    │   │                         #   session-mode.json: the session's auto verdict with no run open (shared-node/session-mode.mjs)
    ├── plans/                    # One folder per plan, main checkout only (isolated from /code cleanup)
    │   └── {plan_id}/            # Slug of the plan's title, made unique by pb plan new
    │       ├── plan.json         # id, title, the plan MD
    │       ├── plan-config.json
    │       ├── plan-requirements.json
    │       ├── plan-architecture.json
    │       ├── plan-tracer-bullets.json
    │       └── plan.md           # The plan MD pb ticks
    └── design-ux/                # Design UX state (per exploration)
        └── {name}/*.json
```

### Orchestrator-Agent Pattern

The architecture follows a clear separation:

```
/pairingbuddy:code or /pairingbuddy:plan or /pairingbuddy:design-ux command
    ↓
orchestrator skill (coding, planning, or designing-ux - main context)
    ↓ (interprets Python pseudocode workflow)
    ↓
Task tool: pairingbuddy:<agent-name>
    ↓
Agent reads input JSON → performs operation → writes output JSON
    ↓
Orchestrator reads output, determines next step
    ↓
Repeat...
```

**Key constraints:**
- Skills can invoke agents (via Task tool)
- Agents cannot invoke other agents (by design)
- TDD state passes through JSON files in `.pairingbuddy/`
- Plan state passes through JSON files in `.pairingbuddy/plans/{plan_id}/`
- Design UX state passes through JSON files in `.pairingbuddy/design-ux/{name}/`

### Session Drift Guardian

Long Claude Code sessions tend to drift — the session agent starts skipping workflow steps, doing agent work in the main context, or rationalizing its way out of following the pseudocode. The guardian is a hook-based mechanism that periodically re-injects a workflow compliance reminder.

**How it works:**
- `PostToolUse` hook fires after every tool call (the universal activity heartbeat)
- If 5+ minutes have elapsed since the last injection, the guardian injects the reminder
- After context compaction (`SessionStart:compact`), always inject — instructions may have been lost
- No injection during idle periods (event-driven, no polling, no token waste)

**State:** Injection timestamps are stored per session in `.pairingbuddy/hooks/{session-id}.json`.

**Design constraints:**
- The guardian runs as an external process, not controllable by the session agent
- No activation signal needed — injects regardless of whether a workflow is active (the cost is 4 lines of harmless text)
- Time-based, not count-based — adapts naturally to both rapid agent bursts and slow interactive sessions

### Git and gh Guard (D17)

The gate hook (`hooks/gate.mjs`) denies git and gh calls in Bash commands by run state and caller. The rules are data plus a pure classifier in `shared-node/d17.mjs` (`D17_TABLE`, `classify`, `decide`, `d17Denial`). `shared-node/shell-calls.mjs` reads the command and `shared-node/git-files.mjs` reads git state.

| Caller and state | Rule |
|------------------|------|
| Subagent, run or unit open | Read-only git/gh allowlist, plus the table's single-file checkout/restore/switch forms and branch creation. Everything else is denied, plumbing included. |
| Main context, run open | The table's denylist: push outside `pb publish`, `gh pr create/merge/edit`, no-revert commands, branch switching while a unit is open, and plumbing equivalents. |
| Subagent, no run | No push to a protected or unresolvable target, no force. |
| Main context, no run | Unrestricted. The guard imports nothing new on this path. |

**Shell reader.** It handles heredocs, ANSI-C (`$'...'`) quoting, git global options, `gh -R` anywhere, and `cd`, `-C`, `--git-dir` and `GIT_DIR` targets. It re-reads commands passed to `watch`, `git rebase -x`, `git bisect run`, `git submodule foreach` and `script -c`.

**Git state as files.** Hooks never call git. They read HEAD, config and refs as plain files, including linked worktrees. A reftable repo reads as "unknown".

**Fail closed.** Write and Edit into `.git` are denied while a run exists. If the guard's modules fail to import, subagents are denied.

**Accepted gaps** (Section 8): built command words, `${IFS}` splitting, aliases and scripts in config, and commits made without `git commit`.

### Repo Boundary and Leak Check

A session where pb works never reaches another repo, and nothing it sends out carries a secret or personal data. Both are enforced in code, run or no run, for the main context and subagents alike. Only the human can cross the line, by running the call themselves.

**Home repo.** `pb unit open` records the repo's identity in `.pairingbuddy/run/home-repo.json` (`shared-node/repo-boundary.mjs`): the origin's `host/owner/name`, or a local origin's path. Without a record it is origin's. The record goes with the unit, and run/ is closed to every write tool during a run, so repointing origin later moves nothing.

**The gate** (`hooks/gate.mjs`) applies the boundary wherever pb works: a run's root, or the repo at or above the session's cwd when it has `.pairingbuddy/`. It denies:

| Call | Denied when |
|------|-------------|
| `git push` | The remote (`--repo`, the first operand, else the one git picks for the branch) is not the home repo, or cannot be read. |
| `git remote add`/`set-url` | The URL is another repo's. |
| Any other git call that changes something | It runs in another repo's checkout (`cd`, `-C`, `--git-dir`). Reads and `fetch` pass. |
| `gh` writes (`pr`, `issue`, `release`, `api` with a write flag, ...) | `-R`/`--repo`, a github.com URL or an `api` path `repos/<owner>/<name>` names another repo, or the call runs in another repo's checkout. Reads pass. |
| `gh gist create`/`edit`/..., `gh repo create`/`fork`/... | Always: they make a place no run owns. |
| Write, Edit, NotebookEdit | The file is in another repo's checkout. A linked worktree or another clone of the home repo is not another repo; a file in no repo passes. |
| `gh pr`/`issue`/`release` that posts text | Its title, body, notes or body file hold a leak finding. |

**Leak scan** (`shared-node/leak-scan.mjs`, pattern rules, no imports). Secrets: AWS, GitHub, Slack, Stripe, Anthropic, OpenAI and Google keys, GCP service accounts, private key blocks, a random-looking value given to a secret-like name (16+ characters, letters and digits, 3.5+ bits of entropy per character), and `.env` files (templates such as `.env.example` pass). Personal data: email addresses other than the author's `user.email` (noreply and example domains pass), international phone numbers, Swedish personal identity numbers with a valid check digit, US social security numbers. A hit is shown with its first four characters only.

**pb publish and pb pr refresh** (`shared-node/leak-check.mjs`) refuse before anything leaves the machine when the push remote is not the home repo, or when the added lines of what this publish adds (a hit counts only when the diff from the unit's start and the diff from each branch the remote holds that it lands on or replaces, its base and its PR head, all add it: what a base merge brought from the remote is never a hit), the unit's commit messages, the PR title, body or coordination comment hold a finding. git-config.json's `leak_denylist` words count too unless `gh repo view` says the repo is private. A refusal pushes and opens nothing, uses no attempt, numbers each hit in `run/leak-findings.json` and gives the human one decision for all of the unit's hits ("Allow all" or "Refuse" in /pb-questions, each hit on the questions page): `pb human leak allow all` keeps them by fingerprint in `run/leak-allowed.json`, so an allow given at any time is applied by the next publish; `pb human leak refuse` tells the run to take them out. The refusal hands the human a typed line, so the views show WAITING FOR YOU.

**Shell writes** (`shared-node/shell-writes.mjs`). The boundary reads the files a Bash command writes from its text: output redirections, and `tee`, `cp`, `mv`, `install`, `ln`, `rsync`, `rm`, `rmdir`, `unlink`, `shred`, `touch`, `mkdir`, `truncate`, `chmod`, `chown`, `chgrp`, `dd of=`, `sed -i`, `perl -i` and `find -delete`/`-exec`. `cd`, subshells, `sh -c`, substitutions, `~` and `$HOME` are followed, and symlinks resolved (removing a link is judged by where the link is). Each path is held to the same rule as a Write. Reads are not looked at. Devices and package caches are never another repo, and a repo under a temp folder with no origin is scratch.

**Allowed folders** (`shared-node/allowed-folders.mjs`, `allow-list-guard.mjs`). `pb human allow-folder add|remove|list <folder>` keeps a user-level list in `~/.config/pairingbuddy/allowed-folders.json` (or under `XDG_CONFIG_HOME`). A path inside a listed folder takes file writes even when it is another repo's; git, gh, remote changes and anything under a `.git` stay denied. In every session, with or without a repo pb works in, the gate denies an agent's write to the list's folder and its `pb human allow-folder` call. `/` and folders holding the home folder cannot be added.

**What reading the text cannot catch.** A program that writes by itself (a script, `node -e`, `python -c`, a build or installer, `patch`, `tar`, `unzip`, `curl -o`), a path built from a variable other than `HOME` or by a `cd` to one, a script piped into a shell, and a link made and written through in one command. The boundary stops mistakes and a cooperative agent's drift, not a hostile program; the sandbox is the tool for that.

**Accepted gaps.** The gate cannot scan a raw `git push`'s diff, since hooks never call git: during a run D17 denies raw pushes, so every push goes through `pb publish`, which scans. With no run open a human-driven push is the human's. A file in a git submodule reads as another repo. The patterns catch common shapes, not every secret: gitleaks or the host's own secret scanning remain worth running.

### State Management

State files live in `.pairingbuddy/` at the git root of the target project:

| State File | Purpose | Schema |
|------------|---------|--------|
| task.json | User's coding task description | task.schema.json |
| task-classification.json | Classified task type | task-classification.schema.json |
| test-config.json | Test runner configuration (persists) | test-config.schema.json |
| human-guidance.json | Accumulated human feedback (per session) | human-guidance.schema.json |
| scenarios.json | Enumerated test scenarios | scenarios.schema.json |
| tests.json | Test file/function mappings | tests.schema.json |
| current-batch.json | Tests being processed | current-batch.schema.json |
| test-state.json | Results from implement-tests | test-state.schema.json |
| code-state.json | Results from implement-code | code-state.schema.json |
| test-issues.json | Test quality issues found | issues.schema.json |
| code-issues.json | Code quality issues found | issues.schema.json |
| files-changed.json | Files modified during refactoring | files-changed.schema.json |
| coverage-report.json | Test coverage verification | coverage-report.schema.json |
| all-tests-results.json | Final test suite results | all-tests-results.schema.json |
| commit-result.json | Git commit results | commit-result.schema.json |
| spike-config.json | Spike goal and exploration mode | spike-config.schema.json |
| spike-questions.json | Exploration units with execution config | spike-questions.schema.json |
| spike-findings.json | Accumulated findings per unit | spike-findings.schema.json |
| spike-summary.json | Reference to summary document | spike-summary.schema.json |
| current-unit.json | Current exploration unit being processed | current-unit.schema.json |
| doc-config.json | Documentation locations (persists) | doc-config.schema.json |
| docs-updated.json | Documentation updates made | docs-updated.schema.json |

**Planning state files** (in `.pairingbuddy/plans/{plan_id}/`, one folder per plan):

| State File | Purpose | Schema |
|------------|---------|--------|
| plan-config.json | Plan name, output path (the folder's plan.md), existing docs | plan-config.schema.json |
| plan-requirements.json | Structured requirements from brainstorming | plan-requirements.schema.json |
| plan-architecture.json | Architectural context and decisions | plan-architecture.schema.json |
| plan-tracer-bullets.json | Tracer bullet decomposition | plan-tracer-bullets.schema.json |

**Design UX state files** (in `.pairingbuddy/design-ux/{name}/`):

| State File | Purpose | Schema |
|------------|---------|--------|
| session.json | Active explorations and gallery config | design-session.schema.json |
| direction.json | Design brief and constraints | design-direction.schema.json |
| domain-spec.json | Domain grounding and design intent | domain-spec.schema.json |
| design-decisions.json | Architecture decisions (layout, color, typography) | design-decisions.schema.json |
| tokens-generated.json | Token generation status | tokens-generated.schema.json |
| config.json | Design system configuration | design-system-config.schema.json |
| critique.json | Design evaluation results | design-critique.schema.json |
| validation.json | Structural validation results | design-validation.schema.json |
| gallery-output.json | Gallery generation output | gallery-output.schema.json |

### Flow

The workflow is defined as Python pseudocode in the orchestrator skill. The orchestrator interprets this and invokes agents accordingly.

**New Feature Flow:**
```
task → classify_task → enumerate_scenarios_and_test_cases
                              ↓
                       create_test_placeholders
                              ↓
                       [for each test]
                          implement_tests (RED)
                              ↓
                          implement_code (GREEN)
                              ↓
                          identify_test_issues → refactor_tests
                              ↓
                          identify_code_issues → refactor_code
                              ↓
                       verify_test_coverage
                              ↓ (loop if gaps found)
                       run_all_tests
                              ↓
                       commit_changes
```

**Task Types:**
| Task Type | Description | Workflow |
|-----------|-------------|----------|
| **new_feature** | Adding new functionality | Full TDD with coverage verification loop |
| **bug_fix** | Fixing incorrect behavior | Regression test + fix, for the reported case and its family |
| **refactoring** | Improving structure | Verify tests pass → scope → refactor → verify |
| **config_change** | Configuration only | Make change → verify tests pass |
| **spike** | Exploratory coding | Setup → explore units → document findings |

**Bug fixes are fixed twice:** once for the reported case and once for its family, every other place the same mechanism can fail (other callers, the same pattern elsewhere, sibling commands or stages, other inputs, combinations with recovery paths). The scenarios return lists each sibling under `family` with its test cases, or says in `family_none_reason` what was searched and why none matched; the scenarios stage asks again inside its tries and `pb stage finish` refuses a bug fix with neither. The family tests go through the same RED and GREEN as the reported case. The safety net adds a `family` lens that flags a sibling the fix missed, and the scenarios question, the report and the task record (which the pull request draft reads) name the family.

**Spike Flow:**
```
task → classify_task → setup_spike
                            ↓
                     [for each unit]
                        explore_spike_unit
                            ↓
                     (human checkpoint)
                            ↓
                     document_spike (mandatory)
```

The spike workflow is for exploratory coding without TDD - answering questions, comparing approaches, or evaluating technologies. Each exploration unit can have its own language/runtime configuration.

**Design UX Flow:**
```
/pairingbuddy:design-ux → designing-ux orchestrator
                                ↓
                         design_ux_explorer (domain grounding)
                                ↓
                         design_ux_architect (design decisions)
                                ↓
                         design_ux_token_generator (three-tier tokens)
                                ↓
                         design_ux_visual_builder (preview + example HTML)
                                ↓
                         design_ux_critic (6-pass evaluation)
                                ↓ (iterate if issues found)
                         design_ux_validator (structural validation)
                                ↓
                         design_ux_gallery_generator (comparison gallery)
```

The design UX workflow creates production-ready design systems with three-tiered token architecture (global → alias → component). It supports parallel explorations with isolated state per exploration, Playwright-based visual feedback, and web-hostable output.

**Plan Flow:**
```
/pairingbuddy:plan → planning orchestrator
                          ↓
                   brainstorm_requirements (adaptive Socratic exploration)
                          ↓ [human checkpoint]
                   solidify_architecture (create/update arch docs)
                          ↓ [human checkpoint]
                   decompose_tracer_bullets (thin E2E slices)
                          ↓ [human checkpoint]
                   sequence_tasks (rich task descriptions, writes plan MD)
                          ↓ [human checkpoint]
                   Plan complete → human points /code at plan MD
```

The planning workflow produces a markdown plan document with checkboxes ready for `/code` execution. Each task is self-contained with goal, acceptance criteria, and context links. Plan state lives in `.pairingbuddy/plans/{plan_id}/`, isolated from `/code`'s cleanup and from every other plan.

**Plan Execution Flow (via `/code`):**
```
/pairingbuddy:code (with plan MD path)
    ↓
_run_plan_loop (Plan Loop in skills/coding/SKILL.md)
    ↓
pb plan next → next unchecked task (or stop / nothing left)
    ↓
pb unit open (when no unit is open) → pb run open --kind code --plan <plan.md>
    ↓
stages and G:task-end via pb status --action
    ↓
pb task end (ticks the MD checkbox, records the task) → pb plan next again
```

When `/code` receives a plan MD file, it runs `_run_plan_loop`, in Solo too: one task at a time, each as its own run. Cross-session recovery reads the MD checkboxes through `pb plan next`. A `[HUMAN]` task stops the loop, and Solo never does or ticks it.

---

## Testing Philosophy

Pairing Buddy enforces a rigorous TDD philosophy for the projects it works on. This section describes the testing principles the system applies.

### RED-GREEN-REFACTOR Cycle

The Three Laws of TDD (Kent Beck):
1. **Don't write production code until you have a failing test**
2. **Don't write more test than sufficient to fail**
3. **Don't write more production code than sufficient to pass**

The cycle:
```
   RED                    GREEN                   REFACTOR
┌─────────┐           ┌─────────┐           ┌─────────────┐
│  Write  │    →      │ Write   │    →      │  Improve    │
│ failing │           │ minimal │           │   code      │
│  test   │           │  code   │           │  quality    │
└─────────┘           └─────────┘           └─────────────┘
     ↑                                            │
     └────────────────────────────────────────────┘
```

**RED Phase (implement-tests agent):**
- Test should fail because production code doesn't exist or doesn't match spec
- Verify tests fail for the RIGHT reason (feature not implemented, API missing)
- Wrong failures (syntax errors, import errors) indicate bad tests - fix and retry

**GREEN Phase (implement-code agent):**
- Write MINIMAL code to make tests pass
- No gold-plating, no refactoring (that comes later)
- If test seems impossible to satisfy, ask human operator

**REFACTOR Phase (identify-*-issues + refactor-* agents):**
- Improve code quality while keeping tests green
- Apply Clean Code principles, SOLID, remove smells
- Human checkpoint: continue, skip remaining, or stop

### Test Terminology

Pairing Buddy uses precise terminology for test organization:

| Term | Definition | Example | Granularity |
|------|------------|---------|-------------|
| **Scenario** | High-level what to test (a feature/behavior area) | "User can log in" | 1 per feature |
| **Test Case** | Specific condition to verify within a scenario | "Login with valid credentials succeeds" | Many per scenario |
| **Test** | Actual code that implements a test case | `def test_login_valid_credentials():` | 1+ per test case |

**Relationships:**
```
Scenario (1) → Test Cases (many) → Tests (1+ per test case)

Example:
Scenario: "Calculator addition"
├── Test Case: "Adding two positive numbers"
│   └── Test: test_add_positive_numbers()
├── Test Case: "Adding negative numbers"
│   └── Test: test_add_negative_numbers()
└── Test Case: "Overflow handling"
    └── Test: test_add_overflow()
```

This hierarchy enables:
- **Traceability**: Every test maps back to a test case and scenario
- **Coverage verification**: Compare implemented tests against enumerated scenarios
- **Gap analysis**: Identify missing test cases during coverage checks

### FIRST Principles

Every test should follow F.I.R.S.T.:

| Principle | Meaning | Implementation |
|-----------|---------|----------------|
| **Fast** | Milliseconds, not seconds | Use fakes, not real databases |
| **Independent** | No shared state between tests | Each test runs in isolation |
| **Repeatable** | Same result in any environment | Local, CI, offline |
| **Self-validating** | Pass/fail via assertions | No manual inspection needed |
| **Timely** | Written before production code | TDD practice |

### Four-Phase Test Structure

Every test follows: **Setup, Exercise, Verify, Teardown** (SEVT):

```python
def test_retries_failed_operations():
    # Setup
    attempts = []
    def operation():
        attempts.append(1)
        if len(attempts) < 3:
            raise ConnectionError("failed")
        return "success"

    # Exercise
    result = retry_operation(operation)

    # Verify
    assert result == "success"
    assert len(attempts) == 3

    # Teardown (implicit or explicit)
```

**Conventions:**
- Use blank lines to separate phases, not comments
- Name the System Under Test `sut` for easy identification
- One assertion concept per test (ideally)

### Test Status Verification

The implement-tests agent verifies tests fail/pass for the RIGHT reason:

| Status | Meaning | Expected When |
|--------|---------|---------------|
| `failing_correctly` | Feature not implemented, code path missing, API doesn't exist | RED phase (good) |
| `failing_wrong_reason` | Syntax error, import error, unexpected exception | Bad test, needs fix |
| `passing` | Test passes | GREEN phase, or unexpected in RED |
| `error` | Test could not run at all | Runner error, environment issue |

**Critical:** A test failing for the wrong reason is not progress - it's a bug in the test.

---

## Testing Strategy for Pairing Buddy Itself

Pairing Buddy was built using BDD/TDD, outside-in development, with a focus on structure and contracts rather than behavior.

### BDD Approach: Outer to Inner

**Philosophy:**
- Write tests first, see them fail, implement minimum to pass
- Start with orchestrator (outer), then sub-agents (inner)
- Focus on structure + contracts (not behavior)

**BDD Order (Outer to Inner):**
```
Outer Layer: Orchestrator Tests
     ↓
     Agent Structure Tests
     ↓
     JSON Schema Tests
     ↓
Inner Layer: Workflow Logic Tests
```

Start with the outermost boundary (orchestrator) and progressively work inward to agents and schemas. Each layer is tested before moving to the next.

### The Test Layers Pyramid

Pairing Buddy's testing strategy uses a custom "pyramid" based on **validation layers**, not the classic unit/integration/E2E pyramid:

```
            /\
           /  \     Workflow Layer
          /----\    (References resolve to registered agents)
         /      \
        /--------\   Schema Sync Layer
       /          \  (Agent inline schemas = canonical schemas)
      /------------\
     /              \ Schemas Layer
    /----------------\ (JSON schemas valid, version pinned)
   /                  \
  /--------------------\ Plugin Layer
 /                      \ (plugin.json references valid files)
/________________________\
                          Structure Layer
                          (Files exist, valid frontmatter, sections in order)
```

| Layer | What It Validates | How |
|-------|-------------------|-----|
| **Structure** | Files exist, valid frontmatter, sections in order | YAML parsing, section detection |
| **Plugin** | plugin.json references valid files | Path existence checks |
| **Schemas** | JSON schemas valid, version pinned | jsonschema validation |
| **Schema Sync** | Agent inline schemas = canonical schemas | Verbatim comparison |
| **Workflow** | References resolve to registered agents | AST parsing |

**Why this approach?**
- Agents are LLM-driven - testing their "behavior" isn't deterministic
- Structure is deterministic and validates the system can be assembled correctly
- Call order is implicitly validated by data flow - each agent's input must come from a prior agent's output

### Contract-Driven Development

Every agent has explicit input/output schemas defined in `agent-config.yaml`:

```yaml
implement-tests:
  inputs:
    current_batch:
      schema: current-batch.schema.json
      file: .pairingbuddy/current-batch.json
    test_config:
      schema: test-config.schema.json
      file: .pairingbuddy/test-config.json
  outputs:
    test_state:
      schema: test-state.schema.json
      file: .pairingbuddy/test-state.json
```

**Benefits:**
- Agents are self-documenting
- Contracts are testable
- State flow is explicit
- Debugging is easier (inspect JSON files)

### Test Catalog

**Orchestrator Tests:**
| Test | What It Validates |
|------|-------------------|
| `test_orchestrator_exists` | Skill file exists at expected path |
| `test_orchestrator_frontmatter` | Valid YAML, required fields (name, description) |
| `test_orchestrator_sections` | Has required sections in order |
| `test_workflow_is_valid_python` | Workflow section parses as Python |
| `test_workflow_references_resolve` | Function calls map to agents in agent-config.yaml |

**Agent Tests:**
| Test | What It Validates |
|------|-------------------|
| `test_agent_exists` | Each agent file exists and registered in plugin.json |
| `test_agent_frontmatter` | Valid YAML, required fields (name, description, model) |
| `test_agent_sections_order` | Has sections in order: Purpose, Input, Instructions, Output |
| `test_agent_declares_no_color` | No agent declares a colour, so Claude Code shows agent names as plain text |
| `test_agent_model_matches_config` | Agent model matches expected value from config |
| `test_agent_skills_match_config` | Agent skills match expected list from config |
| `test_agent_skill_references_resolve` | Agent skills reference existing skill directories |
| `test_agent_schemas_match` | Agent inline schemas match canonical schema files |
| `test_agent_definitions_match` | Test terminology consistent across agents |
| `test_agent_section_content_matches_canonical` | Canonical content (focus_warning, human_review) matches config |

**Schema Tests:**
| Test | What It Validates |
|------|-------------------|
| `test_schema_valid` | Schema files are valid JSON Schema |
| `test_schema_version` | Schema declares expected $schema version |
| `test_plugin_json_files_exist` | All agent/skill paths in plugin.json point to existing files |

**Skill Tests:**
| Test | What It Validates |
|------|-------------------|
| `test_skill_frontmatter` | Skill frontmatter validates against schema |
| `test_skill_sections` | Skill has required sections per category |
| `test_skill_directories` | Skill directories validate against schema |
| `test_file_references_exist` | All markdown links point to existing files |
| `test_skill_references_valid` | All skill references are valid |

### What We Test vs What We Don't

| What We Test | How |
|--------------|-----|
| Structure | Files exist, valid frontmatter, sections in order |
| Plugin | plugin.json references valid files |
| Schemas | JSON schemas valid, version pinned |
| Schema Sync | Agent inline schemas = canonical schemas |
| Workflow | References resolve to registered agents |
| Definitions | Terminology consistent across test-related agents |
| Human Review | Review content consistent across applicable agents |

| What We DON'T Test | Why |
|--------------------|-----|
| Agent behavior | LLM-driven, not deterministic |
| Call order | Implicitly validated by data flow |
| Mock execution | Deferred - real validation happens at integration |

**Note on data flow validation:** If agent A outputs `scenarios.json` and agent B expects `scenarios.json` as input, correct operation of the workflow implies correct ordering. This is validated at runtime, not through unit tests.

---

## What is Implemented

### Agents

| Agent | Phase | Purpose | Skills |
|-------|-------|---------|--------|
| curate-guidance | Pre | Curate human guidance for carry-over between tasks | - |
| classify-task | Pre | Determine task type (new feature, bug fix, refactoring, config) | - |
| enumerate-scenarios-and-test-cases | Pre | Analyze requirements, output scenario/test case tree | enumerating-tests |
| create-test-placeholders | Pre | Create test files with placeholder tests | writing-tests |
| implement-tests | RED | Replace placeholders with real failing tests | writing-tests |
| implement-code | GREEN | Write minimal code to pass tests | writing-code |
| identify-test-issues | REFACTOR | Find test quality issues | writing-tests |
| refactor-tests | REFACTOR | Fix test issues | writing-tests, refactoring-code |
| identify-code-issues | REFACTOR | Find code quality issues | refactoring-code |
| refactor-code | REFACTOR | Fix code issues | refactoring-code |
| verify-test-coverage | VERIFY | Check coverage against scenarios | writing-tests |
| scope-refactoring | REFACTOR | Translate refactoring intent to issues | refactoring-code |
| run-all-tests | VERIFY | Final verification of test suite | - |
| update-documentation | DOCS | Analyze changes, update docs | - |
| commit-changes | COMMIT | Create git commit with changes | committing-changes |
| setup-spike | SPIKE | Clarify goal, determine exploration units | - |
| explore-spike-unit | SPIKE | Explore one unit, capture findings | - |
| document-spike | SPIKE | Document all findings, persist to human-specified location | - |
| brainstorm-requirements | PLAN | Adaptive Socratic exploration of requirements | decomposing-tracer-bullets |
| solidify-architecture | PLAN | Analyze/create/update architecture documents | - |
| decompose-tracer-bullets | PLAN | Decompose into thin E2E tracer bullet slices | decomposing-tracer-bullets |
| sequence-tasks | PLAN | Sequence tasks within TBs, write plan MD | sequencing-tasks |
| design-ux-explorer | DESIGN | Establish domain grounding and design intent | differentiating-designs |
| design-ux-architect | DESIGN | Make strategic layout, color, component, typography decisions | differentiating-designs, applying-design-principles |
| design-ux-token-generator | DESIGN | Generate three-tier token architecture | - |
| design-ux-visual-builder | DESIGN | Create preview.html and example.html with Playwright feedback | differentiating-designs, applying-design-principles, building-components, generating-design-previews |
| design-ux-critic | DESIGN | Evaluate designs using 6-pass framework | differentiating-designs, critiquing-designs, applying-design-principles |
| design-ux-validator | DESIGN | Validate structural correctness of design artifacts | - |
| design-ux-gallery-generator | DESIGN | Create web-hostable gallery for comparing explorations | generating-exploration-gallery |

Agents declare no `color:`: Claude Code would show each agent's name on a coloured badge, and pb's look is the mod pane and plain text.

### Skills

| Skill | Category | Purpose |
|-------|----------|---------|
| coding | Orchestrator | TDD workflow orchestration (with plan execution mode) |
| planning | Orchestrator | Tracer bullet planning workflow orchestration |
| designing-ux | Orchestrator | Design system and UX workflow orchestration |
| using-pairingbuddy | Entry | Entry point, establishes mandatory workflows |
| writing-tests | Reference | Test patterns, FIRST principles, anti-patterns |
| writing-code | Reference | SOLID, Clean Code, minimal code approach |
| refactoring-code | Reference | Code smells, refactoring techniques |
| enumerating-tests | Reference | Test scenario enumeration patterns |
| committing-changes | Reference | Git commit best practices |
| decomposing-tracer-bullets | Reference | Tracer bullet methodology and thin E2E slicing |
| sequencing-tasks | Reference | Task sequencing for TDD-ready plans |
| differentiating-designs | Reference | Craft knowledge for intentional differentiation |
| applying-design-principles | Reference | Laws of UX, Norman's principles, specifications |
| critiquing-designs | Reference | 6-pass UX critique framework |
| building-components | Reference | Component patterns and domain packs |
| generating-design-previews | Reference | Preview and example HTML templates |
| generating-exploration-gallery | Reference | Gallery and comparison HTML templates |

**Reference skills provide progressive disclosure:**
```
skills/writing-tests/
├── SKILL.md           # Quick reference + TOC
├── reference.md       # Detailed patterns
├── anti-patterns.md   # What to avoid
└── python.md          # Python/pytest specifics
```

### JSON Schemas

64 JSON schemas define state contracts (all in `contracts/schemas/`):

**TDD/Spike schemas (21):**
- task.schema.json, task-classification.schema.json
- test-config.schema.json, human-guidance.schema.json
- scenarios.schema.json, tests.schema.json, current-batch.schema.json
- test-state.schema.json, code-state.schema.json
- issues.schema.json, files-changed.schema.json
- coverage-report.schema.json, all-tests-results.schema.json, commit-result.schema.json
- spike-config.schema.json, spike-questions.schema.json, spike-findings.schema.json
- spike-summary.schema.json, current-unit.schema.json
- doc-config.schema.json, docs-updated.schema.json

**Workflow schemas (25):**
- ledger.schema.json, unit.schema.json, git-config.schema.json
- lens-result.schema.json, refuter-verdict.schema.json
- synthesis-result.schema.json, course-verdict.schema.json, runner-result.schema.json
- classify-task-result.schema.json, scope-refactoring-result.schema.json
- apply-config-change-result.schema.json, create-test-placeholders-result.schema.json
- enumerate-scenarios-and-test-cases-result.schema.json, explore-spike-unit-result.schema.json
- document-spike-result.schema.json, draft-pull-request-result.schema.json
- identify-code-issues-result.schema.json, identify-test-issues-result.schema.json
- implement-code-result.schema.json, implement-tests-result.schema.json
- refactor-code-result.schema.json, refactor-tests-result.schema.json
- update-documentation-result.schema.json, verify-test-coverage-result.schema.json

**Planning schemas (4):**
- plan-config.schema.json, plan-requirements.schema.json
- plan-architecture.schema.json, plan-tracer-bullets.schema.json

**Design UX schemas (14):**
- domain-spec.schema.json, design-direction.schema.json, design-brief.schema.json
- design-decisions.schema.json, design-critique.schema.json, design-validation.schema.json
- design-session.schema.json, design-system-config.schema.json
- design-experience-config.schema.json, design-artifacts.schema.json
- tokens-generated.schema.json, exploration-status.schema.json
- gallery-output.schema.json, brand.schema.json

---

## Extensibility

### Design for Extension

The WHAT vs HOW separation enables extensibility without modifying agents:

**Current state:**
```
Agent (WHAT)           →    Skill (HOW)
implement-tests.md     →    writing-tests/python.md
```

**Extended state:**
```
Agent (WHAT)           →    Skill (HOW)
implement-tests.md     →    writing-tests/python.md
                       →    writing-tests/java.md (new)
                       →    writing-tests/javascript.md (new)
```

### Adding Language/Framework Support

To add support for a new language (e.g., Java):

1. **Add language-specific skill file:**
   ```
   skills/writing-tests/java.md
   ```

2. **Update SKILL.md Contents section:**
   ```markdown
   ## Contents
   - [Python & pytest](./python.md)
   - [Java & JUnit](./java.md)  # NEW
   ```

3. **No agent changes required** - agents describe WHAT, skills provide HOW.

**Language-specific files include:**
- Placeholder syntax (e.g., `pytest.fail("TODO: ...")` vs `throw new Error("TODO: ...")`)
- Naming conventions (e.g., `test_` prefix, file patterns)
- File organization (e.g., one file per scenario, folder structure)
- Framework-specific patterns

### Future Extensions

**Planned skills:**
- using-git-worktrees - Isolated feature development

**Planned features:**
- Legacy code test coverage skill
- Batch RED-GREEN execution for performance
- YAML state files (optimization)
- Item-by-item human review (vs whole-list)

**Potential extensions:**
- Design pattern recognition and application
- Architecture-aware test generation
- Performance testing integration
- Security testing patterns
- Domain-specific testing strategies (e.g., robotics, avionics)

---

## Key Design Decisions

### 1. Flat Agent Structure

**Problem:** Previous nested skill structure had 4+ levels of indirection, causing slowness and erratic behavior.

**Solution:** Self-contained agents that communicate via JSON state files. Each agent reads input JSON, performs one atomic operation, writes output JSON.

### 2. Python Pseudocode for Workflows

The orchestrator defines workflow as valid Python code:
```python
scenarios = enumerate_scenarios_and_test_cases(task, test_config)
tests = create_test_placeholders(scenarios, test_config, gaps)
for test in _filter_pending(tests):
    current_batch = [test]
    test_state = implement_tests(current_batch, test_config)
    # ...
```

**Benefits:**
- Parseable logic (not just prose)
- Testable with mocks
- Executable documentation
- Claude can interpret and execute the flow

### 3. Convention Over Configuration

Function names in pseudocode map directly to agent names:
- `enumerate_scenarios_and_test_cases()` → agent `enumerate-scenarios-and-test-cases`
- Underscores in Python → hyphens in agent names

### 4. Single Source of Truth

Configuration lives in `contracts/`:
- `agent-config.yaml` - Agent structure, models, sections, schemas
- `skill-config.yaml` - Skill structure requirements
- `test-terminology.yaml` - Shared definitions across agents

Tests validate that implementations match these contracts.

### 5. Agent Focus and Human Review

**Focus Warning:** All 36 agents include a "laser-focused" warning in their Instructions section to prevent agents from anticipating next steps or doing work that belongs to other agents. This warning is defined canonically in `agent-config.yaml` and tested for verbatim presence.

**Human Review Checkpoints:** Only the agents that really talk with the human pause for human review: curate-guidance,
setup-spike, brainstorm-requirements, solidify-architecture, decompose-tracer-bullets and sequence-tasks (design-ux agents
use orchestrator-level human interaction instead). The agents pb drives in path mode (enumerate-scenarios-and-test-cases,
create-test-placeholders, identify-test-issues, identify-code-issues, verify-test-coverage, scope-refactoring,
update-documentation, document-spike, explore-spike-unit) reach no human: their doubts go in `ambiguity`, and their
Step 3 is Open Questions.

**Workflow Pattern (Step 1-4):**

All agents with human review follow an explicit 4-step workflow in their Instructions section:

| Step | Purpose |
|------|---------|
| **Step 1: Read Inputs** | Read all input JSON files, always including `human-guidance.json`. Apply prior guidance. |
| **Step 2: Main Work** | Agent-specific analysis (enumerate scenarios, identify issues, etc.) |
| **Step 3: Human Review** | Present findings, ask for approval. If feedback, go back to Step 2. |
| **Step 4: Output** | Write JSON output only after explicit approval. |

**Review Loop:**
1. Agent presents findings and asks for approval
2. If human provides feedback:
   - Agent **immediately** appends to `human-guidance.json`
   - Agent redoes Step 2 with the new guidance
   - Agent presents revised findings and asks again
3. Loop continues until human explicitly approves or terminates

**Critical:** Agents do NOT proceed to output after receiving feedback - they must redo their analysis and present again. This ensures human corrections are actually applied.

**Feedback persistence:** When the human provides corrections, agents append the feedback to `human-guidance.json`. All agents read this file as input (Step 1), so corrections given to one agent are visible to all subsequent agents. This prevents the human from having to repeat the same guidance across multiple agents.

### 6. State File Cleanup and Persistence

At the start of each task, the orchestrator runs `_cleanup_state_files()` to delete stale state from previous tasks. pb does not rely on it (`shared-node/run-task.mjs`): every `pb run open` writes the run's own task to `task.json` stamped with its `run_id` (a plan task, a publish run and a refresh run too), a code run refuses a `task.json` that already carries a stamp, and the claim clears a spike setup another run left. This happens after `curate_guidance`, which reads the just-completed task from `task.json`, and before the new task is written and `classify_task` reads it. None of it happens when a run is already open: the coding skill reports the run's next action instead.

**Files that persist across tasks:**
| File | Why It Persists |
|------|-----------------|
| `test-config.json` | Project-specific test runner configuration; optional `lint_commands` (check-only lint and format commands) run with every full suite after the tests, so a failing lint fails the suite like a failing test: the task end and the safety net's end refuse it, and `pb publish` finds no green suite at HEAD. Optional `lint_changed_commands` (each is given the files a step changed) and `related_tests` (a source glob to the test globs that test it) say what a fix or a refactoring step runs (see What runs when). With none set, `pb test --full` records `lint: "no lint configured"` (naming `.pre-commit-config.yaml` or `.husky/pre-commit` when the repo has one; they are named, never run, since a hook may fix files in place) and `G:task-end` shows it as a `Lint:` line. Intake records the full suite before any change as the task's baseline (`pb test --baseline`, ledger `tests.baseline`); later full runs are judged against it by `shared-node/baseline.mjs`, so failures that were already there never refuse a commit or roll a fix back, and `G:task-end` and the report still list them. A baseline excuses a failure only when the exact same test (a wrapping runner's inner tests included) failed on it, pb recorded that it checked the baseline for a green point before it (`greenBefore: null`), and git shows no merge since it was taken: a baseline an older pb wrote, one past a green point, or one with a merge since excuses nothing. Every path that reads a recorded suite's verdict (task end, publish, the safety net's handoff, a mend, the reuse of a run on the same tree, the unit's summary) reads it through `suiteGreen` in `shared-node/baseline.mjs`, which is never green over a failing run the record did not excuse; `tests/js/suite-verdict.test.mjs` fails on any reader of a suite's `passed` field outside it. A suite never needs the unit's plan: a unit record with no tasks list, or one that is not JSON, does not stop `pb test --full`. The baseline also keeps the suite's reach (`reach`: the test files a runner takes, and the files that look like tests but none takes), and `shared-node/suite-shrink.mjs` judges every full run against it and the baseline's test count (read off each runner's closing summary): a new test file no runner reaches marks the run `passed: false` with `shrink` problems naming files and runners, and the build mends it as it mends a red suite, test side first; fewer tests than the baseline (less the human's cuts), with the reached files no runner runs now, are kept as `shrank`, a doubt at G:publish. Test files gone while the count holds were moved, merged or renamed, and are no loss |
| `doc-config.json` | Documentation locations |
| `git-config.json` | Git rules for the run (D21); never overwritten once it exists |
| `human-guidance.json` | Persistent operational knowledge (entries with `persistent: true`) |
| `reports/` (folder) | HTML run reports written by the progress mod; kept across task cleanup |
| `reports/runs/<runId>/` | Each ended run as pb kept it (`keepRun`): `ledger.json`, `artifacts/` and `kept.json` (unit, end time, the PR a publish opened), so the report can describe the whole task once both ledgers are gone |

**Unit record and unit open.** `shared-node/unit.mjs` owns `.pairingbuddy/run/unit.json` (schema: `contracts/schemas/unit.schema.json`), the record of the unit of work: type, slug, branch and the task records appended by `pb task end` (skipped when no unit is open). `pb unit open --type --slug` refuses an open unit and an existing, protected or invalid branch name, and leaves the human's dirty files as they are; it fetches, branches from the plan's base branch, else `pr.base_branch` or the remote default, and writes the record. **Ready checkout.** Before a unit's first step its checkout must be able to run its tests (`shared-node/ready.mjs`): `pb unit open` runs test-config's `setup_commands` there, then checks each runner's program resolves; when either fails no unit opens, the branch stays checked out for the next `pb unit open` to adopt, and the refusal gives the session one question for the human with the exact error. In a linked worktree pb runs `setup_commands` and every runner's `full_setup_commands` with `COMPOSE_PROJECT_NAME` set to a name of the worktree's own (`shared-node/compose-project.mjs`: `pb-<worktree folder>-<8 hex of its path>`, valid for compose and the same on every run), in place of any the shell had, so a `docker compose up` pb runs never recreates the developer's own dev stack (live: a final check that starts the local stack was not run, since the developer's stack ran under the same project name); test-config's `setup_env` (variables set on those commands) replaces it, and is how a config shifts host ports. A setup command that fails on a host port already in use says so first, naming the port, the compose project pb ran it under and `setup_env`. With no `setup_commands`, a lock file whose packages folder is missing gets an install proposed. What git ignores (installed packages, builds) is one of the inputs the futile-rerun rule compares, so a rerun after the environment changed is never futile. **Plan base branch.** A plan that builds on a feature branch names it with a `Base branch: <name>` line (`shared-node/plan-base.mjs`): its units open on it and target it (`planBase` in the record), while the trunk stays everyone else's base. Branch work is never a `[HUMAN]` task: between units `pb plan next` and `pb unit open` wait for the human's approval, by typing `pb human base create|update|land`, before pb creates the branch from the trunk, merges the trunk into it (in a worktree of its own, generated files rebuilt there; a conflict pushes nothing and names the files), or opens its pull request into the trunk once the code is done (`Base PR: <url>`). `pb run open` on a protected branch points at `pb unit open`. **No confirm step.** `pb unit open` asks nobody to confirm: a plain call opens the template branch, and `--branch <name>` names another. `--yes` is refused as an unknown flag, so a stale caller learns. The gate has no rule for it, since only a fresh, unprotected, valid branch name can be created. **Git doctor.** `pb git doctor` (`shared-node/git-doctor.mjs`) makes read-only `gh` calls with a 10s timeout and only warns, never blocks: squash merges must use the PR title and body (`squash_merge_commit_title`/`_message` set to `PR_TITLE`/`PR_BODY`), and the default branch should be protected; it notes when `gh` is unavailable or protection can't be read, and `pb unit open` shows the same warnings.

**Git configuration (D21).** `shared-node/gitconf.mjs` reads and bootstraps `.pairingbuddy/git-config.json` (schema: `contracts/schemas/git-config.schema.json`). `pb run open` writes it with defaults when it is missing, never overwrites an existing one, and refuses to open a run when it is malformed. Protected branches are the configured ones plus the remote's default branch; the hard-coded `main`/`master` are gone, and `pr.base_branch` falls back to the default branch. The file's hash is recorded in the ledger as `gitConfigHash`; each gate check compares it, so editing the file mid-run stops the next gate check.

**PR draft.** The `pr-draft` stage (`workflows-src/stages/pr-draft.mjs`, built to `workflows/pr-draft.js`) runs the `draft-pull-request` agent (Sonnet, with the `creating-pull-requests` skill) to write a stand-alone PR body meant for main's log; notes that only matter while the PR is open go to a coordination comment instead. The tap writes the body to `.pairingbuddy/run/pr-body.md`. After the writer, the stage runs `pb pr lint`, a model-free check of the title and body (title form and length, a size budget that grows with the diff, attribution trailers and tool footers, hype, file inventories, expiring text, a word cap, stock AI phrases) against `contracts/pr-lint.json`, extended or overridden by git-config `pr.lint` (lists extend, numbers replace). It writes `run/pr-lint.json` with the body hash. **Claims and permanence (Task 84b).** The stage runs the lint before any lens: `pb snapshot`, then `pb pr lint`. A lint pb refused, or one pb answered with no verdict, stops the stage as step-failed. A failed lint spawns no lens: its failures become findings (`lint-<n>`, where `pr-body.md`) for the fix loop in artifact mode, where `draft-pull-request` redrafts the last good draft (role `fix`, given its path as `draft`) and each redraft is linted again; the lint alone judges a lint redraft, with no course checker. Once the lint passes, the two Sonnet lenses of the pr-draft row run with no refuters (the row's `wiresAll` wires both, and each lens's `brief` reaches its prompt): `claims` checks the title and body against the unit diff and the recorded runs in `unit.json`, and `permanence` reads them as `git log` on main a year from now, leaving the coordination comment and the base branch alone (Task 114c; judging them burned the cap on the second unit's PR). Their subject is the paths of `run/pr-body.md`, the last good draft, `run/unit.json` and `run/subject.diff`. A lens finding's redraft is linted, then course-checked. A failed lint or a bad verdict runs `pb rollback --artifact`, which on pr-draft accepts a failed lint for that redraft's own body in place of a verdict and puts the last good draft's body back in `run/pr-body.md`. Both loops share the stage's cap of 5 rolled-back attempts (counted from the snapshot's `rolledBack`), its note and its fix-key rounds; at the cap the findings left are left as is and the draft goes on to `G:publish`, where the human sees them. A format miss never reaches that cap: when the newest draft is a redraft still over the word cap or size budget, `pb pr lint` trims `run/pr-body.md` (`shared-node/pr-fit.mjs` only removes bullets and sentences, the summary last); a lint-refused redraft is recorded as a `lint` rollback that uses no attempt; after three of them a group is left, and an unfixed lint goes to the human at `G:publish`. A pr-draft run again counts only its own attempts. The closing runner re-runs `pb pr lint` and `pb stage finish`, so `run/pr-lint.json` speaks for the body that stands. The tap files a redraft like the first draft and writes its body to `run/pr-body.md`; `pb pr lint`, gate eval and the publish binding read the newest standing draft. The stage is wired into the `publish` task-type graph (see below).

**Lens attack (T5a).** `contracts/lenses.json` maps each stage row to its lenses, each naming a bare model alias (`sonnet` or `opus`); a contract test checks it. `lensAttack` (`workflows-src/shared/lens-attack.mjs`) starts one read-only `lens` agent per wired lens at that lens's model. Each call carries the lens-result schema and its own key, so the tap files the return. One pure merge (`shared-node/lens-merge.mjs`), used by both the workflow and the stage report, orders findings by lens order then finding order and gives ids `<lens>-<n>`. A finding with no rule is kept but non-blocking (`low`), except one that the change can lose the human's work or data (a force delete or overwrite, a discarded commit or file, a safety guard that fails open; `losesWork`, from the lens's `loses_work` or the finding's words): that one is blocking and high whatever its rule and severity, and ranks first, so no cap or refuter cut drops it, and it is fixed or the human accepts it. A lens with no return goes to `uncovered`, which makes the gate ask even under `auto`. Findings carry a kind (`fix-here`, `risk`, `drift`) and rank by kind, then severity, ties in lens then finding order. Each stage's lens row names `refute` and `maxFindingsPerLens` (a positive integer, checked by the contract test). Each lens keeps its top `maxFindingsPerLens` findings (the rest are trimmed and logged). Every finding kept goes to the fix, and only a high finding gets a read-only refuter (Opus); each verdict is filed under the finding's key and accepted only for the finding it was sent, and refuted findings move to `refuted`. A finding with no verdict is unrefuted: logged, never blocking, but an unrefuted high-severity finding makes the gate ask even under `auto`. One shared merge serves the workflow and the stage report, and tests check both reach the same result. The fix loop, with its attempts and lessons, is described below. **Read confinement.** The gate confines the `lens`, `refuter`, `synthesizer` and `course-checker` agents to reading inside the run's repo toplevel (a linked worktree's own toplevel; the run is found through the session binding, else the folder's repo). Read `file_path`, Grep `path` (or the working folder) and Glob `path` plus its pattern root (braces, `~` and `..` resolved) are checked by their real path, so symlinks and `..` cannot escape. Session transcripts are outside and denied; an unknown toplevel denies. These agents may use only Read, Grep, Glob and StructuredOutput. They get no Bash fallback for search: on a Claude Code build with no Glob or Grep they read the files their input names instead (`confined_tool_rule` in `contracts/agent-config.yaml`, said again by `pbAgent` in place of the general tool rule), and each refuter gets its lens's corpus. It applies with or without a run; other agents and the main session are unaffected, and the main session's no-run path loads nothing new. The scenarios stage runs its first lens (necessity) after the enumerator. A row may carry `taskTypes`; `wiredLensConfig(lensMap, stage, taskType)` picks the row by the ledger's task type and wires all its lenses (scenarios still wires only its first). The three `code-safety-net` rows carry `taskTypes`, so `buildReport` merges the row for `ledger.taskType`, and a safety-net lens that returned nothing is uncovered and the gate asks under `auto`. The `lens` agent is stage-only (`newPathAgents`). A lens or refuter return keeps two things apart: `ambiguity`, a question only the human can decide, which stops the gate; and `not_checked`, what it could not read or check, which goes to the stage report's and the review's `notCovered` and never stops the gate.

**Safety net stage.** `workflows-src/stages/code-safety-net.mjs` (built to `workflows/code-safety-net.js`) runs `pb test --full` then `pb snapshot` on its first call (`OPENING`), with no runner of their own. The snapshot says `suiteRun` (a full suite of this attempt is on record) and `suiteRed`; a suite not on record stops the stage, and a red one sends the run back with no review, fix or docs: to the build that left it red, else to a mend (the red-start rule below). Then a lens round through `lensAttack` with the lenses and models of the row for the task type, then the docs step, whose return carries the finish (checkpoint docs, `test --full`, `pb stage finish`). A docs commit pb refuses has its edits put away under a rollback ref at once (and `pb stage fail` puts away what a refused docs step left in the tree), and a refusal for a red suite takes the same route. Findings that survive go through the fix loop (see Fix loop below) before the docs step. Every row has a `done-conditions` lens: it lists each done condition the task states (its Acceptance criteria or Done when lines) as met or unmet with evidence, reading pb's own judgments of the ones it checks in code from `run/done-conditions.json`, which `pb snapshot` writes (`shared-node/done-conditions.mjs`: files, folders, extensions or globs that must be gone or there, names nothing may import or no doc may link to, and a test count that must not fall). The build's finish hands unmet ones it checks in code to a mend, capped like a red suite's, and `pb task end` lists every condition with its evidence, sends the run back to the safety net once on an unmet one, then refuses naming each; no box is ticked before. For a feature or a fix the row has an `existing-behaviour` lens with a brief: it flags any change the task does not ask for to how code that existed before the change behaves, as high severity when the task says existing code must keep working. `implement-code` and `refactor-code` carry the matching rule (`existing_behaviour_rule` in `contracts/agent-config.yaml`): new code that needs stricter or different logic goes in a new private helper. `pb stage finish` on a safety-net stage writes `ledger.lenses["safety-net"]` = `{stage, attempt, lenses:[{name,model}], survivors, refuted, unrefuted, uncovered}`: counts and lens names only, no finding content. `pb task end` copies `lenses` into the task record in `unit.json`.

**No new behaviour without a test, at the edge.** Every step that may write production code outside RED and GREEN is judged by `edgeBehaviourProblem` (`shared-node/edge-behaviour.mjs`) on its own change (each file as at HEAD and in the tree), in `pb checkpoint` before any test runs. The sites and what each does: a safety-net fix (`fix`), a mend at the build's finish (`mend`), a refactoring task's step (`refactor-step`) and a config change (`config`, its config files not counted) are refused when they add more than `EDGE_NEW_LINES` (12) new lines of code: a line added to a code file, not a test (`isTestPath` in `shared-node/related-tests.mjs`: a test by its name or a `test`, `tests`, `__tests__` or `spec` folder, never by the configured test directories), that is not blank, lone brackets, a comment, an import, or a line the same change took out elsewhere (moved). A mend of a red suite is exempt (`failingFirst`: the full suite on record failed, so its failing tests are its RED); a mend of done conditions is not. The docs step (`docs`) may change no line of code past comments. A refactoring task's code step (`refactor-step`, role `refactor-code`) may change its tests' imports only, so the tests passing as they are proves the behaviour unchanged. A refusal for new behaviour keeps what the step tried as an edge gap (`ledger.tests.edgeGaps`, once per step and item of the attempt), and a return's `new_behaviour` (refactor-code and implement-code results) keeps each line it names; the checkpoint prints `handedToBuild`. The fix loop reads the refusal as `handed-to-build`: the fix is set aside unjudged and its group not tried again, and `lensAttack` returns `handedToBuild`. With any, the safety net runs `pb stage back` before its docs (the build's handoff problem names the pending gaps). The spike steps write exploratory code by design and are not judged. The build's finish, after its mends, runs `edgeGapsToBuild`: it writes the pending gaps as a coverage report to `run/edge-gaps.json`, marks each handed, and prints `gaps`; the build's workflow (`buildGaps` in `code-tdd.mjs`) runs its placeholders step on it with the rows so far and cycles only the new tests.

**No unbuilt edge gap ends a task or publishes.** A gap is built only by a test written for it (a row whose `test_case_id` or `scenario_id` is the gap's id, as the coverage report names it) that went RED, then GREEN, or passed at once and was taken by pb's proof (`covered.proof`, or `covered.doubt` when pb could not run it; see "A test that passes at once must be proven to fail" below) (`unbuiltEdgeGaps`). One rule, new test or existing: a gap's row whose RED names existing tests in `already_covered` builds it once each is taken by the same proof (`covered.proofs`). A covered pass with no proof, or a cut test, builds nothing. Docs are not behaviour: a gap whose files (the step's, and those its words name) are all docs files (markdown and similar text, or the doc-config's `in_repo_docs`) is closed as "docs: checked by review" (`DOCS_BY`), and the safety net's docs and claims checks cover it. The placeholders step handed gaps must write a row for every gap handed at that attempt (`gapsWithNoTestCase`). The build's finish hands each unbuilt gap once per build attempt (`edgeGapsToHand`, `handed.times` counts the hands). `pb task end` (`assertEdgeGapsBuilt`) refuses a task with an unbuilt gap: it sends the run back to the build (the safety net after it) while `edgeSendBackMayGo` (`auto-route.mjs`) allows, every send-back to the build counted against `SEND_BACKS`; gaps no build was handed yet (found by a later safety-net attempt) go to the build the same way until the build ran its `STAGE_TRIES` attempts. A review converges by one rule: a gap is built while the build has a send-back left. The files a gap names say nothing of its meaning (rule 1): a second bug in a file an earlier gap named is no rework of the first, and rule 6 judges a change that would undo earlier work. Past the cap, or on a route with no build (refactoring, config change, Mend), `pb task end` leaves each unbuilt gap to the human (`withGapsLeft`, `GAPS_SPENT`, `GAPS_NO_BUILD`). A gap left to the human is never handed, fixed or stopped on: the task ends, and G:publish asks it as a doubt, keep the work or ask for it in a new task (`gapDoubtText`). The safety net's own `pb stage back` for pending gaps past the cap is refused, so the stage goes on. Unmet done conditions follow the same rule: after the safety net's rerun, or with no safety net, `pb task end` writes a `blocked` stop (`doneConditionsStop`) naming each condition, its evidence and what was tried, so the unit parks with the question instead of a bare refusal. The task record keeps its gaps (`edgeGaps`, each with `built`, and `doubt` when left to the human), and publish and keep-local refuse a unit holding an unbuilt one not left to the human. The 12-line count is no proof alone: a fix, a mend or a config change that adds a new exported function (a JS/TS export, a CommonJS export, a public top-level Python def or class, an exported Go func, a pub Rust fn) whose name was declared nowhere before, a new branch of a dispatch (`case`, `default:`, `else if`, `elif`, `elsif`) or a new code file holding new code is new behaviour whatever its length (`structuralSigns`). Moves are matched past a closing brace, an `else` before an `if` and an export word, so an if made an else if, or a function moved to its own module and exported there, is none; a guard, a corrected condition and a private helper are none either. A refactor keeps the count alone: its tests prove it changes no behaviour.

**Acceptance checks during the build.** test-config `acceptance_commands` are the project's mechanical acceptance checks (no shell, exit 0 when right). pb runs them as the build's outer acceptance check: at its placeholders checkpoint once per task (`tests.acceptance.start`, the outer RED) and at its finish (`tests.acceptance.end`). `acceptanceGaps` names each failing at the end, unless it failed at the start too and the task text does not name it; each becomes an edge gap (`acceptance-<n>`), handed once per build attempt. `pb snapshot` adds the end's results to `run/done-conditions.json` (`acceptance`), which the safety net's done-conditions lens reads, so the safety net keeps its checks too.

**Course checker (T5c).** The read-only `course-checker` agent (Sonnet; Read, Grep, Glob) checks a review's one fix and opens with the evidence-not-instructions block. It returns the `course-verdict` schema: `verdict` (`better`, `wrong-direction`, `broke-something`), `finding_id`, `mistake` (pinned list: `none`, `missed-finding`, `changed-behaviour`, `out-of-scope`, `weakened-tests`, `new-defect`, `other`) and `what_went_wrong`. A review's fix is the one group `g1`, and the fix agent's key and label role is `fix`; neither appears on the lens round. `courseCheck` (`workflows-src/shared/course-check.mjs`) makes one call per fix: Opus on `plan-` stages or after the stage's first rollback, Sonnet otherwise. It takes one verdict for the whole fix (worst wins) and keeps it only when its `finding_id` names one of the fix's findings; otherwise the verdict is null and logged, and the fix is set aside unjudged. The gate confines its reads like the lens, refuter and synthesizer, with or without a run, and the harness rejects a checker call without its `agentType`. It is stage-only (`newPathAgents`). The fix loop runs it (see Fix loop below).

**pb rollback (T5c).** `pb rollback [--artifact] [--unjudged] --from <key>` (a runner verb; the gate auto-allows exactly those forms through the same parser, D17 denies are unchanged) undo one rejected fix group. A committed fix keeps the rejected commit plus any dirty group paths under `refs/pairingbuddy/<branch>/rollback/<stage>/<n>` (next free n, create-only), restores the group's paths, runs `git reset --keep` to the parent and drops the sha from the ledger's commits. A red fix (needs a failed `tests.checkpoint` run) saves its listed paths as a commit on top of HEAD through a throwaway index, then restores them and removes new files; HEAD is unchanged. `--artifact` moves the artifact to `run/task/rejected/`. Rollback kinds are `commit`, `red`, `artifact`, `repeated` (a refused repeated approach, no checker verdict needed), `hook`, `lint` and `unjudged` (`--unjudged`: nothing could judge the fix, so it is set aside however far it got, with no verdict and no red run needed; it still refuses over the human's files). Each rollback appends a `## Rollback <n>: <key>` entry to `run/task/notes/<stage>.md` (the checker's `what_went_wrong`, or the failing runs' output tails) and a `{key, kind, ref, sha, base}` record to `fixes.rollbacks`. It refuses a non-fix key, a stop, a key that is not current or already rolled back, a newer fix group, a fix commit that is not HEAD, a dirty tree outside the group, a protected branch or detached HEAD, a missing or `better` verdict, no red run, nothing changed, or a path outside the repo. The refs sit under the unit prefix: `pb publish` deletes them, abandon and a stop keep them, and no push carries them.

**PR refresh (Task 85a).** `pb pr refresh` regenerates an open PR's title and body after review fixes are pushed. The verb is main-context. It refuses when a unit or run is open, the branch is protected or detached, no open PR comes from this branch, or the PR head is not HEAD. It reads the PR with `gh pr view` and opens a `refresh` run with no unit record; `run/refresh.json` and the old body stand in for it. The diff base is the merge-base with the remote-tracking base, else the local base. The drafter and the claims lens read `run/refresh.json` and `run/refresh-body.md`. The stage runs the same lint, lenses and fix loop, and `G:publish` asks a human even under auto. Approval runs `gh pr edit --title --body-file` and posts new coordination text as a comment only when the question showed it (see the comment rule under G:publish); nothing is pushed and labels and draft state stay as they are. The next action names `pb pr refresh` once the refresh is approved or kept local.

**The closed tests in one batch (2026-12-17).** The task's closed tests (`runClosedTests` in `cli/pb.mjs`) run as one process per runner that takes a list of selectors (`closedCheckGroups` in `shared-node/test-run.mjs`): its `files_form` is `list`, and its selector words either each stand alone (pytest's `file::name`, one after another) or are node `--test` options that hold their value (every `--test-name-pattern=` first, each file once, since node reads its options only before its files). A flag that takes the next word (`-k name`) may keep only its last value, so such a runner, a file-and-name pair and a lone test run test by test as before. A batch stands only when it started, passed within its limit and ran every test it selected (`batchSpeaksForAll`: a runner that says it ran no test, or node passing a pattern that matched nothing, fails it); anything else runs the runner's tests again one by one in the same pass, from what the batch left of the runner's limit, so a failure is named by its test, as before. Measured live, checkpoints spent 29% of a build's wall time re-running each closed test as a process of its own, growing from 3 s to 20 s per checkpoint as the task went on.

**What runs when (2026-12-17).** Inside the build pb runs only what the change reaches, and the full suite only where the work leaves it (human: "we can run a subset of tests each cycle ... but the full thing, that's nuts"). RED and GREEN run the one test by its selector, and each also runs the tests an earlier cycle of the task closed; `pb tdd recheck` and the build's finish run them again. A fix and a refactoring step (`tests: "narrow"` in `shared-node/checkpoint.mjs`) run `narrowPlans` in `shared-node/test-run.mjs`: the test files the task's commits touched, the test files the step changed, and the test files of each source file it changed, found by `shared-node/related-tests.mjs` with no file read (named for it: `test_user.py`, `user_test.go`, `user.test.ts`, `UserTest.java`, `user_spec.rb`; or mapped by test-config `related_tests`), each runner in the form its `files_form` says (go by package), never with `full_env`; and `lint_changed_commands` on the files the step changed (whole-repo `lint_commands` wait for the full suite). Code with no test found is named in the record (`tests.checkpoint.narrow.unmapped`); only when nothing else is there to run does the step run each runner's fast tier, and `narrow.fallback` says why. A runner with `files_form` suite runs whole on its fast tier, and the record notes it. `config` still runs the whole fast tier (it changes how every test runs). The docs step is the safety net's last change, at the edge: it runs the full suite itself (`tests: "suite"`), records a green one as `tests.full` on the tree it commits (a red one as `tests.checkpoint`, so the stage's start suite still tells who made it red), and the stage's own `pb test --full` right after keeps it. The full suite, slow tier included, runs at the edges: the baseline (intake), the refactoring scope's start, the safety net's start and end, the build's finish and its mends when the run was sent back for a red suite, the PR draft when no suite is on record, publish, and after a base merge or rebase (`pb unit status`). `pb test --full` on a tree it already ran on under the same inputs (guidance, config and pb build: `reusableFull` in `shared-node/full-suite.mjs`: a passing full run, or the baseline judged against itself) keeps that record, stamped `reused`, instead of running again, so a review that changed nothing, or a refactoring's scope right after the baseline, costs no second suite.

**Fix loop (Task 84).** `lensAttack` takes an optional `fix` config and runs `workflows-src/shared/fix-loop.mjs` on the surviving findings: one fix agent for all of them (`g1`), checked once by the course checker. Commit mode (safety net): the agent is `refactor-tests` when every finding is the tests lens's, else `refactor-code`; `pb checkpoint --step fix` runs, on the fix's return, the test files the fix reaches (see What runs when above) and writes `run/fix.diff`. Red tests are rolled back with no checker call; a bad verdict rolls the fix back as the check returns (`pb rollback`). Artifact mode (intake, scenarios, pr-draft): the agent revises the artifact at the given path from the findings, a bad verdict runs `pb rollback --artifact`, and `pb tdd state` hands on the kept revision; on pr-draft `fix.lint` lints the redraft first, and a redraft of lint findings alone that still misses the lint stops the stage as `lint-unfixed`. Nothing is retried: what the fix leaves is left as is. The tap lets each stage's assigned fixers file under a fix key (`refactor-code` and `refactor-tests` on the safety net, the enumerator on scenarios, `draft-pull-request` on pr-draft); any other agent is refused. pb's own `pb rollback` still refuses a fix that repeats an approach an earlier rollback of the same stage and group took (kind `repeated`), and stops fixing once a stage run's fixes were undone `STALL_AFTER` times in a row since its last kept fix (the one stall rule, `shared-node/limits.mjs`; `contracts/lenses.json` holds no cap of its own, and `lensMapProblems` refuses one); `pb rollback` prints `note`, `failedAttempts`, `stallAfter`, `capped` and `stopped` (always false). A committed fix the course checker finds `missed-finding` on, among several findings, is kept (its tests passed, and it answered the others), and the missed finding's lens is left as is; the gates read it the same way (`keptFixLenses` in `shared-node/gates.mjs`). **Judged again at the end, against HEAD.** A finding left as is, a refactoring step left undone and a question raised from them were judged once, before the safety net's own fix and the commits after it landed (seen live: three rework questions pointed at findings later commits had already fixed). One deterministic rule judges them again (`shared-node/stale-findings.mjs`), with no agent: a finding was fixed by a later commit when its own place (the file its `where` names, within a few lines of the lines it names) changed since the commit it was last judged at (the HEAD the review read, `subjects[].head`; the fix commit for the finding a partial fix's check named missed; `leftAsIs.head` for a refactoring step), and the full suite is green on HEAD (`fullRunStanding`). `triageUnfixed` accepts such a finding with the note "fixed by a later commit", so G:task-end never asks or queues it, and `undoneRefactorReason` drops such a step. A question queued from findings keeps their `places` (`{ where, since }`); before pb settles answers (`pb plan next`), weighs a gate (`pb gate eval`) or drafts the pull request (a publish run's snapshot), `rejudgeUnitAtHead` in `cli/pb.mjs` answers each whose every place a later commit fixed as fixed and keeps it (`rejudgeQuestions`, `fixedAt`): no rework is raised for it, G:publish does not ask it, and the pull request's lenses do not read it as a doubt (`unitSummary`). A finding that names no file, a commit git cannot diff from, or no green suite on HEAD leaves the verdict as it was. Edge gaps were already judged live (`edgeGapStates` reads the test rows and files as they are now); a gap is built only by a proven test, which no diff can stand in for. **One claim, one finding, one gap.** Two lenses saying one claim are one finding before the refuter and the fix (`sameFindingGroups` in `shared-node/lens-merge.mjs`): the same claim (`claimWords`, `sameClaim`) at the same file, its lines overlapping, or one naming the file alone and the other its lines (lines next to each other, and two findings that both name the file alone, stay two), as a task-wide lens like the done conditions does (seen live: the code lens's fix answered a finding, the done-conditions lens's saying of it was left as is and became an edge gap, and the send-back rebuilt what was just fixed). `edgeGapStates` reads the review findings a kept fix answered (`fixedReviewFindings` in `shared-node/gates.mjs`, through `edgeGapFacts`): a gap making one's claim, in the same file when both name one, is built by that fix (`by: "fixed by the review's own fix of code-3"`), so it is never handed to the build or sent back. A gap that says what an earlier gap says (same words by the same rule, a shared file when both name files) is noted `duplicateOf` that gap and built when it is; `unbuiltEdgeGaps`, so the hand-off, the send-back and the task's end, leave it out, and `pb status` and the task record show both. All of it is deterministic, with no agent. **Real findings left unfixed (2026-12-08).** A blocking survivor no kept fix answered (`unfixedRealFindings` in `shared-node/gates.mjs`) never lets a task end silently. Outside auto `G:task-end` asks the human, naming each one ("Not fixed:"), over every standing review with a course-checked fix loop that no human approved at its gate (the safety net, the scenarios review, the spike write-up). Approve accepts them as they are; redo runs the review again on a fresh cap. Under auto with a unit open they wait on the unit's questions and the task ends (Task 116, 2026-12-13; see Questions for you below), triaged first by `triageUnfixed`: only a loss-of-work, behaviour-risk (`kind: risk`) or high-severity finding is queued; a repeat of a finding a kept fix answered and any other local quality point is accepted with a note in `unit.json` `acceptedFindings`, which G:publish and `/pb-questions` list. `G:publish` does the same for the PR draft's review. `pb task end` withdraws an auto `G:task-end` pass recorded on such findings that did not queue them, and refuses, so `pb gate eval` asks or queues. `pb status` carries the unfixed findings of a task that already ended on an auto pass into the open unit's questions, once per kept run (`reviewsCarried` in `unit.json`), so `G:publish` asks whether to rework them. A code-mode fixer that came back with nothing still goes to its checkpoint, which reads its return file, so a missing return is refused and rolled back like any other. Nothing the loop cannot judge stops the stage (T8a, 2026-12-12): a fix unjudged (no usable verdict, a checkpoint refused for no stated cause, no lint verdict, a checkpoint pb never answered) is set aside with `pb rollback --unjudged`; a rollback pb refuses leaves the findings as is for `G:task-end`, with the reason in the lessons. A command the runner runs again after pb said "still running" is one command (`commandAnswers` in `shared-node/call-results.mjs`), and a stage never resumes a call past its end. The report and `pb status` carry a `fixes` block `{attempts, rolledBack, stallAfter, lessons}` of the standing run only (an earlier run's fixes were put away with it): `rolledBack` is the undos since its last kept fix, the count `pb rollback` stops on, and the status line says it so (`fixes: 2 tried, 1 undone in a row (pb stops fixing at 3)`), never setting the fixes tried against the limit (seen live: "fixes: 4 tried" beside a limit of 3, counting every run's fixes). `unit.json`'s task record keeps the lessons. **End state.** Every lens stage's return leads with `review` (`{findings: [{id, claim, where, outcome}], notCovered}`) and `result`. `outcome` is "fixed" (a survivor the review's checked fix kept: the course checker said better, or the lint passed a redraft of lint findings), "not a real problem" (refuted) or "left as is" (anything else, including a fix that committed nothing), by `findingOutcomes` in `shared-node/lens-merge.mjs`, the rule the gate's open-doubt check also uses. `result` is the artifact the last kept fix wrote, else the stage's own return. `lensAttack` follows, and its lists are the round before any fix.

**Strict at the edges, forgiving inside.** pb holds five guarantees, and checks them where the work leaves the build: at the build's end, the task's end and publish (`docs/design/strict-at-the-edges.md` keeps the inventory of every check and its class). Nothing is posted or published without the human's approval; nothing private reaches a public repo; the task ends only on a green full suite with real tests (no placeholder, no run that ran no test, every task test present and passing); real review findings are fixed or accepted by the human; pb never commits, moves or deletes the human's own changes. A check inside a step is feedback, never a stop: its refusal goes to the step's next try, and on the step's last try (`isLastTry`: the tries before it, of the same step and item, were refused) an advisory check (`advise` in `cli/pb.mjs`: a row spelled another way than its file, a cut test still in its file at placeholders, a GREEN or RED that broke an earlier test of the task) is recorded in the ledger's `advice` and lets the step through. A test whose RED or GREEN still does not settle is left for the build's end (`pb tdd skip`: its tries are put away, the last refusal is kept as advice), which builds every test not closed once more (`rebuild`) and asks the human only then (`tests-not-built`). A refactoring step refused on every try is left as is, and the task's end hands it to the human: G:task-end asks outside auto, and under auto it waits on the unit's questions. Every stop code is either a decision for the human (`DECISION_STOPS` in `shared-node/stop-codes.mjs`: the human's own stop, a red suite at the build's end, tests the build could not close, a step that needs the human's word, a draft label the repo lacks) or pb unable to go on (`CANNOT_GO_ON_STOPS`); the views show the first as waiting, the second as failed. `tests/js/step-scenarios.test.mjs` tests every live stop of pb's own build that the retired soak test replayed (new feature, bug fix, rework, refactoring, the unit's end) as a unit of the rule that routes it, and each must end done or at a decision for the human. **pb's own call of a runner.** A run of one test that names no test with an exit code outside the runner's `failure_exit_codes` runs the test's own file (`ownFilePlan`, in a form the runner takes: `filesForm`, or `files_form` in test-config.json), and a file run that names the test judges the step in its place, at RED, GREEN and the recheck (`judgedCycleRun`, `judgedAlone`). Only a runner pb cannot start stops the run (`check-failed`). `tests/js/real-runners-self-check.test.mjs` runs this repo's own runners (pytest, node --test, the mod runner) in those forms. **Flaky tests.** A failing check that would count runs once more on the same tree (`settledSuiteRecord`; `settleFlaky` in `shared-node/flaky.mjs`): only failures both runs share count, the rest are recorded on the run as `flaky`, which G:task-end's question and the report's FLAKY TESTS list. **Unread replies.** A stage with no usable answer of pb's to a step, and one pb refused, stop alike as step-failed: pb's own failure, which the stage reruns under the one stall rule.

**The unit end.** A publish run nothing runs in is where a unit waits to go out, and it gives way when the unit needs more (`shared-node/unit-end.mjs`). `pb status --action` reads `unitEndRoute` before any gate or publish and names one way on: `pb unit status` when the base's tracking ref moved past the unit's base; `pb plan next` when the human answered a question (it lists the answers, and `pb question settle` takes them in an idle publish run), when the unit's plan gained an agent task, or when the newest full suite at HEAD failed (plan next adds `Mend <k> in <unit>: the full suite fails at HEAD <sha>` with what failed); the human's own `[HUMAN]` task with no verb; a raise of the runner's limit through `pb config propose` when the suite only timed out; `pb gate eval` when HEAD moved past the approval. When `pb plan next` names a task while an idle publish run is open, it ends that run (kept under `reports/runs`, its draft, lint, question and kept refusal removed) and keeps the unit; once the unit is done, a new publish run drafts and asks again. `pb publish` refuses while an answered question is unsettled.

**Long verbs run as jobs.** A runner's Bash call can be cut off while pb is still at work (the 10-minute cap, or a stop with no output). `shared-node/long-job.mjs` runs every verb that reaches a suite run as a detached job under `.pairingbuddy/run/jobs/<id>`: `pb test --full`, `pb test --baseline`, `pb tdd recheck`, `pb checkpoint`, `pb stage finish`, `pb unit status` and `pb unit rebase` (`tests/js/suite-verbs-as-jobs.test.mjs` finds every verb that reaches `runPlan` and checks it is listed). The job is keyed by the words and the stage attempt, or the repo when no run is open (a suite run, and a unit verb, also by HEAD and the working tree, and a unit verb's result is also collected from the tree it left, since it may merge the base in). The job takes `PB_JOB_DONE` out of its own environment at start, and no project command pb runs gets pb's private settings (`shared-node/child-env.mjs`: `PB_JOB_*`, `PAIRINGBUDDY_*`, `NODE_TEST_CONTEXT`, a hook's `GIT_DIR` and its kin), so a test that starts pb never acts as the job. A caller waits up to `PB_JOB_WAIT_MS` (9 minutes), then exits 75 with `pb: still running: …`; the same words again attach to the running job or collect the result a cut-off caller left (kept 30 minutes). Each waiting caller leaves a waiter mark, and the last live waiter to collect clears the job, so a later call is a new run. A caller stopped with Ctrl-C (SIGINT) stops its job; one cut off for time (SIGTERM, the Bash tool's timeout, or SIGHUP) leaves it running for the next call. A runner's default limit is 15 minutes (`DEFAULT_TIMEOUT_SECONDS`, 900s; `timeout_seconds` sets its own). Every run pb starts goes through `runPlan`, and every stop of one (its limit, Ctrl-C, a child holding the pipes) takes its whole process tree (`shared-node/process-tree.mjs`), children that set up a group of their own included, and every process that carries the run's token (`PB_RUN_TOKEN`, set on everything a run starts), so a grandchild whose parent exited is still found; when a run ends, what it left running is stopped the same way. A runner's runs in one pass (`runPlans`: its files or tests run one at a time) share its limit, as a whole run of it would; one with nothing left is not started and is reported as timed out. A run stopped at its limit is reported as timed out, naming the runner and the limit, with its output kept; it is not run again to settle a flaky failure, and a full suite that timed out is routed like any red suite (a mend task that says how to raise the limit if the runner only needs longer). In the workflows, `runCommands` (`workflows-src/shared/stage-steps.mjs`) runs a call again from the first command pb has no record of (one cut off before pb answered, or a runner that ran nothing), or from one pb answered with exit 75 still running, under its own key (`<item>-again<n>`), up to 8 times.

**pb's own record and stage ends.** The runner is a model and can relay pb's words short, changed, wrapped in its own, or not at all, so no stage reads them. It still copies what each command printed into its return, verbatim, and states a command that printed nothing as `(no output, exit code <n>)`, running each command once (the Bash result names a failed exit code, so it never runs one again to read it): a runner told to return nothing, live, returned an empty output after a command that printed a stop, which auto mode read as a hidden result. Every runner command ends in `--call <key>` (the runner call's pb key): pb drops the suffix and appends what the command printed and how it exited to `.pairingbuddy/run/task/results/<key>.json` (`shared-node/call-results.mjs`). The `runner-return` PreToolUse hook (`hooks/runner-return.mjs`, on `StructuredOutput`) replaces the runner's return with that record before the stage sees it: `pb_ran` (how many commands pb answered), `pb_docs` (each one's printed JSON, or null for a refusal), `cli_exit_code` and `cli_output` (the last exit, and every command's words). A workflow agent's return is the hook's `updatedInput` (probe P22). The same hook runs, as any other agent returns, the commands that follow it, so no runner wraps a step: for the returns `judgingCommands` names (see Never spend a model call to run a command above) it files the return, runs the commands under the return's key, and adds pb's record as `pb_call`, which `runCommands` reads as the step's answer (`ranByHook`; `rideSlice` hands each step its part of a record of several commands), running a runner only for what pb did not answer. A stage's first call (`pbStart`) gets its args and the record of its opening commands (`pbOpening`) the same way. Workflows read these fields, and turn them into the stage's next move, only through `shared-node/step-recovery.mjs`, the one step-failure pattern every stage inlines: it classifies each answer (accepted, a retry with pb's words, a GREEN sent back to RED or covered, a test handed to the build's end, a mend given up to the finish, the finish settled or sent back, a stop code), and pb's checkpoint routes each refused try through its `refusalRoute` (a tidy left as is). `tests/js/step-recovery-structure.test.mjs` fails when a stage reads pb's answer, matches pb's words or names a stop code on its own. The gate judges a runner command without its call suffix. No stage workflow returns with its stage active: its last step goes through `endStage` or `settleEnd` (`stage-steps.mjs`), which accept only pb's finish of this stage (`finished: true` and the stage's name), ask `pb stage finish` once more when pb answered the commands before it and not the finish (a finished stage says so again and changes nothing), send the run back (`pb stage back`) or stop as tests-red on a commit or finish refused for a red suite, and stop as step-failed otherwise. `pb stage finish` refuses a stage whose only missing evidence is a failed full suite with no stop set, so the send-back is still open.

**Where the plan lives.** The plan MD is the human's working document, and pb writes into it as the work goes: `pb task end` ticks the task's box, `pb publish` writes the unit's `PR:` line once the PR is open. pb works only from a plan git does not track (as `docs/plans/` in pb's own repo): tracked, the tick would leave the tree dirty, which stops `pb publish` and the next `pb unit open`, and the `PR:` line, written after the PR's head is pushed, could ride no commit of the PR, so the base would never get it. `checkedPlanFile` in `cli/pb.mjs` refuses a tracked plan with the way out (ignore it, `git rm --cached`), before anything is written: every verb that reads a plan (`pb run open`, `pb plan next`, the human's plan verbs), `pb task end` before its refusals, and `pb publish` before anything is pushed. A plan git does not track has no copy in a linked worktree: run from one, pb reads the main checkout's copy (`planLocation` in `shared-node/plan-boxes.mjs`: the checkout's own copy first, else the main checkout's, found through the `.git` file and git's common dir, `shared-node/plan-home.mjs`), and ticks and `PR:` lines go there.

**Slice check.** A tracer bullet ends in something the human can run, see or use, never a code change, a refactor, a migration on its own, or a layer. Each slice in `plan-tracer-bullets.json` carries a non-empty `demo` (what the human can do at its end) and `entry_point` (how it is run). `pb plan slices [<plan id>]` (main-class verb, writes nothing) reads the plan's slices and lists the problems `shared-node/slice-check.mjs` finds: a missing demo or entry point, a name or demo that names code work, a layer or a spike, and an entry point that only runs the tests. The planning skill runs it after `decompose-tracer-bullets` and sends its problems back to the decomposer before `sequence-tasks` runs.

**Plan store.** Each plan has a stable id and a folder of its own, `.pairingbuddy/plans/<id>/` in the main checkout (`shared-node/plan-store.mjs`). The id is a slug of the plan's title, made unique against the folders there (`checkout`, `checkout-2`). `pb plan new <title>` claims the folder with a mkdir that fails on one that exists, so two plans made at once still get two ids and no plan writing lands on another plan's files; writing into an existing folder is revising that plan, which the planning skill does only for the id the human picked from `pb plan list`. The folder holds `plan.json` (id, title, the plan MD), the planning agents' state and `plan.md`. Every verb that takes a plan takes its id or its MD path. `pb plan next` with none named takes the open unit's plan, else the only plan there is; with several it refuses and lists each with the line that picks it (`choosePlan`): pb never guesses. `pb unit open --plan` records the plan's path and `planId` on the unit, so planning at the repo root and running the plans in two worktrees at once works: each worktree's unit names its own plan, pb reads it from the main checkout, and ticks, `PR:` lines, the pane's PLAN rows, `/pb-plan` and the reports follow that unit's plan only. A repo with the old single `.pairingbuddy/plan/` keeps working: the first read of the store moves that folder, in one rename, into a folder of its own named from its `plan_name`, and its plan MD is read where its `output_path` put it, since units, runs and kept runs already name that path. Per-checkout state stays per checkout: each worktree has its own `.pairingbuddy/` (run, reports, configs), so two worktrees never write the same run file. **Project's store.** What outlives a unit, or what another unit reads, is not the checkout's: a unit runs in a worktree of its own, its follow-up often in another, and a worktree is removed once its unit is done. The config proposals, the drafts pb opened and the rework ledger (`PROJECT_RUN_FILES`) live in the main checkout's `.pairingbuddy/run/`, reached from any worktree through `projectFileOf` (`shared-node/project-store.mjs`, the main checkout found as for plans); the mod reads the proposals there too. A copy an older pb left under a worktree's own `run/` is merged into the store's on first read and removed: drafts by URL, ledger entries by task, and a proposal whose number the store already gave moves past the last one. The human's guidance (`human-guidance.json`) keeps the checkout's own copy first, else the main checkout's even before that one exists, so an answer kept as guidance reaches every later unit. A test guards that no code joins a root's `run/` with a store file's name. Three kinds of state stay per checkout on purpose: the kept runs under `reports/runs/` (one unit's task report and the session's next step after its publish, read only in that checkout), the parked units (their run folder moves in and out of the checkout's `run/`, and the hooks find a run by them), and the plan-level questions (`run/plan-questions.json`, which name no plan, so a shared copy would mix two plans run at once).

**No change left uncommitted.** Every step ends with the tree committed or restored and the generated files rebuilt, whatever ended it: a commit, a rollback, a skip, a finish, a stop or a send-back (`endStep` in `cli/pb.mjs`, after each of those verbs answers). A stage never ends with a change made during the run still uncommitted (`shared-node/leftovers.mjs`). `pb run open` records `tree.at` on the ledger: each path already dirty, with the git blob of its content (a run opened before pb kept it takes the tree as its first step finds it, less what a step listed). A path dirty with other content is a change made during the run. A change no step of the active attempt listed never lands in a commit and never stops the run: before a step commits (`planFor`), before the recheck and at `pb stage finish`, pb puts it away under the stage's next rollback ref and names it in the ledger's `leftovers` (`putAwayUnlisted`). A stage that finishes commits the changes a step listed that its commit missed, as `chore: commit <files>, which <stage> left uncommitted`, keeping a full suite this attempt ran on exactly that tree; one whose commit fails, and any a stopped or sent-back stage left, is put away too. A stage stopped mid-way with no verb (an interrupt, a session gone, a restart) is put away by pb itself the moment it fails or takes over that stage (`pb stage fail`, `pb human adopt`, the night watch: `putAwayStopped` in `shared-node/attempt-start.mjs`), under the stage's next rollback ref and recorded as `leftovers` for the attempt that reruns it, so no session finds a dirty tree of pb's own and asks the human what to do with it (live, an older pb: a fixer's half-done test edit); the human's changes from before the run are never touched, and the rerun redoes the work. Files a pb test run writes (`pb test`, `checkpoint`, `tdd recheck`, `stage finish`) join `tree.at`, so a coverage or cache file the repo does not ignore is never put away. A test step may change any runner's test folder, not only its own runner's: a repo's list of test files can sit in another runner's folder (`tests/js_suite.py` in pytest's `tests/` lists the node tests).

**The RED principle.** Guardrail principle 1 applied to RED: a test for this behaviour exists and fails for the right reason (the missing behaviour, not a syntax, import or setup error), whoever wrote it and whenever. RED refuses only a test that does not run, a wrong-reason failure (a placeholder checks no behaviour), and pb's guards (a test that starts the suite, `max_test_seconds`).

**A RED fails for the right reason.** A RED counts only when the runner names its test as failing (a failure line, or the name in the output of a run that exits with a failure code). A run that fails naming no test, or exits outside the failure codes naming nothing (RED or GREEN), runs the test's own file in a form its runner takes (`ownFilePlan`, `judgedCycleRun`): a file run that names the test judges the step in place of the first run; one that does not name it means the test does not run as written, and RED is refused as failing for the wrong reason, with the error. A pass needs the test to have run: `ranNoTest` reads node's named passes and any runner's "ran no test" line, at GREEN, a covered RED and the recheck.

**Green means green: not run is never a pass.** A run meant to run selected tests that ran none of them is "not run": pb's own seeing problem, never green, at RED, GREEN, an existing test that covers a case, the closed tests' recheck and a whole-suite record (`shared-node/ran-tests.mjs`). Live, an older pb: a test declared with a parameterised name (`it.each(rows)("handles %s")`) was selected by its template, the runner matched nothing and exited 0, and four failing tests were hidden. A templated name selects the cases it expands to: in a pattern flag's value (`-t`, `--test-name-pattern`, `-run`) its placeholders (`%s %d %i %f %j %o %O %p %#`, `$name`, `$0`, `$#`) are wildcards and its fixed parts stay escaped, a pytest id drops a templated parameter part, and a run names the test when it names any case of it (`namePattern`, `namesIn`). A run whose runner's summary says nothing passed or failed (vitest's `Tests  4 skipped (4)`, jest's `Tests: 4 skipped, 4 total`, pytest's `4 deselected`, node's `ℹ pass 0`, mocha's `0 passing`, bun's `0 pass`) ran nothing; a batch that ran fewer tests than it selected speaks for none of them; a whole-suite runner that exits 0 having run no test is marked `ranNone` and fails its record, and the baseline excuses it only when it ran none there too. A skipped test is neither passing nor covering: a target its runner names as skipped (`↓ name [skipped]`, `○ skipped name`, `﹣ name # SKIP`, `file::name SKIPPED`, `--- SKIP:`) is no RED, no GREEN and covers no planned test, whatever the exit code. When the runner's `full_env` gives the environment the test needs (an integration database, say), pb runs it again there and that run judges it (`skippedRerun`), after the runner's `full_setup_commands` start what it needs (they also run before every full suite, and before pb's final checks); otherwise the refusal says to write the planned test so it runs here. Cause first: a runner can name the test files that need its full tier (`full_test_files`, globs), and a single test in such a file runs under `full_env` from its first run (`fullTierRun`), so its runner never has to report a skip. The full setup runs once for single tests (`startFullServices`, kept as `fullSetup` per runner in `run/ready.json` with the stamp of what it was made from: the lock and compose files at HEAD and the config as it stands, `parkInputs`; a change to any reruns it, Progress rule 3) until a full suite ends: what pb starts, pb stops, so once a full suite ran pb takes the worktree's own compose project down and forgets the record (`stopOwnStack`), and every command pb runs in the worktree (tests, lint, final checks) runs under that project's name (`setupEnv`); a test still skipped after a reused setup gets it once more, and a setup that failed fails again at once, said plainly as "the full setup failed". A test still skipped under `full_env` is blocked on its first try whatever its file says (`envBlocker`'s `reran`), never a loop. A test skipped on a variable its file's guard reads (`shared-node/env-guard.mjs`: `describe.skipIf(!process.env.X)`, `skipif(not os.environ.get("X"))`) that no `full_env` gives, or still skipped under `full_env`, is blocked: the first refusal names what is missing and how test-config.json gives it, and ends the step's tries at once (`EnvBlocked`, `pb: nothing new:`). So is a test whose failed run could not start a program the machine lacks, or was refused by a local port (no service listens there): the OS's not-found error of a spawn, or `ECONNREFUSED` to a loopback address, in the runner's own output (`machineLacks`, `programBlocker`), kept only while no folder of PATH holds the program, a fact of the machine read each time (`blockerOf`), so the test comes back to its RED once the program is there. It is found once: the skip that ends its tries blocks every other open test of the task whose file names the program (`setAsideFor`), and the build spawns no RED or GREEN for them. A blocked step's work is committed with the step not done (`keepBlocked`): only a test's own verdict rolls code back, never the environment (live: every case of a task ran RED and two GREENs on a missing program, and each skip rolled its code back). The build's end never rebuilds a blocked test: in auto mode pb cuts it as a doubt pb decided (principle 4), leaving any gap it was written for to the human (`withBlockedGapsLeft`); outside auto the run stops on it, naming the same. A test pb saw skipped at its RED or GREEN is never deleted silently, whatever cuts it: the cut keeps it in its file (`kept`, with the reason), no cut removal is handed it (`cutTestsPresent`), and a doubt at publish names it and why. A coverage gap whose words name a full-env test that is in the tree and a final check whose newest result passed gets that test as its `full_env_test` from pb itself at task end (`namedFullEnvTest`), since the coverage agent does not always fill it; the coverage agent is also told the task's final checks with their newest results (`<final_checks>`, from `pb tdd state`). A RED with nothing to commit stands whenever its test fails for the right reason; one still at its placeholder is refused before it runs, by its git history (`stillPlaceholder`) or by its own lines (`shared-node/placeholder-test.mjs`: the not-implemented body, a todo or skip, an empty body, assertions that are always true). The build's recheck sends such a test back to RED, and `pb task end` refuses while any test of the task is one (`assertNoPlaceholderTests`), since a placeholder under a skip guard leaves the suite green. Loops must bring something new: a coverage round whose gaps all belong to tests that ran out of tries plants nothing, a round that closed none of its new tests is the last, a rebuild that leaves the same tests open on the same commit as the last one stops, and a build pass a later stage sent back carries the first pass's coverage check, gaps and all, so it builds only what it was handed.

**A runner that names its tests.** Telling a RED that fails for the wrong reason from one that fails on its assertion needs a runner whose failing run names the failing test. `shared-node/runner-names.mjs` keeps, per test-config hash and runner, whether it does: read off the baseline's runs (where pb proposes a reporter for a runner it knows, through `pb config propose`), a RED's own runs, or else the runner's whole run once. Under a runner that names none, a RED stands on its failing exit, with advice to set the reporter: it never stops the run.

**A record holds only for its row, at a commit in the branch.** A test's cycle records (RED, GREEN, covered) name the selector they were made on and the commit they stand on; a covered test always names one (the commit it passed on when it committed nothing). `staleRecord` in `cli/pb.mjs` drops a record whose row now names another file or test (the placeholders step moved it) and a covered-by-existing record whose own file now holds the test; a record with no commit, or whose commit left the branch, never reaches an attempt (every attempt starts from the last commit, below). `pb tdd state`, the placeholders checkpoint (which prints `healed`, so the workflow drops those tests from the state it read before the step) and `pb tdd recheck` heal this way, keeping why in `tests.healed` (the report's BUILT AGAIN). A test left unbuilt as the build would finish goes back to its RED and GREEN once (`stage finish` says `rebuild`); a second time is the human's decision (`tests-not-built`). A rebuilt test's RED that changed nothing stands on a test an earlier RED wrote, never on its placeholder (`stillPlaceholder`: its file last changed by a placeholders commit). **A pass on finished tests.** A build sent back (a red suite at the safety net) whose every test an earlier pass finished asks no agent for placeholders: `pb tdd state` names them in `carry`, and `pb tdd carry <key>` gives the pass the earlier list under its own key, recorded as its placeholders step with no change. A placeholders step never changes a finished test: its checkpoint puts each one it changed back as it was at HEAD and lets the try through with a note in the ledger's advice, since pb fixed it itself (`putBackFinishedTests`). A step's retry sees every refusal of its tries so far, the last in `previous_refusal` and the ones before it in `earlier_refusals`, so a third try keeps what fixed the first refusal. A finished test the recheck finds back at its placeholder goes to its RED, not its GREEN, and a refused RED or GREEN try's doubt is settled once another step finished its test, so it never reaches a gate. The rules are pure, in `shared-node/build-pass.mjs`. **A break outside the task is caught early.** Right after a task's first GREEN, the GREEN checkpoint runs the full suite (`withEarlySuite`), judged against the baseline as at the end; the failing ids that are none of the task's own tests (`outsideFailures` in `shared-node/handoffs.mjs`) come back as `outside`, and the build hands them to its next GREEN. The suite runs once more only after that GREEN; `tests.early` keeps `{ runs, outside }`, once per task. A new test file left out of a list the repo checks (a suite list, a registry) is the full suite's to find, at the safety net's start; the build sent back for it mends the code, then the test side (`implement-tests`), before it stops as `tests-red`.

**Older tests a task changes are its own.** A rework or a bug fix often changes a test that pins the old behaviour instead of adding one. A scenario's test case names it (`existing_test`), or its id or words do ("the older test X", read by `existingTestsOfCases` in `shared-node/existing-tests.mjs` against the test files at the placeholders base), and the placeholders step lists it as a row with `"existing": true` and no placeholder; the placeholders checkpoint refuses a return that leaves such a test out, or says existing of a test its file did not hold. Its RED changes the older test and may fail until GREEN, like any open test of the task. A RED changes only its own test (`assertOwnTestOnly`, advice: another open test's own lines, `testBlockOf`, must be as they were). A cut older test is put back as it was before the task, not taken out. A task may rename an older test it flips ("is allowed" becomes "is denied"): every check that compares a test before the task with the test now reads one resolver (`resolveTestName`), which follows the rename through the list's earlier names or the case's `existing_test`, and the agents read the list as pb resolves it (`run/task/tests-now.json`). An `existing_test` that names no test (a table row's label) is refused where the scenarios are made.

**Every attempt starts from the last commit.** One rule covers what an attempt inherits (`shared-node/attempt-start.mjs`, `startCleanAttempt`), applied by the gate when it starts an attempt (the session's Workflow call; a start it refuses touches nothing). The tree: every change made during the run and still uncommitted (a refused try's code, a crashed step's edit, a change no step listed) is put away under the stage's next rollback ref (`git diff HEAD <ref>` shows it) and recorded under the ledger's `leftovers` with its stage and attempt; `pb status` says what was put away and where. The human's changes from before the run (`tree.at`) are never touched, even when they changed again since. The records: a test's RED, GREEN or covered record carries over only when it is done and its commit is still in the branch; each one dropped is named in `tests.healed` (so a test already written stands on its committed test at its next RED, and the report's BUILT AGAIN says why). Its selector and the human's answer about it stay; every other count or mark an attempt kept (send-backs to RED, pre-passes, reopenings, refusal and fix counts, which are keyed by attempt) starts again. `pb stage fail`, `pb stage back` and `pb human adopt` only end the attempt. Within an attempt, a refused try's edits stay for the retry to build on. `tests/js/clean-attempts.test.mjs` pins the rule through the real gate; `tests/js/recovery-matrix.test.mjs` runs every stop the build and the safety net still record, with edits left in the tree, through `pb stage fail` and a good next attempt, which must finish clean.

**Snapshot and corpus.** `pb snapshot` (runner verb, needs an open unit) writes the review subject from `base..HEAD`, where base is where the unit's last ended task left HEAD for a task run (its own changes, never the whole branch) and the unit's `baseSha` for a publish or refresh run or outside a run (`reviewBaseOf`), and when a base merge came in since, that start merged with the base as it stands now (`taskOwnStart`, the same start the skip-marker and config_change checks read), so the base's lines are never reviewed and a Mend's conflict resolution is: the diff in pieces of at most 1,000 lines and 60 KB under `run/subject/`, together the whole diff, and `run/subject.diff`, the diff itself when it is one piece, else an index of the pieces and the diffstat (no external diff tools). It prints the pieces' paths; each lens reads at most four pieces whole and returns them in `pieces_read`, a bigger subject is split over parts of each lens (`<lens>-part<n>`), and a part that left pieces unread runs once more on only those. Every review that takes pieces (the lens attack) reads them through one shared function, `coverPieces` in `workflows-src/shared/cover-pieces.mjs`, so each gets the same split, the same one retry and the same not-covered line for pieces nobody read; `tests/js/review-pieces.test.mjs` fails when a review path spawns a reviewer without it. What the review read is one coverage record, `pieceCoverage` in `shared-node/lens-merge.mjs`, rebuilt from the reviewers' own `pieces_read` and never from their `not_checked`: `pb snapshot` records each stage attempt's pieces in the ledger (`subjects`), and the workflow's review, the stage report (and the gates that read its lens round, every part's findings included), the pane's lens line and the HTML report's NEEDS YOU all read it, so a reader's note about pieces its retry later read is never shown, and pieces still unread are named once (`tests/js/coverage-record.test.mjs`). It also writes `run/changed.json` (`[{path,status}]`, sorted) and `run/corpus.json` (`{paths}`) at once. The corpus holds the existing `in_repo_docs`, the `git-config` commit and pr conventions, `CLAUDE.md`, and the tracked files nearest each changed path (same folder then parents, closest first, 5 per changed path, 200 total), only paths inside the repo (symlinks checked by their real target), sorted, so the same input gives byte-identical files. The scenarios and safety-net stages' runners run it before the lens round and the lenses get the corpus. It also prints the run ledger's `taskType` (null with no run ledger). It also prints `rolledBack`, the active stage's rollback count from the ledger (0 with no run ledger), which both stages pass to lensAttack as `priorRollbacks`, so the fix loop's count (and the Opus checker after a rollback) starts from the stage's earlier rollbacks on a re-run. A lens marked `needsCorpus` in `contracts/lenses.json` goes to `uncovered` when the corpus is empty, so it can never report clean, in both the workflow and the stage report. Lens names are kebab-case, checked by the contract. Only the stages in `PIECE_STAGES` (`shared-node/lens-merge.mjs`, the safety net) split a review over pieces (`piecesOfReview`, applied inside lensAttack); every other review runs each lens as one part whatever the subject's size. pr-draft's lenses read the body, the diff's index (reading only the pieces a claim needs) and `run/unit-summary.json`, the unit record told short under 24 KB (`unitSummary` in `shared-node/unit-summary.mjs`, written by a publish run's `pb snapshot`), and the stage has its own cap of 40 agents (`stageMaxAgents`). The same claim at the same place, said by several lenses or parts, goes on once (`sameFindingGroups` in `rankLensReturns`): one refuter, one fix, one line at the gate, and the pane shows the repeat as the finding it repeats. The fix loop has one group per lens, whatever parts said its findings (`fixGroupsOf`).

**Refactor-scope stage (Task 88).** `workflows-src/stages/code-refactor-scope.mjs` (built to `workflows/code-refactor-scope.js`) opens the `refactoring` graph: it runs the full suite first and, when it is not green, takes the red-start rule below (a mend first, never a stop), then `scope-refactoring` under the one input rule (result schema `contracts/schemas/scope-refactoring-result.schema.json`), then one `scope-serves-intent` lens with a brief and no refuters or fix loop. `G:scope` follows and asks whenever a scope finding stands that is not marked non-blocking. A finding that says the scoped change will break a file the scope leaves alone (`breaks: true` in `contracts/schemas/lens-result.schema.json`: a caller, test or fixture of what it deletes or renames) is never left as is and never a doubt: it joins the scope as a step of its own (`scopeBreaks` in `shared-node/stage-run.mjs`, read by `refactorSteps`), a tests step for a test file, so the refactor fixes it before the safety net would catch it at a higher cost. `refactoring` is now in `migratedTypes` (the flip, Task 89), so a refactoring task runs the graph `code-refactor-scope`, `code-refactor-apply`, `code-safety-net` (`G:task-end`); the safety net's lens row adds a refactoring lens and behaviour-preservation runs at Opus.

**Red-start rule.** Every stage that needs green and finds the suite red takes one route, `pb stage back` (`suiteRedEnd` in `workflows-src/shared/stage-steps.mjs`). A red a build before the stage left goes back to that build. A red no build before it left (a base take-in, a merge, a red a refactoring, config, or Mend route inherited) is a bug, whatever the task: the run goes to intake as a `bug_fix` that names the failing tests (`mendFirst` in `cli/pb.mjs`), the send-back keeps the task and type to resume, and once that build ends `pb stage finish` puts the run back on them at the stage that found the red (`resumeOf` in `shared-node/stage-run.mjs`). Mends that stall (`STALL_AFTER`) leave the suite a doubt at G:publish: `pb stage back` answers `goOn`, the stage goes on, and its finish takes the red suite as it stands. Never a stop.

**Refactor-apply stage (Task 89).** `workflows-src/stages/code-refactor-apply.mjs` (built to `workflows/code-refactor-apply.js`) applies the scope one step at a time. `pb refactor state` (refactoring tasks only, needs an active stage) reads the standing scope return and lists its issues as numbered steps (`step1`, `step2`, ...), code issues first, then test issues, each with its role (`refactor-code` or `refactor-tests`). Each step runs its fixer, then `pb checkpoint --step refactor-step`: one fix group, typed by its paths (`refactor` or `test`, never `feat` or `fix`), committed only when the test files it reaches pass (see What runs when above; the safety net's full suite proves the whole task); a `refactor-tests` step may touch only test directories. `refactor-step` is a checkpoint step for `refactoring` tasks, beside `refactor` (per-cycle, new_feature only). Smoke S5 (`tests/smoke/s5.mjs`) covers the run. A checkpoint commit's subject is `<type>: <subject>`, the type the step's own; in a repo where most of the last 20 non-merge subjects lead with an issue key (`KEY-12: …`), a subject that names one keeps it first, as `KEY-12: <type>: <rest>` (`issueKeyLeads` in `shared-node/checkpoint.mjs`). The key is the branch's (`shared-node/branch-key.mjs`), a fact of the branch, so on a branch that names one every subject carries it, whether or not the agent wrote one; the history only decides where it goes.

**Spike-unit stage (Task 90).** The `setting-up-spike` skill guides `setup-spike`; `pb spike setup` (Task 92) records the spike setup in `run/task/spike.json` (goal, units, code location) and refuses a setup that is missing or malformed; it runs only after `G:type` has passed. `pb spike state` (spike tasks only, needs an active stage) lists the units and the next one to run. `workflows-src/stages/code-spike-unit.mjs` (built to `workflows/code-spike-unit.js`) explores one unit with `explore-spike-unit` under the one input rule (result schema `contracts/schemas/explore-spike-unit-result.schema.json`), then `pb checkpoint --step spike-unit` commits that unit's changes. The spike graph repeats `G:unit` per unit (`shared-node/repeat.mjs`). Spike is now in `migratedTypes` (Task 91), so a spike task runs `setting-up-spike` in main, `code-spike-unit` (repeating `G:unit`), `code-spike-document`, then `G:task-end`.

**Intake stage and conditional G:type (Task 92).** Every task path in `contracts/stages.json` now starts with `intake` (gate `G:type`, class `conditional`, evidence `artifact:classify-task`); a run opened with no task type takes the default type's graph, so it starts there too. `workflows-src/stages/intake.mjs` (built to `workflows/intake.js`) runs `classify-task` under the one input rule (result schema `contracts/schemas/classify-task-result.schema.json`: task type, confidence `certain | likely | unsure`, rationale). With no `<paths>` block the agent keeps its legacy behaviour and writes `task-classification.json` for the plan and Solo paths. The tap sets the ledger's `taskType` from a filed intake return whose type is in `migratedTypes`. `pb run open` no longer reads `task-classification.json`: `taskType` is null at open and the next action is `intake`. `G:type` passes under `auto` when the standing intake return says `certain`, or `likely` with an empty `ambiguity`, and a `taskType` is set; otherwise it asks (a likely pass keeps `confidence: "likely"` in its gate record, and the report's task type reads "likely, not certain"). A question on the type is never set aside for `G:publish`: the type picks the workflow. A type the task states on a `Type:` line is settled while planning instead: the sequencer writes one in every plan task and asks an unclear one at the plan review. At run time that line is the run's type (`shared-node/stated-type.mjs`, `runTypeOf` in `stages.mjs`, used by the tap and the intake rollback), and `G:type` passes with no human under any policy, recording `stated`; only a stop or a missing `selector_template` still asks. A stated type settles the classification: the human's answer at G:type (`Type: <type> (your answer at G:type)`), the approved plan's line, or the line pb writes into a task it makes itself (`pbTypeLine`: a suite Mend, or a Mend route sent on with a red suite, is `bug_fix`). Intake then runs no classifier and no lens, only the baseline and its finish, which types the run (`finishProblems` asks no `artifact:classify-task` of it), and `G:type` records `statedBy` (`human`, `pb` or `plan`). Every lens, refuter and fixer prompt says the human's answers are settled (`SETTLED_ANSWERS_RULE` in `workflows-src/shared/prompt-data.mjs`): their type line, a rework's "The human's answer:" line and their words in `human-guidance.json` are never a finding. It also asks, under every policy, when the classified type needs test selection and a runner has no `selector_template` (the check moved here from `pb run open`). For a spike, `nextAction` then names the `setting-up-spike` skill and `pb spike setup`. **Task 92a:** intake runs one Sonnet classification lens with no refuters; a finding re-runs `classify-task` with the note through the course-checked fix loop (artifact rollback, cap 5). `G:type` also asks while a blocking classification finding stands with no kept fix. The run's type follows the kept classification, and an artifact rollback at intake puts the kept type back.

**Spike-document stage and close (Task 91).** `workflows-src/stages/code-spike-document.mjs` (built to `workflows/code-spike-document.js`) runs `document-spike` under the one input rule (result schema `contracts/schemas/document-spike-result.schema.json`), then one Sonnet claims-against-recorded-evidence lens with a brief, and a course-checked artifact-mode fix loop capped at 5. `pb spike write` commits the standing write-up to `doc_path` as a `docs:` commit under the `spike-doc` checkpoint; `pb checkpoint` does not take `spike-doc`. `pb spike state` also prints the findings. After `G:task-end`, `pb task end` closes the unit kept-local, with no publish stage. Smoke S5 covers the spike half.

**Empty hand-offs (checked where they are made).** A stage that makes nothing the next stage can start from does not finish: the check sits with the stage that made it (`shared-node/handoffs.mjs`), so its own tries retry it and a stop names it. The scenarios stage asks the enumerator again, up to its tries, when its return lists no test case, with the refusal in the prompt; still empty, it reviews nothing and `pb stage finish` refuses it (`HANDOFFS` in `shared-node/stage-run.mjs`). A stage handed what its upstream should never have passed does not spend its own stop: `pb tdd state` says `sendBack` when the scenarios that stand have no test case, and the tests stage runs `pb stage back`, which voids its attempt, sets the scenarios stage to redo, clears its gate and records `sentBack` in the ledger; `nextAttempt` gives a stage sent back after a later stage ran the attempt past its own last one. A second send-back to the same stage stops the run, named for that stage. The same rule holds at the other hand-offs: the placeholders checkpoint refuses a test list with no test, `pb pr lint` refuses an empty title or body (`title-empty`, `body-empty`), and the spike-unit checkpoint refuses a unit whose finding is empty. A step-failed stop names its stage's plain name first.

**A test GREEN cannot pass (sent back to RED).** When two GREEN tries of the same attempt fail the same way (`shared-node/failure-signature.mjs`: same exit code and the same output once times, durations, temp paths and hex ids are taken out), the code made no difference and the test is the likely fault. The GREEN checkpoint opens the test's RED again, voids its GREEN record, records `sentBackToRed` on the test, and refuses with a line starting `send the test back to RED`; the tests stage then reruns RED with that refusal as the test writer's evidence, and GREEN again. Once per test: after a send-back, the same pair of failures is refused as a test that may be wrong, and the step-failed stop says so, with the output.

**One review per task (new-path tdd).** The old prose orchestrator above still uses the `identify-*` finders and a per-cycle refactor. On the new path, `workflows-src/stages/code-tdd.mjs` (built to `workflows/code-tdd.js`) runs RED and GREEN per test and no review of a cycle: the safety net (`code-safety-net`) is the one review of a task, so a cycle spawns no lens and no refactor fixer, and `pb snapshot` takes no arguments. A later safety-net round reads the round before it from `run/earlier-round.json`, first in its corpus: the HEAD it reviewed, its surviving findings and the edge gaps pb tracks (`agents/lens.md`).

**Questions for you (deferred doubts).** Under the `auto` policy with a unit open, a gate whose only reason to ask is open doubts (an agent's or reviewer's `ambiguity`) no longer stops the run. `pb gate eval` passes it with the record `{ source: "auto", deferred: [doubts] }`, which says the policy passed it and no human approved, and adds the doubts to `run/unit.json` `questions`, each with the gate and task that raised it (`shared-node/questions.mjs`; every question is kept in full, answered and settled ones included, and none is ever only counted, since a question with no text can be neither shown nor answered; `/pb-plan` shows the first 20 open ones and points to `/pb-questions` for the rest. A unit an older pb left with a bare `questionsMore` count is healed by the next pb call (`shared-node/question-recovery.mjs`): it rebuilds each question from where pb still holds its text, gate records' deferred doubts and kept runs' unfixed reviews, and turns each it cannot rebuild into a question saying its text is lost; the verb's answer reports `questionsRecovered: { rebuilt, lost }`). A deferred doubt settles its stage and the stages before it like an approval does, so no later gate of the run asks or defers it again. Since Task 116 (2026-12-13) every other decision a continue gate (G:scenarios, G:task-end) or G:scope weighs defers the same way, in one pass (`deferredAtGate` in `shared-node/gates.mjs`): the review's unfixed real findings, failed final checks, refactoring steps left undone, coverage gaps, uncovered lenses, decide findings and high-severity findings no refuter answered, each as its own question. What G:task-end leaves to rework goes by the rework limits (Rework limits, above): what may have another round becomes one question pb answers `Rework them in this unit` (`answeredBy: "pb"`), which the next task boundary turns into one rework task with no human, and at a limit what is left becomes one follow-up unit in the plan or notes for the draft. **Who decides a question:** the human's answer is final, so their answer that asks pb to act is carried out whatever verb the session settles it with; over pb's own answer the session's explicit verb wins (`settleVerbOf` in `shared-node/unit-files.mjs`), so `pb question settle <n> --keep` keeps a rework pb proposed; and pb's decisions stay reversible, so `--rework` reopens a question pb answered and kept on its own (`settleQuestion` in `shared-node/questions.mjs`). Outside auto G:publish asks while the unit holds open notes and lists them, as does `/pb-questions`; under auto they go in the draft's body; the human can still ask for another rework there. Only what pb itself is stuck on still stops (`hardStop`: a stop, retries spent, a changed config, a record it cannot read), as do `[HUMAN]` tasks; G:type and G:publish still ask, and the parking rule sets the unit aside when other work can go on. Outside `auto` doubts ask at their gate as before, and with no unit open there is nowhere to keep them, so the gate asks. Outside auto `G:publish` asks while the unit holds questions, showing every kept one with its task (under auto they hold nothing: the draft's body lists them); a `publish` answer (tap or `pb human approve G:publish`) answers them: they leave `unit.json` and stay on the gate record, except an answered one the session has not settled, which stays (pb never publishes past it), and they come back as open questions when the approval stops standing (HEAD moved, the draft changed). `redo` keeps them, so the next ask shows them again; `keep local` closes the unit with them. The pane's STATUS (`3 questions for you`) and the band (`? 3 questions · /pb-questions`, in blue, the quiet state: the run goes on) count them, the report's NEEDS YOU lists them as "Decide before the pull request" until `G:publish` is approved, and `/pb-plan` lists them under the open unit.

**Answering questions at any time.** The human need not wait for `G:publish`. `/pb-questions` takes no words and puts no menu in front: it goes straight to the first question that needs an answer, the parked units first (the one whose answer unblocks most plan units first, `byUnblocking`), and the first dialog opens with the count. It walks the open questions one dialog at a time (header `Q <i> of <n>`; the question in full with its task's title and step; up to two suggested answers from the doubt's `options`, then `Skip this one` and `Stop answering`; typed words are the answer). The probably-settled questions are not walked: one last screen closes them all (`Close the N probably settled (recommended)`) or leaves them open. Stop answering or a dismissed dialog ends the walk at once, leaving the rest open, and the reply is one line: `answered K · N still open · /pb-questions to come back`. A first dialog that cannot open opens the page instead. `/pb-questions see all` only writes and opens the questions page (`shared-node/questions-page.mjs`: each open question in full with its task's title, the step and gate; the answered ones folded below with their answer, when it came and whether it led to rework) at `.pairingbuddy/reports/<timestamp>-questions.html`, with a one-line reply. With none open, it says so, and when some were answered it offers `See what you answered`. Questions are numbered by their place in `unit.json` `questions`; a question keeps only its task's title (`taskTitle`) and at most 3 suggested answers (`options`, from a reviewer's `ambiguity_options`). Every answer from the walk is recorded by running `pb human answer <n> <answer>` as a process (`$.process.run`), so the mod still writes nothing outside `reports/`; the gate refuses `pb human` from a model. The answer lands on the question (`answer`, `answeredAt`) and as an entry in `human-guidance.json`, which every agent reads when it starts, so it takes effect at the next step and never mid-step. An answered question no longer counts as open. At the next task boundary, with no run open, `pb plan next` returns `answered` instead of the next task, and the session settles each with `pb question settle <n> --keep` (the answer only guides the work to come) or `--rework` (it changes work already done): rework inserts a task, `Rework <k> in <unit>: <question>`, into the unit in the plan before its next task, holding the question and answer, so it runs next and shows in the plan views. **An answer that asks pb to act always runs** (`answerAct` in `shared-node/questions.mjs`, one rule): an option that asks for an act carries it on the question in data (`act`: a rework; built by `acting` in `shared-node/gates.mjs`), and words that say Rework ask for a rework; settling such an answer carries the act out whatever verb the session gives, and `pb plan next` names its one settle line, never a bare `--keep`. **pb runs every final check it can and asks only for what needs a person.** Nothing asks whether to run final checks. `pb task end` copies the checks the task's scenarios named onto its task record (`finalChecks`), with the verification and smoke steps the plan task's own text names, whatever the task type (`taskFinalChecks` in `shared-node/plan-checks.mjs`: a refactoring has no scenarios, and a "run S1, S2 and S6" was dropped before; a step that runs the suite, lint or fix is one pb's task end already runs), and the publish run's step before pr-draft is `pb final-check run` (`unitFinalChecks` and `pendingFinalChecks` in `shared-node/final-check-results.mjs`): each check with a command runs in the repo, and its result is recorded on the publish run's ledger for the draft and on the unit with the working tree and inputs it ran on (`parkInputs`). A result, pass or fail, is a fact of those inputs (Progress rules 2 and 3): a later publish run of the unit keeps a result that still stands, by the one fingerprint `pb test --full` keeps a suite by (`standingFinalCheck`, `ranOn` in `shared-node/full-suite.mjs`), and never runs it again; it runs again only once the tree or the inputs move. A failed one declares no code change (Progress rule 5): it is a doubt pb keeps, answered "Publish as it is" and settled at once, which the draft lists (`failedCheckDoubts`), filed once, when the check ran, so a standing failure files no second doubt, and the publish goes on; it becomes rework only when the session declares it (`pb question add --new-behaviour`, or `--recommend` a rework) or the human asks for it (a failure of the machine, such as a held port or a missing registry login, is no work the unit can do). A check a later task's check replaces (`final_checks[].replaces`, which the scenarios step writes once it is shown the unit's earlier checks as `earlierFinalChecks`) is retired: kept in the record with `retired: { by }`, never run, and listed under `retired` (`liveFinalChecks`). A check that needs a person or costs money (the scenarios agent sets `needs_person`; one that needs none must give its command, or the scenarios handoff refuses it) and one whose command pb could not run are recorded `not run`, as is a live smoke run whatever command it was given (`isLiveCheck`: it calls the model and costs money, so pb never starts one unattended); each `not run` check is written once into the plan's final verification task (`withOpenChecks`), and the draft writes their steps under How to test locally, and G:publish lists each as a line that holds nothing, where the human can still ask for it to run first. There is no cap on rework tasks the human asks for: each is their own answer asking for it. pb's own rework answer past the rework cap settles as an open note instead (see Rework cap above). A publish run nothing runs in takes a settle too, and `pb plan next` lists the answers there. `G:publish` asks only the questions still open and lists the answered ones as handled, with their answers. **The session's own doubts.** Under auto mode (or `claude -p`) the session asks the human nothing of its own while a run or unit is open: `pb question add --text '<question>'` puts the doubt on the unit's questions (gate `session`, step `the session`, the task's title), and the run goes on. A doubt that may repeat an open question of the same gate and task (it shares at least two code identifiers with it, such as backticked spans, paths, test names or camelCase and snake_case names, or overlaps at least half its words) is added marked `mayRepeat` with the candidates' numbers, never refused; `--same-as <n>` joins it to question n instead (which counts it in `asked` and keeps its words in `notes`), and `--new` adds it unmarked. A gate's deferred doubts join a likely repeat the same way, whatever the step, keeping their words as a note. A task that ends with its full suite passing marks its open questions `likelySettled`; the pane, `pb status`, the questions page and the report count them, and `/pb-questions` closes them all with its last screen through `pb human answer settled`. **Asks about a stop or a hold carry their evidence** (`shared-node/ask-evidence.mjs`, the one builder): what failed (the stop's `failing` tests, else the names its detail ends on), where (file:line from its output), the output excerpt, what was tried (the stop's `tried`, pb's own retries), and what each choice does, each bounded with an ellipsis and whole on the questions page; the choice pb can tell is best is marked `(recommended)` with why. Go on is offered only when it can change the outcome (`goOnHelps`): a stop a rerun repeats (`tests-red`, `tests-not-built`, `blocked`, `step-failed`, `attempt-cap`) on the same pb build gets typed guidance instead. pb decides before it asks: a parked unit records the pb build it stopped on (`pbBuild`, `shared-node/pb-build.mjs`), and once pb changed it is taken up once more on its own (`retryOnNewBuild` in `auto-route.mjs`) and asked of nobody. A unit set aside on a line only the human types asks that line's own question (the kept refusal in its run's `human-wait.json`, with the config diff for a test-config refusal), its lines as the choices (`lineChoices`: Accept, Apply, Take the base in, …); the picked line is stored on the entry (`then`) and `pb unit switch` runs it once the unit's run is back. A parked unit opened from its pull request is named by the plan unit whose `PR: <url> branch: <branch>` line names its branch (`unitOfBranch`). `pb task end` refuses while a skip, only or xfail marker the task added is still in its commits (`shared-node/skip-markers.mjs`): a test may be disabled only for a while inside a task. The gate denies any other main-context AskUserQuestion in that state unless the ledger's `needsHuman` waits on a question, so only pb's gate questions and real stops reach the human. G:scope's blocking scope-lens finding defers the same way (`deferredAtGate`), as a question per finding. **Final checks the session ran.** A final check (a live, paid or manual criterion no test covers) the session runs itself is recorded with `pb final-check <id> --pass|--fail --note '<what happened>'` in the ledger's `finalChecks`, newest last. A failed one is a result, not a doubt: while the newest record for any id is `fail`, G:task-end asks the human outside auto (`a final check failed: <ids>`), and under auto with a unit open it waits on the unit's questions as a rework question; the question and the report's FINAL CHECKS show each result with its note. **Quiet notice.** Between "running" and "stopped, needs you now" there is a third level: the band shows `2 questions for you · /pb-questions` in the warning colour, and the pane's FOR YOU row says the same, not bold and its label no block, and each question the unit gains sends one desktop notice (`$.ui.notify`), at most 3 per poll, never repeated (the count noticed is kept per unit in the mod's store). A poll that found new questions plays the soft question chime once (`mod/assets/question.wav`, made by `scripts/make-question-sound.mjs`: two short notes, quieter than the stop sound, so the ear tells "a question waits, the run goes on" from "the run stopped"). The `questionSound` userConfig turns the chime off; `alertSound` off silences both. No status line and no pane opened, which stay for real stops. The FOR YOU row and the band's marker follow the band's one answer (`mod/view.ts` forYouOf): "needs your answer" (the amber block) only for what the run waits on, that is under auto while the view waits on the human (nothing can go on, or a gate waits), and outside auto every open question; under auto while the run goes on, the same count is the quiet notice. Auto is a fact of the session: with no run open (between units, every unit parked) the mod reads the session's own record (`run/session-mode.json` in the project's store, counted only for this session's id) through the same `autoRunOf` in `shared-node/auto-mode.mjs`, so the quiet notice holds with no ledger too.

**A step that would be refused is never named (`shared-node/preconditions.mjs`, progress rule 3).** `pb status --action` checks the precondition of the verb each candidate step names before naming it. When none passes, it names the refusal and its way through instead, the Stop hook lets the turn end (`humanHolds`), and `pb status --action` keeps the refusal in `run/human-wait.json` at the ledger's seq so the views say WAITING with the reason (`pb <verb> would refuse as the run stands`). Once a step passes, status names it and drops that record. No refusal is learned from a verb that already refused.

**pb publish.** `pb publish` (main-class verb) acts on the approved `G:publish`. `publishSteps` in `shared-node/publish.mjs` is a pure planner that returns the steps; the CLI executes them. A stop refuses. No commits past `baseSha` closes the unit (skip) when no code task is open. `pr.publish` none closes the unit locally after the same fresh human approval and full suite. A config file pb cannot load holds `G:publish` at the gate, not here (the human's own edit that loads is recorded as known). Otherwise every D17 evidence item is checked and all failures reported: a task record per unit task (plan boxes under the unit heading when a plan exists), safety-net finished for every code task (spike tasks, by `taskType` or their `code-spike-` stages, are exempt), a full suite green on HEAD's content (the newest of each task's `fullSuite` from `pb task end`, the unit's `rebaseSuite` and a `pb test --full` in the publish run that ran at HEAD or at a commit with HEAD's tree), no blocking findings, no stop, a `G:publish` approval (human, or an auto pass under the `auto` policy) bound to the unit's change, body, title, labels, base and target (a stale or unbound auto pass is voided like a human one, and the lens records and the lint are re-checked at the body it sends). A commit on the branch that no task recorded (a session's fix-up between stages, say) is not refused: the full suite on HEAD covers it, the leak scan reads the whole diff and G:publish showed it flagged, so publish lists it as `outsideTasks` in its answer and in the kept run's `kept.json`; such commits are first checked against the base, so a rebase still goes to `pb unit status` before a missing suite could send the approved draft back. The branch must be checked out at HEAD, valid and not protected. It pushes exactly the approved SHA (never force, never merge), opens the PR with `gh pr create` from a snapshot of the bound body (`--draft` when the ledger policy is auto, kept in `run/drafts.json` for the one approval at the end, labels passed through), records the PR url in the unit, then writes `PR: <url> branch: <branch>` under the unit heading in the plan. After the PR opens it posts the draft's coordination text as a PR comment from `.pairingbuddy/pr-comments/<n>.md` (deleted on success) and records it in the unit so a retry doesn't repost; null coordination posts nothing, and the text never goes in the body. A failed comment is a warning: the PR stands, the `PR:` line is written, the unit closes, the file is kept, and the output gives `pendingComment` plus the `gh` command to post it by hand. The `G:publish` binding also covers the coordination text, so an edit voids the approval. Task-start cleanup removes only `*.json` in `.pairingbuddy/`, so `pr-comments/` survives it and a kept comment file stays available for the manual post. A retry adopts an existing PR only after `gh pr view` confirms head and base. It deletes only this unit's `refs/pairingbuddy/<branch>/` refs in one transaction, never pushes them, and closes the unit. `pb publish` refuses outside a publish run and ends the publish run when it closes the unit. Keep local is finished by `pb publish` (result `kept-local`) if the tap's cleanup left anything. The ledger records kind `publish` if and only if the taskType is `publish`.

**pb plan next.** `pb plan next <plan.md> [--dry-run]` (main-class verb) reads a plan inside the repo through the parser in `shared-node/plan.mjs`. The task area is `## Tasks`, or for an older plan the whole file minus `## Requirements` and `## Architecture`; code blocks are ignored. A `###` heading is a tracer and a heading starting `PR:` is a group in it; a group is a unit, and a tracer with no groups is itself the unit, named by its heading. A heading with no tasks is not a unit. Tasks are the boxes at the start of a line, identified by title (the `boxLabel` rule `pb task end` uses); an indented box is part of the task body. A `PR: <url>` or `Legacy: accepted` line between a unit heading and its first task marks the unit. Format problems are named: a task outside any unit, a task directly under a tracer that has groups, a title carried by two boxes anywhere in the file (counted as `pb task end` counts them), a repeated unit name, and no tasks. Without `--dry-run` it refuses on any problem and otherwise prints the first unchecked task with its unit, tracer and body. `--dry-run` never refuses and lists the units, the next task and the problems. Without `--dry-run` it also stops, with a refusal, at a finished unit not yet published (records count only when `run/unit.json` names the same unit and plan file). A ticked box is the plan's declaration that its task is done (Progress rule 1), with a record or not: a box ticked by hand next to unticked ones holds nothing, and the unit's unticked tasks are built as any other, the publish evidence asking a record of the unit's own work only (`recordedTasks` in `shared-node/publish.mjs`). Only pb (`pb task end`) and the human (`pb human task done`, or their own edit outside the session) declare a tick: while a unit is open, during a run or between runs, the gate denies any session write that changes a box's tick in the unit's plan, naming both routes (`planChangeDenial` in `shared-node/gate-rules.mjs`), and a tick some route the gate cannot see left with no task record counts as done by hand, so the auto policy hands G:publish to the human (`handDoneTitles` in `shared-node/plan.mjs`). A unit a spike closed early (its ticks backed by the spike runs pb kept on the checked-out branch) is rebuilt from them by `pb unit open --plan` itself, as `pb human reopen` does. A fully checked unit with no `PR:` line and no records (legacy: done before pb, or ticked by hand) leaves pb nothing to build or publish, so it is done, as a `Legacy: accepted` one is, and no human is asked. Units with `Legacy: accepted` or a `PR:` line and no task left are skipped; a published unit with a task left is open, for a fix on its pull request. A stop means no skip-ahead. `--dry-run` adds each unit's state and the stop and never refuses. Both `pb plan next` forms only read; `--dry-run` adds `says` to its stop, the sentence the refusal prints. **Human tasks (Task 96).** A title starting `[HUMAN]`, bare or after `Task <id>:` (exact, uppercase, `isHumanTitle` in `shared-node/plan.mjs`), is a human task. An unchecked one at the head of the open unit stops `pb plan next` (reason `human`, with its title and body) whatever the policy, Solo included, so no stage starts for it. A checked one needs no task record, and a fully checked unit is `unpublished` only when it has an agent task and every agent task is recorded (an all-human unit reads `legacy`). `pb task end` refuses a ledger whose plan title is a human task, and the publish evidence asks no record for a `[HUMAN]` box (a unit with only human boxes still needs one record). `pb run open --kind publish` and `pb publish` refuse, writing nothing, while the unit's plan has an unticked `[HUMAN]` box under its heading, and name it (the `untickedTasks` evidence check, fed by `planUnticked` and `boxesUnder`); an unticked agent box is work left, named the same way. **Done by hand.** The human-only `pb human task done <n|title> [--plan <plan.md>]` (the plan defaults to the open unit's) ticks a task's box and writes `Done by hand: accepted` indented under it (`withHandDone` in `shared-node/plan-boxes.mjs`): for work the human did themselves, or that a run did without being linked to the plan. The parser marks that task `handDone`, which stands in for a task record in the unit state and the publish evidence (`planHandDone`). pb never reviewed it, so the auto policy does not pass G:publish while the unit has one (`handDoneTasks` in `shared-node/gates.mjs`), and `pb publish` refuses an auto approval for it. It refuses an unknown or ambiguous task, a `[HUMAN]` task and a published unit; a repeat writes nothing. **Held or dropped.** `pb human task skip <n|title> [reason]` writes `Skipped by the human: <reason>` under an unticked box. The parser marks it `skipped`: `pb plan next` and `pb unit open` pass over it, publish asks no record or tick for it, the pane and plan page read `skipped`, and a unit whose every agent task is skipped reads `accepted`. Deleting the line takes it back.

**Fixing a published pull request.** `pb unit fix`, with the branch checked out and its PR open, writes a unit with `fixOf`, `pr`, `baseSha` = the PR's head (where the unit's own work starts) and `fixBase` = where the branch sits on the PR's base. The PR keeps its own base. When that base moves (the PR below it in a stack changed), `pb unit status` rebases the whole branch onto it, moves `fixBase`, moves `baseSha` to the PR head's rebased copy, runs the full suite, and records `rebased` (the base, the parent tips it moved across, and `headBefore`, the PR head the remote still has). G:publish then always asks a human, under any policy, since publishing force-pushes the branch; `pb publish` pushes leased on `headBefore`, and refuses when the remote moved since. A unit that was only rebased, with no task commits, publishes too: the human approves by typing `pb human approve G:publish`, bound to the HEAD the question showed, and the push goes to the same PR. A unit opened before `fixBase` existed is never rebased.

**Nothing to write at RED.** When the behaviour is already there and existing tests already check a test case (a rebase that adds no behaviour), implement-tests takes the placeholder out, lists the file, and names those tests in `already_covered` with the reason. pb runs them: when they pass and each is proven to fail without the task's code (below; `covered.proofs`), the test is covered by them (`covered.guard: "existing"`, with the tests, the reason and the run), its GREEN is skipped, later checks of the task's closed tests run those existing tests, and the report and `pb task end` name it. A claim whose tests fail, or that leaves the placeholder in its file is refused like any RED; on an edge gap's row, an existing test that only greps the source is refused too.

**A test that passes at once must be proven to fail.** A new test that passes at once is fine, but pb must see it fail: add the test, see it pass, make a tiny temporary change to the code it tests, run the test, see it fail, bring the code back (the user's rule; live, 2026-12-18: 9 edge gaps whose new tests passed at once on code a step outside RED and GREEN had written). It applies when a test passes at RED, and when `already_covered` names existing tests (on an edge gap's row too). The agent that wrote the test names the change in its return: `mutation: { file, diff }`, a unified diff of one small hunk of a production file (a code file, not generated, outside the test directories, none of the tests proven) that breaks the behaviour (flip a condition, return early, drop a field). pb runs the proof itself (`provedByMutation` in `cli/pb.mjs`, the rule in `shared-node/mutation-proof.mjs`), and no agent can claim it: it applies the hunk (`mutatedText`: its old lines found exactly once), runs just that test (when the RED was judged on its file's run, the proof reads the file's run the same way), and puts the file back (`withFileAs`): bytes and mode recorded first, written back in a `finally`, read again and written once more if they differ; a file still not as it was, or a change in git's view of the tracked files, stops the run as check-failed (`RestoreFailed`), pb's own safety, not a test refusal. git stash is never used. Three outcomes. It fails: proven, the test is covered with `covered.proof` (file, diff, exit code, the failing output's tail), counts as RED then GREEN, and builds its edge gap. It still passes: the test does not check the code it claims to, and RED goes back once with that reason. No mutation, or one that does not apply or touches a test file: RED goes back once to name one. One send-back per test (`proofSentBack` on its ledger record); after it, the test is taken with `covered.doubt` (`proofDoubtText`), which builds its edge gap and joins the unit's questions, so G:publish shows it and the human judges it there: pb never blocks on its own proof. A tiny mutation proves a test of behaviour older than the branch too, so there is no merge-base path and no "predates the branch" outcome. "needed no new code" on the pane, the task page and the report means it passed and failed under a tiny change to its code; a proven pass needs no check by hand in NEEDS YOU, a doubted one is listed for it.

**pb changed under the session.** Moving the plugin checkout while a session runs leaves the session on the workflows, mod and hooks it loaded at its start, while every `node <plugin>/cli/pb.mjs` call reads the new CLI. The SessionStart hook (startup or resume) records the build it ran on (`pbBuild`, `shared-node/pb-build.mjs`) for the session id, under the temp folder (`shared-node/session-build.mjs`), with or without a run open. The gate compares it with its own build at every stage start and resume, and every pb call for a run compares it for the run's owner (`buildDrift` in `shared-node/build-drift.mjs`). On a drift pb leaves `.pairingbuddy/pb-changed.json`, the gate refuses the stage start, a stage already running finishes, and the run holds like `pb human pause` (`driftOver`, a hard hold): every message that asks for the restart uses one shared line, `RESTART_FIX`, which also names the way round Remote Control (Claude Code refuses /restart while it is connected: disconnect it, or exit, start again in the folder and /resume). It must not be missed: `pb status --action` and the gate's refusal (`driftAsk`) tell the session to start its reply with `RESTART_ALERT` ("⚠ Restart needed: " + the line) on its own and add at most one short line; the pane's top row and the band's lead say `RESTART_HEAD` ("⚠ restart needed") with `pb changed under this session (old → new)` in the stop colour, the fix right under it, above FOR YOU and GOAL (a `pb-changed` stop whose `head` replaces the state's head; a stop with its own head draws its fix under the bar, bounded with an ellipsis). Nothing is changed or undone, so the restart records the new build, the next check finds no drift and removes the marker, and the run goes on where it held. Under `pb human watch` the headless resume is that restart, so the watcher runs the session again instead of ending on the hold. A session started before builds were recorded is not judged.

**A test file a step changed must parse.** Before pb commits the placeholders step, RED, GREEN, a refactor or a refactoring step, every test file the step lists as changed must parse (`assertTestFilesParse` in `cli/pb.mjs`); one that does not refuses the try with the file, the line and the error, and the step tries again under its normal tries. A runner's `parse_command` in test-config.json (no shell; pb adds the runner's changed test files: `python3 -m py_compile`, a type check, a runner's list or collect mode) is the check when given, since the project's own tool is the most reliable. Otherwise pb checks JS, TS and Python files itself (`shared-node/parse-check.mjs`): brackets close in order and nothing stays open, skipping strings and comments, and in JS and TS template literals and regex literals. That needs no tool of the project, gives the same answer on every machine, and catches the stray or missing closer a test written outside its block leaves (live: placeholders added after a describe block's `});` left a stray `});`). `node --check` was not used: it cannot read TS. JSX and other languages are left to `parse_command`, and a file pb's own check could not judge at HEAD is not judged after the step, so a file it misreads is never refused for what it always held. The names the step lists are still checked against the file's declared tests (`assertNamesAsDeclared`).

**Plan-level questions.** With no unit open, `pb question add` keeps the question in `run/plan-questions.json`, which `/pb-questions` and `pb human answer` read. The next unit carries it (gate `plan`): it does not hold that unit's publish, and an unanswered one goes back to the list when the unit closes.

**Project checks.** `pb checks` lists the typecheck, lint and format scripts (`shared-node/check-detect.mjs`: package.json of the folders pb tests and builds, ruff and mypy in pyproject.toml) that `lint_commands` leaves out; a full run's record names them. A folder that roots a workspace (pnpm-workspace.yaml, or package.json `workspaces`) is checked as one: its own script when it has one, else one recursive run per script name across the members (member by member for yarn), and `pb checks` prints `coverage`, the members each such check runs in and those with no such script. A configured command counts as a detected check when both run the same tool with the same arguments: `checkKey` leaves out uv run's own flags and compares a package manager's script run by folder, workspace reach and script.

**Coding router on the new path.** `/code` opens a unit first: `pb unit open --type feat|fix|refactor|chore --slug <slug>`. Outside Solo the router no longer runs `classify_task` before the run: the branch type is the main session's guess from the task (it only names the branch), and the `intake` stage and `G:type` classify it after `pb run open`. The model runs only the command a refusal prints for it; otherwise the human confirms the branch. An open, empty unit on its branch is resumed. After `pb task end` it opens a publish run with `pb run open --kind publish`, which is refused unless every unit task has a record, no task run is open and no publish run exists. It then follows `pb status --action` through `pr-draft` and `G:publish`. On approval (a human answer, or an auto pass), or when there is nothing to publish, it runs `pb publish` and reports the url, warnings and `pendingComment`. `pb task end` refuses inside a publish run.

**Stacked units (Task 98).** A plan unit may carry `Depends on: <unit>` between its heading and first task (`shared-node/plan.mjs`; unknown, self, later and repeated lines are format problems, and `--dry-run` shows `dependsOn`). `pb unit open --plan <plan.md>` names the unit and, through the pure rule in `shared-node/stack.mjs`, branches it from the dependency's PR branch only while that PR is open (the unit records `stackedOn`); a merged or PR-less dependency branches from the fetched base as before. A unit's base is declared, never read from its words (Progress rule 1): with no `Depends on` line it opens on the base even when its tasks name a file only another unit's branch has. Work it then finds it needs from another unit is a real build failure, handled by the existing routes: a `Depends on` line added to the plan (a restack), a question to the session, or the park and settle path. A stacked unit names the unit it stacks on, never a branch (Progress rules 1 and 2): every reader of the unit record gets its base through `withDeclaredBase` (`shared-node/next-unit.mjs`), the branch that unit has now (parked, its local branch; published, the branch its `PR:` line names), else the next unit down its `Depends on` chain with one, else the plan base. A base that is no longer that branch (the unit built again on a new branch) is a moved base: `pb unit status`, and the base-first route before the next task, take the new one in from where the unit left the old (`baseSha`), by a rebase when the new base does not hold that point and the branch is neither pushed nor holds a base merge (`replaced` in `takeInWay`), so the old branch's work stays out. A base that falls back (the declared unit dropped with no replacement, so the unit lands on an ancestor of where it left off) is a move too: a unit's own work is `baseSha..HEAD`, and it is taken in only once HEAD holds the base's tip and the tip holds what HEAD keeps of `baseSha` (`unitStatus` in `shared-node/unit-status.mjs`). A stacked base is read from whichever of its local and remote refs holds the other (`baseRefOf` in `shared-node/unit-end.mjs`), so a stale ref never reads as a dropped base. A merge in a unit's range of anything but its base (what it merges in is on neither where the unit left its base nor the base's tip, and pb's own `refMerges` aside) makes the range unfit to publish, one answer (`foreignMergeProblem` in `shared-node/unit-end.mjs`) that `pb unit status`, `pb run open --kind publish` and `pb publish` read (Progress rule 3). `pb unit status` repairs it itself (Progress rule 0) as the replaced route does: the unit's own commits, past its base and none such a merge brought in, are taken onto where it left its base, the old head kept under a rollback ref and the record remapped, each own commit to its pick. A pick that conflicts takes the one conflict route (`settleStoppedMerge`, as a base merge's): committed with its conflicts marked, recorded in `mergeConflicts` for the Mend task, and the rest picked on top, so no own commit is ever dropped and no human is asked; only a failure with no file to mend puts the branch back. Nothing about other units' branches is stored at open: the restack a new `Depends on` line raises reads whether that unit is built when it asks. A unit already open moves onto another unit's branch with `pb unit rebase --onto <unit>` (a restack, `restackUnit` in `cli/pb.mjs`): between tasks only, in the unit's own worktree, on a clean tree, it merges that branch's head (a parked unit's local branch, at its last green commit when it is not green, or an open PR's head branch) into the unit, the way a moved base comes in (`takeInWay` merges any branch with work of its own), so no recorded or pushed commit is rewritten and a branch that holds base merges moves too, never flattened. It records `base`, `baseSha` and `stackedOn` as `pb unit open` would and the merge in `baseMerges`, with a decision for the end review; against its new base the branch holds only its own work. A branch pb pushed before is pushed again as a plain fast-forward, and its open PR is retargeted with `gh pr edit --base`. A merge git cannot settle is committed with its conflicts marked and recorded in `mergeConflicts` (`mergeLeavingConflicts`, as a base merge's), so the Mend task resolves it and nothing is pushed until it has. Every unmerged path git reports is the Mend's (`git diff --diff-filter=U`, whatever its code: delete/modify, rename/delete, add/add). A conflict's files close by one rule, by what each can show (`conflictsLeft` in `shared-node/unit-end.mjs`): a marked file is resolved once the tree holds no marker in it, whoever removed it, a normal task or the human (Progress rule 2), so it needs no extra Mend; a file git leaves with no marker (one side's copy kept, or none: `unmarked`) cannot show its resolution, so it stays open, through the unit's own commits picked on top and a base taken in on top, until a done task declares its merge resolved: the Mend's own end, or the human's `pb human task done` of it (Progress rule 1). A merge with no file left open is closed, never open with none; a running Mend whose merge closes moves onto a newer open merge (`mendTaskEdits`). Only the files that hold a marker now stop a suite, a baseline or a generator (`conflictMarkersLeft`); an open conflict still holds publish, a take-in and a restack. The other unit is named through the one resolver every verb that takes a unit uses (`unitNamed` in `shared-node/unit-names.mjs`, fed by `unitByName` in `cli/pb.mjs`: `pb unit switch`, `pb unit rebase --onto`, `pb unit rework`, `pb human parked`, `pb human ready rework`): a unit answers to its plan title, its parked id (also one kept from before it was taken up or published, `<place>-<slug of its name>`), its branch, and its PR URL or number, whether parked, published (from the drafts pb opened, or gh's own lookup of the name) or only planned; a name two units answer to is refused, never guessed. pb restacks itself when a question declares a `restack` act (settled at the next task boundary with `pb question settle <n> --restack`), as the one raised when the plan gains a `Depends on` line naming a built unit for a unit on no stack (`pb plan next` raises it). A unit's base is what its plan's `Depends on` line resolves to and nothing else (`withDeclaredBase` starts from that line, never from the unit the record names), so a restack onto any other unit is refused, by `--onto` and by a settle alike (live: an answer that named another unit's follow-up merged its branch in, and pb moved the unit back by the line in the same round). After a verb moves HEAD to a state that needs the setup again, pb runs the project's declared setup whole: its `setup_commands` (or the derived install) and each runner's `full_setup_commands` (`readyAfterMove`). When the lower unit merges, `pb unit status` moves the unit back onto the plan base as for any stacked unit. Past `pr.stack_depth` (a non-negative integer; 0 turns stacking off) it stops at `G:next-unit` with reason `stack-depth`, and a closed or unreadable dependency PR (closed unmerged, state unknown, `gh` failed) refuses. A stacked PR targets its base branch at `pb publish`, and the `G:publish` binding covers that base.

**Never stopping under auto.** In auto mode the session never ends a turn, waits or asks the human while any work can move (`docs/design/strict-at-the-edges.md`, the top rule). `shared-node/auto-route.mjs` is the one failure pattern every path composes: pure functions that classify a hold from the facts a caller read (`holdFrom`), route it (`autoDecide`), judge loops (`loopWhy`) and dead stages (`stageSilentAt`), take a parked unit up again only for a cause not tried yet (`retryCause`), and tell the Stop hook and the gate whether work can move (`workCanMove`, `autoTurnEnd`). It gives every hold an automatic route: every stop code (`STOP_ROUTES`) and every other hold (`HOLD_ROUTES`: a crash, a gate waiting on the human, an answered gate, a refusal, a line only the human types, a loop, an unreadable ledger, the human's own changes) reruns the stage (`pb stage fail`; a stage runs until `STAGE_TRIES` failed runs in a row made no progress, counted in the ledger's `stopsCleared`, and none is offered or started past them), sets the unit aside (`pb unit park`, which puts the run's uncommitted leftovers away under a rollback ref), or waits on the human. `readRun(pluginRoot, root, { auto: true })` in `shared-node/next-action.mjs` applies it, and `pb status --action` under an auto run reports `nothingCanGoOn`. The Stop hook blocks every turn end under auto until nothing can go on; its loop guard (`shared-node/auto-loop.mjs`) takes the same state told `LOOP_LIMIT` times for a loop, which sets the unit aside and records the stall. The PreToolUse gate denies the main context's AskUserQuestion while work can move. A unit that depends on one waiting on a decision is passed over by the plan step (`blocked`), so the plan's next independent unit is built. Every counted retry (stage tries, publish tries, red-suite and conflict Mend tasks, send-backs, mend asks, reworks in a row, pb's own retries of a parked unit, fix undos, the loop guard, stalled watch runs, permission-denied retries, a failing Stop hook's blocks) has one pure rule saying whether one more may go, listed with its cap in `tests/js/retry-caps.test.mjs`. A cap stops loops, not work: step tries, stage tries, send-backs and fix undos count a try only when it made no progress (`stallAfter` in `shared-node/limits.mjs`: fewer failing tests, gaps or unmet conditions than the best try before, or a kept fix, starts the count over), and the pane shows "no progress K of 3" only once tries stall. `tests/js/failure-scenarios.test.mjs` tests every failure a night can meet (failing stages, dead workflows, conflicting merges, a human who never answers) as units of the pattern.

**Closing the gaps in never stopping.** An independent audit of the rule (2026-12-13) found the ways a night could still end with work left; `docs/design/strict-at-the-edges.md` lists them. A turn that ends on an API error never reaches the Stop hook: the StopFailure hook (`hooks/stop-failure.mjs`) keeps what ended it in `run/stop-failure.json`, with when a usage limit resets, and `pb human watch --session <id>` is the supervisor the human starts for the night, running the session headless and deciding after each run from what ended it (`shared-node/watch.mjs`: done when nothing can go on, wait for a reset, back off on an outage, stop on what only the human fixes). Every claude -p pb starts (the watch, Solo, the smoke runs) lifts claude -p's 10-minute cap on background work with `CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=0` (`shared-node/headless-env.mjs`), and the Stop hook lets a turn end as a wait while pb's own work runs in the background, read from its `background_tasks` (`shared-node/background-wait.mjs`). A stage whose workflow went silent for `STAGE_SILENT_MS` is dead, not running (`shared-node/stage-liveness.mjs`), and is rerun like a crash; `pb stage fail` counts that clear. A Workflow call that failed or was denied before its run started frees its start at once (`hooks/workflow-failed.mjs`), and a stage start that passed the stage-order checks gets an explicit allow from the gate. The Stop hook and the gate read the same run (`shared-node/auto-read.mjs`), so a question is denied exactly where a turn end is blocked. A unit set aside for pb's own failure is tried again on its own once no other work is left (`selfFault`, `autoRetries`, `AUTO_RETRIES` in `shared-node/parked.mjs`), with a note on what went wrong in the task; a unit set aside on a decision with green code (`green`) blocks none of its dependants. The files pb's own test runs wrote are kept in the ledger's `tree.written`: never the human's, put away by `pb unit park` and `pb task end`. The human's own changes never keep a unit from being set aside. Plan stepping goes past any number of [HUMAN] units (`stepPastHumans`). The loop guard counts status readings (`STATUS_LOOP_LIMIT`), cycles (`CYCLE_LIMIT`) and long chains with no commit (`CHAIN_CAP`). Under auto the Stop hook blocks with the way back on its own error, at most 3 times in a row, and a bug while reading a run is told as one to read again, not as an unreadable ledger (`LedgerUnreadable`).

**Parked units.** Waiting on the human never stops the work (`shared-node/parking.mjs`, the pure rule; `shared-node/park-route.mjs`, its reads; `shared-node/parked.mjs`, the store). A unit waiting at G:publish, or on a gate question, a stop or a `[HUMAN]` task while the plan's next unit does not depend on it, is parked by `pb unit park`: its whole run folder moves to `.pairingbuddy/parked/<id>/.pairingbuddy/run/`, so the parked unit is a root of its own that pb's root readers read as is, and `parked.json` beside it says what it waits on (with the G:publish binding taken at parking). Every path shown of a parked unit (its ask, `pb human parked list`, the waiting line) names that copy through one rule, `parkedPaths` in `shared-node/parked-paths.mjs`; the stored text keeps its run/ paths, which hold again once the unit is taken up. Its branch stays; nothing is pushed. A dependent unit stacks on a parked parent's local branch (`stackedOn.local`, `refs/heads/<branch>` as its base tip), and publishing the parent moves it onto the parent's PR. The human answers parked units from `/pb-questions` or by typing `pb human parked <id> <answer>` (the answers its own question offers, as `shared-node/parked-view.mjs` `parkedAnswers` gives them; `pb human approve` answers only the open unit, and its refusal names the parked line). Words typed in place of a choice are never refused, at any question pb asks: one rule (`shared-node/typed-answer.mjs`, recorded by `shared-node/typed-record.mjs`) answers them the same way in the session, by `pb human approve <gate> <words>` and by `pb human parked <id> <answer> <words>`. They never approve: a step that can go back goes back with the words as its guidance (a redo; at the go-on question it lifts the human's stop too), G:publish's parked unit is reworked, the config waits take their "no" with the words kept, and a held unit goes on with them. At G:type a task type the words name, in any spelling, is added to the task as its stated type, so the redone classification is that type and the next G:type passes on it, and every line pb prints about a parked unit is that form (`parkedAnswerLines` in `shared-node/parked.mjs`); at a task boundary `pb unit switch <id>` sets the open unit aside and takes the parked one up, approved ones first (parents before children), then ones that need work, then ones set aside. `pb status --action` and the Stop hook name each step, and the run waits on the human only when nothing else can go on. Parking alone holds nothing: a unit whose next step needs no one (its G:publish approved) is taken up again at the next task boundary. `pb unit park --hold '<why>'` keeps it parked whatever its next step: the entry's `hold` stands over every route (`isHeld` in `shared-node/parked-view.mjs`, read by `parkedRoute`, `settlesItself` and `entryFacts`), its reason is the unit's ask in `/pb-questions`, and the human's go-on, any other answer of theirs, or `pb unit rework` releases it. A hold never waits on a step that already happened: what a held unit waits for most often comes with its base, so the hold records the base tip it was set on (`hold.baseTip`), and once the base moves past it with a tip the branch does not hold, pb takes the unit up once per hold (route `held-base`, `heldBaseLift` in `shared-node/parked.mjs`): `pb unit switch` releases it as a new build would and asks for the base (`heldBase` on the unit), so every route names `pb unit status` first; it takes the base in, and the unit tries again. A new hold set after that try waits for the next move. `pb unit park <unit> --hold '<why>'` holds a unit already parked the same way, named by any of its names (`unitNamed`), its own wait kept under the hold for when it is released. A unit stacked on another unit's local branch records that branch's tip (`refs/heads/<base>`, `heldBaseRef`), so a Mend that lands there lifts it the same way. Units held because the unit under them is not published wait on that root by name (`waitsOn`, `unpublishedRootOf` in `shared-node/parked-view.mjs`, read from the parked units each time; route `waits-on-root`, a hold of the session's included): pb never settles one or sends it out as a draft, since `pb publish` refuses it until the root is out. The root, a parked unit others stack on that stacks on nothing unpublished itself, goes first (`rootReady` in `shared-node/parking.mjs`): retried when something changed; under auto a stuck root, like any stuck unit, settles first and its green part goes out as a draft (Progress rule 4). Publishing a parent records `parentPublished` on each child, and pb takes each up once for it (route `parent-published`), a hold of the session's included. A problem a unit inherits from the unit it stacks on (conflict markers committed there, a full suite red there) is mended there: `pb plan next` adds the Mend to the base unit's plan section, lifts a hold on the base and parks the open unit waiting on the base's branch (`repairInBase` in `cli/pb.mjs`). While a unit is open, `planStep` names only its own next task, or stops on it once its tasks are done, never another unit's task that `pb run open` would refuse.

**Withdrawn approvals.** A later instruction wins over an approval that has not taken effect yet: a G:publish approval until `pb publish` pushes, a gate's answer until its next stage starts, the human's and pb's own alike. `withdrawApproval` in `shared-node/gates.mjs` takes the record out of the gates and keeps it in the ledger's `voidedGates` with the reason and `withdrawn` (who, when, the HEAD it was withdrawn at); `withdrawnStanding` keeps `pb gate eval` from passing that gate on its own again at the same HEAD, and sets nothing aside for it, so only the human answering again, or new work, moves it. No route reads a withdrawn record: a parked unit is `approved` only by a record in its gates. `pb unit rework <unit> [--onto <unit>] '<what>'` is the verb for a unit approved but not published (open, or parked; a draft already out is `pb human ready rework`'s): it withdraws G:publish with the human's words as the reason, records them as an answered question settled as a rework (`settleQuestionInUnit`, so it is a round of the rework ledger, ordered work no ceiling keeps; one answer makes one rework task, so the same question answered the same way, the restack's words after it or not, runs as the task it already has, `existingTaskFor`), and ends an idle publish run, kept for the report. A parked unit changes in its parked copy, its hold and stale binding go, and `publishStanding` takes it up for the work before any approval. With `--onto` the unit is first moved onto that unit's branch by `restackUnit` (a parked unit is taken up first, as `pb unit switch` takes it); a conflict is left marked for the Mend as `pb unit rebase --onto` leaves it, and the rework task names the files. `pb human parked <id> rework` withdraws an approval the parked unit holds the same way, and `pb gate withdraw <gate> '<why>'` withdraws any gate's answer of the open run, refused once a stage after the gate started.

**Can it move now.** One pure predicate says whether a parked unit can move (`shared-node/movable.mjs`): `stillHeld` applies what `pb unit switch` releases (`releasedBySwitch`: the human's go-on, pb's own retry, a new pb build, or a unit set aside for another; the switch then clears the stop or crash, the kept refusal in `run/human-wait.json` unless a picked line runs, and an unanswered G:publish question; a G:type question on a Mend whose type pb pins goes too; the human's go-on after their own stop at a gate is their answer there, so the switch approves that gate as theirs) and reads what is left through the failure pattern's `holdFrom`, plus pb's own hold (`held`) and conflicts past their tasks on the unit's branch. `entryFacts` (the cap chooser and the parking rule) and `pb unit switch` both read it, so a unit named "can go on" is never parked again by the next status with nothing between; `tests/js/movable.test.mjs` checks that for every parked state.

**No parked unit blocks the plan.** The cap on unfinished units is gone, and a parked unit, green or not, holds up none of the units that depend on it (principle 4): the parking rule (`parkingStep`) answers `plan-next` whenever the plan has a next task, and a parked unit is taken up first only when pb can move it, closest to merge first (an approved publish wait, then a Mend, then a Rework, then other needed work, then an answered decision or a unit set aside), and within each the unit more later units depend on (`dependents`), then the older; one pb set aside for its own failure only once nothing else is left. With nothing left, the step is `{ do: "wait" }`: the one queue the human answers at the end.

**Base status (Task 99).** `pb unit status` (rule in `shared-node/unit-status.mjs`) fetches and compares the unit's base with the one it started from, and stops on a moved base or a merged dependency with a recipe. One rule picks the way a base comes in (`takeInWay` in `shared-node/auto-route.mjs`): a branch that was pushed (a PR, a fix of one, or a remote branch), holds a base merge, or has any commit of its own takes it by a merge, never a rebase, so pb never rewrites pushed history or a recorded commit (its pull request is squash-merged, so a rebase gains nothing); only a branch with nothing of its own gets the `git rebase --onto` recipe, which just moves it onto the base. A rebase made some other way that leaves a recorded commit with no match is undone by `pb unit status` itself (`undoesRebase` in `shared-node/rebase-map.mjs`: the head before it, `ORIG_HEAD`, holds every recorded commit, nothing was made after it, HEAD is on the unit's branch and the tree is clean), with `git reset --keep` and a merge of the base, its conflicts left for the Mend task; otherwise it refuses for the human. A merge rewrites no commit, so a code run's own commits hold only a rebase (`baseHold`); a running stage holds either. `pb publish` runs the same check before it pushes or opens the PR. Teams merge to the base all the time, so `pb unit status` takes the base in itself that way when no stage holds it, the tree is clean and the unit's branch is checked out (`pb unit rebase` does the same on demand); a conflict is never handed to a person: pb merges the target in with the conflicts marked, commits that on the local branch (nothing is pushed; the commit hook is skipped for that one commit), records `mergeConflicts` ({sha, target, files}) and answers `conflictsLeft`. Before that, a `CHANGELOG.md` whose conflict blocks all lie under `[Unreleased]` and where each side only added lines is resolved by pb (`keepBothChangelog` in `shared-node/changelog-merge.mjs`, read in diff3 style: in each gap the unit's lines come first, then the base's, a line both added kept once); with nothing else conflicting the merge is committed as any other, hooks and signing included, and no task is needed (a refused commit puts git's markers back). Generated files are never the Mend's: the repo declares its generators in `git-config.json` `generated` (`{ command, check?, outputs }`, `shared-node/generated-files.mjs`); a conflicted output takes the base's side, and with nothing but outputs and such CHANGELOGs conflicting pb rebuilds the outputs and commits the merge (`mergeSplit`); every merge pb makes runs the generators' checks and rebuilds stale outputs into it; the Mend's own commit rebuilds them and takes every tracked change since the merge, never an untracked file no generator writes, pb's state or the plan, which `pb unit status` names in `mendLeft` (`mendSweep`). `pb plan next` puts `Mend <k> in <unit>: resolve the conflicts the merge of <target> left at <sha>` first among the unit's tasks. Which merge it names and which files it lists are read from the tree, never from the record alone (`conflictsLeft`): every file holding a marker now (`git grep`, and git's unmerged paths) goes to the merge that left its markers on HEAD, the newest whose own commit marked it, so an older merge whose file a newer merge marked again is never named for it. One Mend per merge, ever: a task already there for the merge, open or done, is its Mend (`existingTaskFor` in `shared-node/task-once.mjs`, the one check every path that writes a Mend or a Rework runs). A Mend still to do keeps to what is marked now (`mendTaskEdits`; a suite Mend the HEAD the suite fails at now, `freshSuiteMendTask`): it lists the files marked now, and one naming a merge that is no longer open (the branch was reset past it) is written for an open merge no task names yet, else retired from the plan, at `pb run open`, `pb plan next`, `pb unit status` and every conflict merge pb makes. A Mend whose merge touched only prose (`.md`, `.txt`, `.rst`, `.adoc`, none a test file) opens on the light route, task type `conflict_mend` (`mendTaskType`): the markers resolved inside the run and committed by pb, then one stage, `mend-safety-net`, the full suite with lint and the sign-off; a Mend whose merge touched code or a test file opens on the code mend route, task type `code_mend`, the same resolve step and then only `code-safety-net` (its review, with a lens that checks both sides' behaviour is kept, the docs and the full suite), so no classifier is asked and G:type never reaches the human; a run opened earlier and still at G:type on such a Mend takes that route at `pb unit status` or `pb unit switch` (`pinnedRoute`, `mendRouteFor`); a red suite on either Mend route sends the task on along the full route from intake (`pb stage back`), with `Type: bug_fix (pb's own: ...)` added to its task; `pb publish` refuses while a marker is left; markers still left after a merge's one Mend is done are the human's decision and the unit is parked, so the build goes on (the same holds for restacking a parked child). The gate lets a rebase of the checked-out branch through while a unit is open, since nothing switches. Neither pushes; `pb publish` replaces the unit's own pre-rebase copy on the remote with a push leased on the tip it read, and only when every commit only the remote has makes a change the unit makes. Commits a human made between runs are adopted, not refused: `pb unit status` adds them to `commits` and `humanCommits`, and `pb stage fail` adds the ones made while a run was stopped to the run's commits; the report marks them. After a rebase, `pb unit status` re-proves the unit: it remaps the recorded commits by patch-id (`shared-node/rebase-map.mjs`; a merge of anything but the base, a changed commit or recorded commits out of order refuse and write nothing). A merge of the base is accepted: it joins the commits, `baseMerges` records the files resolved by hand (git `--remerge-diff`), those make `G:publish` ask the human outside auto (under auto pb reviews them with a task when the unit has a plan, and otherwise the draft lists them under "Likely defects left for review"), and a branch with such a merge is brought up to a moved base by merging, not rebasing, re-runs the full suite at the new HEAD and records it as `rebaseSuite`; `pb publish` accepts a `rebaseSuite` at exactly HEAD in place of the last task's full suite (closes decision 137's gap). While it runs, `pb unit status` keeps `run/unit-status-running.json` (its pid and start, `shared-node/unit-status-mark.mjs`), cleared however it ends; the hooks read a live mark as a running stage, so a turn that ends during that suite is not told to start the next stage. A mark whose process is gone, or over an hour old, counts as none. A publish run takes its task from the unit record and its plan tasks (the PR line, the tracer, each task's title and description), never from `task.json`, so the pr-draft start names `args.task`, the session never makes one up, and a task another run left is never the PR's. A code run takes its task from its plan task, else from the unit's pb-named step (a unit with no plan whose conflict merge no task has mended yet: `Mend <k>`, `conflictMendStep` in `shared-node/unit-end.mjs`), and only else from `task.json` (`runTask` in `shared-node/run-task.mjs`); `task.json` moves with a unit pb parks and comes back with it, and `pb run retask` sets a code run that opened on another run's task to the unit's named step while only intake and G:type judged the old text (`retaskProblem`, `retaskedLedger`: intake runs again, the G:type answer or question and the questions queued on the old text go); past that, `pb run end` ends the run with no task record and nothing lost (`runEndProblem`): its commits join the unit's, what it left uncommitted goes under a rollback ref, and its stamped `task.json` goes. Inside a mend run the steps go in order (`mendStep`): resolve the markers, then `pb unit status` commits the resolution itself (the run's agents cannot commit), records it as the run's commit, and only then reads the base. See `skills/stacking-branches`.

**Waits on the human's typed line.** A `!` line the human must type shows as a wait, never as "working": `shared-node/human-wait.mjs` (`withHumanWait`) reads the last refusal pb kept because it handed the human a typed line (`run/human-wait.json`: verb, message, lines, at; `runVerb` in `cli/pb.mjs` keeps it and clears it on the human's next `pb human` verb or on the refused verb going through) as `needsHuman` gate `human-line` with `why`, `detail` and `options`. The mod's inputs apply it, so the bar, WHY, the alert sound and the status line follow; the Stop hook (`readRun` in `shared-node/next-action.mjs`) tells the session once to wait for the line. A config change pb made (`pb config propose`) is no wait at all: pb applied it, and it takes effect at the next check run.

**A session's own doubt, with no human.** The Stop hook tells one next action once per session, so a session that read it and still ended its turn would sit for good when nobody answers. With no human (`permission_mode` auto, the auto policy or `claude -p`) and nothing only the human moves on (`humanHolds` from `readRun`: a stop, a gate or answered gate, a typed line, an unreadable ledger), the block carries the rule to set the doubt aside with `pb question add` and take the step, and a stop in the same chain on the same action is told again, at most `MAX_REPEATS` (2) times. After that the stop goes through: a session that keeps ending its turn on its own step is pb's own fault (the loop hold sets the unit aside), never a question for the human, so nothing is kept for the views to read as waiting, and `pb human watch` resumes the session. A fresh turn on the same action stays silent, so a human typing in an auto session is never overridden, and `MAX_CHAIN` still bounds the chain.

**A stop the human answered.** A question the session asks (`pb question add`) while a stop that asks the human stands (a decision stop but the human's own) carries the stop's `forStop: { code, seq }`. Once every question linked to the stop is answered, the stop stands answered (`stopStanding` in `shared-node/needs-you.mjs`, carried by `forYou` as `stopState`): the mod marks its ledger `stopGoesOn: answered`, so the pane, the band, the status line and /pb-questions say "answered · the session goes on" and never WAITING FOR YOU, and `pb status` says so too. **A stop the session handles.** Whether the run needs the human now has one answer, `pb status --action`'s (`nothingCanGoOn`, Progress rules 0 and 3), and the views read it: under auto the mod runs `shared-node/auto-read.mjs` on its own (it prints `readAutoRun`'s answer and only reads) once per ledger write while a stop stands, and a stop that leaves work to go on is marked `stopGoesOn: recovering`, so every view says "<stop>: recovering · the session goes on", never STOPPED or what the human does; only a stop that leaves nothing to go on is STOPPED with its WHY. The next `pb status --action` passes the answers on as guidance and clears the stop as `pb stage fail` does, and its action says so before the next step. **A recommended rework is taken once under auto.** The session's question at a stop names its recommendation as data (`pb question add --recommend '<rework>' --text '<why>'`: option `Do as recommended`, an `act` of rework, and `recommended`). Under auto, while the run is in a hold pb moves (`takesRework`, Progress rule 5), pb answers it itself with that rework, once per task and stage (`takenAt`): the answer goes on as guidance, the stop clears, the stage's tries start again, the question is settled as the rework this task runs, and a G:publish question says what pb chose so the human can reverse it. A second hold of the same stage in the same task waits and parks as before. Every waiting line is bounded (`stopSummary`, `waitingText` in `shared-node/glance.mjs`, at most `STOP_SUMMARY_MAX` cells): a stop's kind, a count of its `items` (with `noun`) or its failing tests, and the first cut at a word with "…"; the full text is in /pb-report.

**Between units, with no human.** A publish closes its unit, so no run and no unit are open and `readRun` has no action. With no human, the Stop hook then asks `shared-node/next-unit.mjs` for the step: when the newest kept run (`reports/runs/`) is a publish that opened a pull request and that this session ran (its ledger's owner), and a kept code run of the same unit names a plan inside the repo, the step is the plan's next task as `pb plan next` names it, and the action says to run `pb plan next <plan>` and open that task's run. Where the plan stops (a [HUMAN] task, a unit to publish or accept, the plan done, a plan with format problems), or the session did not run the publish, or the unit had no plan, there is no step and the hook stays silent as before. The run root is found by the session's bound pointer, else the first directory above the cwd with a `.pairingbuddy/` (`findSessionHome`), only for a session with no human. The repeat and stall rules above apply, with the notice and the stall in `run/`: the stall is kept as `between units` and stands while no unit is open, named "open the next unit"; `pb run open` removes it, and a unit that opens leaves it behind. A session with a human is told nothing there, since it may be ending on purpose.

**A stop pb names is not a doubt.** A [HUMAN] task next, the plan done, or a line only the human types is a stop pb owns. `pb plan next` refuses at a [HUMAN] task first and lists any answers still to settle after it, so an answer never hides the stop. A unit whose plan still has a task in it, a [HUMAN] one included, is not ready to publish (`unitReadyToPublish` in `shared-node/next-unit.mjs`), so neither the Stop hook nor `pb status --action` sends it to the publish run; and with no human the Stop hook tells a unit open with no run nothing where its plan stops. The coding skill, the SessionStart note and the Stop hook's no-human rule say the same: at such a stop, file no question about it; report it and end the turn.

**A pb crash is a stop.** A verb that fails with anything but a refusal or a usage error is a bug in pb. With a run open, pb keeps it in `run/task/crash.json`; `shared-node/crash.mjs` (`withCrash`) has every view and the next action read it as the stop `pb-crash`, never written to the ledger, and the same verb going through removes it.

**Human waits asked as questions.** A wait on the human that is not a gate is asked in the session like a gate, never as a `!pb human` line to type: going on past the human's own stop at a gate (`pb gate eval` asks, marked `needsHuman.wait: go-on`: Go on or Stay stopped). pb stores the question in `needsHuman`, `pb status --action` tells the session to ask it exactly, the gate denies any other wording, and `hooks/tap.mjs` records only the human's AskUserQuestion result (`shared-node/human-waits.mjs`), so a model never answers it. The `!` line stays as the fallback when no question can be asked. Six keep the `!` line: `pb human adopt` (the run belongs to another session, and this one may not write its ledger, so there is no question to bind an answer to), `pb human accept` for a hand-edited ledger (it fails its own sha check, so no hook can read or write it until accepted), `pb human reopen --plan <plan.md>`, which rebuilds a plan unit that a spike closed before its other tasks ran (from the spike runs kept under `reports/runs` on the checked-out branch, every commit on HEAD; `pb unit open --plan` does the same itself when those runs cover the ticks), `pb human cut-test <id>... --reason '<why>'`, which takes planned tests, test cases or gaps off a code run's list, evidence and all (the placeholders guard names the line when an artifact drops a test with evidence; each cut is kept in `tests.cut` and listed as a final check; under auto the session runs it in that exact form, as pb's decision: Progress rule 1), `pb human config keep <n>...|reverse <n>`, the human's end review of a change pb applied (keep takes several at once, each recorded as kept on its own: /pb-questions offers "Keep all N" and "Keep all M of this kind" when two or more wait, `configBatch` in `shared-node/human-door.mjs`) with `pb config propose` to a config a run pins (test-config.json, git-config.json; the gate denies the session's own edit and names the verb): pb writes the checked change at once and records it as known (`shared-node/config-known.mjs`: every pinned-hash check, in any unit, open or parked, takes a hash reached from its pin by recorded changes only as unchanged; acceptances are recorded too, and an edit by hand still holds), keep leaves it, reverse puts the old value back the same way, and both work with no run's ledger (a unit between runs), and `pb human abandon`, which deletes the unit and run state and is offered only where the run cannot go on (Solo's old path inside a unit, a plan whose open run is another task).

**Final checks are pb's, never tests.** The full suite, lint and format run at every task's end, and a live smoke run is a final check, so none is a test case. Three rules hold it: the scenarios handoff refuses a test case that only says one passes (`finalCheckKind` in `shared-node/handoffs.mjs`, asked again inside the stage and refused at stage finish); `pb tdd state` cuts a test already built for one (`tests.cut` entry with `by: "pb"`), names its code for removal and carries no earlier list past it; and RED refuses a test whose added lines start a runner's own command with no selection or a lint command, and sends back a new test slower than its runner's `max_test_seconds` (default 5) (`shared-node/final-checks.mjs`). The Mend and Rework tasks pb writes name the suite as a final check pb runs, not a criterion to test. A final check runs against the stack the project declares, never a subset pb picks: before the first check it runs, pb runs every runner's `full_setup_commands` as they stand, else, in a worktree whose tree holds a compose file, that file's stack whole under pb's own project name (`startFullSetups` in `cli/pb.mjs`, `startOwnStack` in `shared-node/ready.mjs`; the full suite starts the same), and stops it after. A check that fails on what the machine lacks (`machineLacks`: a program not on PATH, a local port that refused it) is recorded as not run, with that reason, never as a fail about the code (live: a tier that connects through a pooler failed on `ECONNREFUSED` to its port while pb's stack ran only the database).

**Resume and adopt (Task 100).** `pb plan next` reports `openRun {kind, title}` when a run is open; it refuses when an open code run of the same plan is on another task, and an open publish run's done-but-unpublished stop comes back as data, so the plan loop finishes the open run before it opens anything. The gate hook refreshes `owner.lastSeen` on the owner's own main-context calls when it is older than 60 seconds; the refresh is best effort, so a failed refresh write never denies `pb gate eval` (only a failed policy write does). Each claim and refresh also records `owner.process` (`{ v: 1, pid, start, host }`, optional, so older records still read): the session's process, the hook's nearest ancestor that is not a shell, with its start time as `ps -o lstart=` prints it (so a reused pid is not read as the owner) and the host (so another machine's pids are never judged here; `shared-node/owner-process.mjs`, rules in `shared-node/stranded.mjs`). `pb human adopt [--force]` (human-only) moves a run to a new session: it refuses with no run; with no owner it is an ok no-op; an owner whose recorded process still runs on this host (whenever it was last seen), or any owner seen within 10 minutes, refuses with a warning unless `--force` (`adoptNeedsForce`); the pane's red `take over the run` likewise needs that process dead when one is recorded here (`ownerProcessAlive`); otherwise it clears the owner and fails an active stage as `pb stage fail` does (`nextAttempt`), keeping any stop and recording no `clearedStop`. SessionStart tells a non-owner session that the run belongs to session X, last seen T, and gives the adopt line (the compact hook shows none).

**Same-session resume (Task 101).** `pb stage start` records `scriptHash` (sha256 of the built bundle) in `ledger.stage` next to the stage's `runId` and attempt. A Workflow call carrying `resumeFromRunId` takes its own path in the gate and never resets the stage. It is allowed only when the named stage is the active stage, no stop is recorded, the stage has a recorded `runId` equal to `resumeFromRunId`, any supplied script matches the bundle, and the bundle's hash equals the recorded `scriptHash` (no recorded hash, or a changed bundle, is denied). Each denial names what to do: `pb status`, or redo with `pb stage fail` and then start by name at the next attempt. A start or resume that passes runs on pb's own args (`shared-node/stage-args.mjs`): the gate hands the Workflow call the ledger's attempt and task and this plugin's root as `updatedInput`, allowed outright under auto and asked with them otherwise. A human's redo answer clears the redone stage's `runId`, so a redone stage cannot be resumed.

**Plan loop (Task 97).** Outside Solo, `/code` on a plan runs `_run_plan_loop` (the Plan Loop section of `skills/coding/SKILL.md`): `pb plan next`; `pb unit open` when no unit is open; the curating-guidance skill (under auto mode the gate denies its `Guidance` question, so it carries the guidance over silently and records the curation with `pb guidance record`, which `pb run open` moves onto the ledger for the report) and state cleanup; `pb run open --kind code --plan <plan id or plan.md>`; the stages and G:task-end through `pb status --action`; `pb task end`; and again. A unit done but not published is published as in the router, and the loop goes on only when a PR opened; any other stop ends the loop for the human. `pb run open --plan` (only with `--kind code`) steps the plan through the same rule and refusals as `pb plan next` (format problems, then the stop, then nothing left), then needs an open unit: a fresh one (no name, no records) is named with the task's unit, repo-relative plan path and tracer after the claim, a named one must be that unit of that plan, and a fresh one holding a non-plan record refuses. The run's task is the plan task's title and body, and `ledger.plan` is `{ path, title }`, so `pb task end` ticks the box and `newTaskRecord` names the record by the plan title. Solo runs the same loop, started by `solo-buddy.sh` with `PAIRINGBUDDY_GATE_POLICY=auto` set for the hooks. Smoke S6 (`tests/smoke/s6.mjs`) runs a two-unit plan across three sessions: a `[HUMAN]` stop, a kill and adopt mid-task, and one independent and one stacked publish.

**Abandon and config-change approval.** `pb human abandon` (human-only) removes the unit and task state under `.pairingbuddy/run` and keeps commits, the branch and the working tree; it works after a stop. `pb task end` refuses a `config_change` whose diff (no rename detection, from the unit's last task head or base) touches files outside the git-config `config_globs` (`shared-node/glob-match.mjs`). With empty `config_globs` it asks the human to type `pb human approve-config` (human-only, per task). A diff that only resolves conflicts a base merge left (it adds no line and drops only marker lines and lines inside a conflict, `onlyResolvesConflicts` in `shared-node/skip-markers.mjs`) is pb's own to check and asks nobody. **Trust boundary.** Human-only ledger fields (gate answers, `configApproval`) are protected by the gate denying human verbs and ledger edits from tool calls, but the ledger sha is an unkeyed hash, so a model running arbitrary node code could forge them. This is a known limitation to address separately.
| `plans/{plan_id}/` | Each plan's own folder: its plan.json, planning state and plan MD |

**All other files are deleted:**
- `task.json`, `task-classification.json`
- `scenarios.json`, `tests.json`, `current-batch.json`
- `test-state.json`, `code-state.json`
- `test-issues.json`, `code-issues.json`, `files-changed.json`
- `coverage-report.json`, `all-tests-results.json`, `commit-result.json`
- `spike-config.json`, `spike-questions.json`, `spike-findings.json`, `spike-summary.json`, `current-unit.json`
- `docs-updated.json`

**Why this matters:**
- Stale state from previous tasks can cause incorrect behavior (e.g., old spike files causing confusion)
- Test configuration is project-specific, not task-specific - human validates once, reuses many times
- Human guidance with `persistent: true` captures operational knowledge that applies across tasks

---

## Solo Mode

Solo Buddy is an autonomous execution mode where Pairing Buddy executes a pre-established plan without human interaction.

### Entry Point

`scripts/solo-buddy.sh` launches a `claude -p` session with `PAIRINGBUDDY_SOLO=true`. The script unsets `ANTHROPIC_API_KEY` by default to prevent unexpected API billing (use `--use-api-key` to opt in). The prompt tells Claude to use `/pairingbuddy:code` to execute the plan, which runs the Plan Loop on the new workflows. The script also exports `PAIRINGBUDDY_GATE_POLICY=auto`, which only the hooks read (agents and skills never do), and it still refuses to start on `main` or `master`. A `[HUMAN]` task stops the run with a message naming it, and Solo never does or ticks it.

### How It Works

Four components are Solo-aware:

1. **Shell script** (`scripts/solo-buddy.sh`) — Sets env var, invokes `claude -p --dangerously-skip-permissions --output-format stream-json --verbose`, with stdout captured to `.pairingbuddy/solo-stream.jsonl`. The script does not push or create pull requests: the publish stages own both, open every Solo PR as a draft, and retry a failed publish once before stopping. A stop pushes nothing, and units already published stand
2. **Guardian hook** (`hooks/guardian.mjs`) — Detects `PAIRINGBUDDY_SOLO`, injects Solo constraint prompt on SessionStart, uses halved injection interval (2.5 min) and short Solo reminder for PostToolUse
3. **Agents** — The agents that still have a Step 3 Human Review check `PAIRINGBUDDY_SOLO` and skip it, assuming approval; the path-mode agents have none
4. **Coding orchestrator** (`skills/coding/SKILL.md`) — `_ask_human` auto-returns `true` in Solo mode. Solo Mode section defines strict scope, sequential execution, resource exhaustion before stopping, bug handling, quality compliance and report generation

### Report

Solo sessions produce `.pairingbuddy/SOLO_BUDDY_REPORT.md` incrementally — header at session start, task entry after each completion, stopped entry when blocked. It is a run report only: the script no longer reads it as a PR body. The exit summary is built from the run's state, not from an exit code alone: `claude -p` exit 0 with a stop in the ledger, a human gate waiting or a stage still active is reported as a failure and the script exits 1. A stop at the attempt cap shows its attempts and each rollback's first lesson line, and the summary lists every `PR: <url> branch: <name>` link from the plan MD. Smoke S9 (`tests/smoke/s9.mjs`, by hand, capped at $6) runs Solo on a two-unit plan against the recording `gh` shim and asserts draft PRs, the report, and that a forced stop leaves its commits local. The `_update_solo_report` function in the workflow pseudocode ensures report generation is a first-class workflow step.

### Observability

Solo sessions run unattended, so real-time progress visibility is essential. Two mechanisms provide observability:

**Stream and state tracking (primary):**
- `claude -p` runs with `--output-format stream-json --verbose`, and its stdout is captured to `.pairingbuddy/solo-stream.jsonl`
- The terminal renderer reads that stream for the latest `task_progress` description and sums spend from `task_notification` usage

**Progress hook (secondary, append-only log):**
- `hooks/solo-progress.mjs` filters for Agent tool invocations and appends timestamped entries to `.pairingbuddy/solo-progress.log` for post-session analysis
- This hook can be unreliable (PostToolUse hooks may stop firing after screen lock or VPN disruption), so the terminal display does not depend on it

**Terminal renderer:**
- `solo-buddy.sh` starts a background process that builds the display by reading source-of-truth files directly:
  - Plan MD file → checkbox count for progress bar and task list
  - `.pairingbuddy/task.json` → current task description
  - `.pairingbuddy/run/unit.json` → the unit's branch and task count; the ledger → run progress
  - `.pairingbuddy/solo-stream.jsonl` → current activity (`task_progress`) and spend (`task_notification` usage)
- Renders a styled display with colored progress bar, task list (✓ done, → current, ○ pending), spinner on active task, and current activity and spend
- A missing file never crashes the renderer
- Output is written to `/dev/tty` so it remains visible even when `claude -p` stdout is captured
- The renderer cleans up gracefully when the solo session ends (no orphan processes)
- On completion, displays final status with 100% progress bar and PR/report links

**Design constraints:**
- Terminal display is independent of the solo-progress hook — it reads source files directly via the shell renderer
- Guardian file write is wrapped in try/catch to never affect prompt injection reliability
- No-op when `PAIRINGBUDDY_SOLO` is not set (zero impact on interactive sessions)

### Progress mod

`mod/register.tsx` adds a band and a pane that show where a workflow run is. The mod never writes run state or the ledger, and its only writes are to the `.pairingbuddy/reports/` folder (`/pb-report` writes `<timestamp>-<slug>.html`, `/pb-plan` `<timestamp>-plan.html`, `/pb-task` `<timestamp>-task.html` and `/pb-questions` `<timestamp>-questions.html`, each opened). It never denies a call, and it is isolated from the shell hooks. It polls `ledger.json` and counts `agent.spawn` events for live agents. The band draws a dim rule above its text line so it does not merge with the transcript. The report decides sign-off with `isPassed` from `shared-node/gate-passed.mjs`, the same rule the CLI uses, so an auto-passed task-end gate needs no sign-off. Labels come from `shared-node/labels.mjs` and plain names from `shared-node/plain-names.mjs`. It shows "unknown" where data does not exist yet and never invents a value. **Whole-task report.** `pb task end`, `pb publish` and keep local copy `run/task` to `.pairingbuddy/reports/runs/<runId>/` before removing it, with `kept.json` naming the unit (`<branch> <baseSha>`). The report joins the reported run with the kept runs of its unit (`shared-node/task-runs.mjs`), so after a code run and its publish run it shows the code run's type, the whole task's time, every step of both runs, their tests (REFACTOR's quick review and tidy named apart, each with its checkpoint's commit), every review round from the kept returns, the doubts an approval was given past (the gate record keeps the question's `doubts`), and the pull request. The report leads with what the human needs: a header with the goal, where the task is and the pull request, NEEDS YOU (open findings with the question they left, stops, unanswered questions, checks by hand), WHAT WAS DONE, and CHANGES OF PLAN OR SCOPE when material; the rest is a closed How it ran section. AT A GLANCE has no Looping or Off track rows, and a finished task has no Left row. Time a question waited on the human (`needsHuman.askedAt`, then `askedAt` and `answeredAt` on the gate's record) is left out of SPENT and the report's Spent, as are a stop (`stopWaits`) and a gap of more than an hour between two ledger writes (`idleWaits`, kept by the write that ends it). `shared-node/stages-contract.mjs`, which the mod and the report import, is generated by `scripts/build-workflows.mjs`, and `--check` reports drift. The design source is `docs/design/progress-mod/DIRECTION.md`.

The pane's "now building" block is built by the pure helpers in `shared-node/now-building.mjs` (progress row, short test names, cycle marker, step age, active and unknown agents, legend), drawn by `mod/view.ts` and `mod/pane.tsx`. The mod's `turn.complete` hook marks the turn's agents finished, and each spawn carries `startedAt` and `agentId`, so the block counts active agents and ages the current step. The poller reads `tests.json` and `scenarios.json` into a names map (test id to scenario description, falling back to the id), and the test list uses `tests.json` when it lists every test the ledger has seen. The cycle marker reads RED, GREEN: the build reviews no cycle on its own.

**One look for every page.** The report, plan and questions pages inline `PAGE_CSS` from `shared-node/page-design.mjs` and stay single self-contained files. It holds the colour tokens (a light set, a dark set for `prefers-color-scheme: dark` unless `data-theme="light"`, and `data-theme="dark"` to force it), a state class per state (`is-done`, `is-failed`, `is-waiting`, `is-running`, `is-todo`, each setting `--state`), and the parts: `pill(state, words)`, `progressBar(done, total, what)`, boxes, cards, and `slider({ id, label, frames, chosen })`. The slider has no script: one radio per frame, a row of dots in each frame's state, and step buttons, with a CSS rule per frame up to `SLIDER_FRAMES` (the last ones are kept, the rest counted). The report keeps its no-script, no-link rule. Its STEPS section uses the slider, opening on the last step a run reached.

**Plan tree (Task 107).** The pane's PLAN rows show where the whole plan stands. The poller reads `unit.json` and the plan MD the ledger names, else the one `unit.json` names, else the one the last run kept under `reports/runs` names, inside the repo only (text read by `shared-node/plan-text.mjs`, parsed by `shared-node/plan.mjs`, unit states from `unitStates`), and `mod/pane.tsx` draws the tracers, their units and tasks, with the open unit's branch, base, commits, PR link and publish state under the plan unit its record resolves to (`resolveOpenUnit`; a record naming only its tracer is the first unit under it). The block has a fixed most rows, `PLAN_ROWS` in `shared-node/plan-window.mjs`, whatever the plan's size: a plan that fits reads whole, a larger one shows a window around its focus (the task being built, else the next unticked task, a `[HUMAN]` one too, else the plan's end; `planFocus`). The window (`windowRows`) keeps the focus's tracer, unit and facts rows, grows two rows below for each above, takes a unit above whole or not at all, and marks the cuts with dim ellipsis rows counting the tasks they hide: one opens the block for everything hidden above the focus (`… 113 tasks done above`), one ends it (`… 34 tasks to do below`), and one inside the focus's unit when its own earlier tasks are cut. The cut at the tree's end names `/pb-plan`. The open unit shows at most `OPEN_COMMIT_ROWS` commit rows and the plan's problems at most `PLAN_PROBLEM_ROWS`, the rest counted. `/pb-plan` writes the whole tree, with the same states (`shared-node/plan-page.mjs`), to `.pairingbuddy/reports/<timestamp>-plan.html` and opens it, as `/pb-report` does (`mod/plan-page.ts`). A unit with boxes left reads `open` only while it is the open unit, else `to do`. A `[HUMAN]` task shows as waiting on a person once it is its unit's next unticked task, and the task the live code run builds reads `▸`. With no plan the pane keeps its usual rows, showing only the open unit's PR link when it has one. The view only reads: it writes nothing but reports.

**Task page.** `/pb-task` (`mod/task-page.ts`) writes the current task, a single task or a plan's, to `.pairingbuddy/reports/<timestamp>-task.html` and opens it; `/pb-plan` with no plan does the same, and with a plan writes it beside the plan page when the plan page draws a task running now, the two pages linking each other. The page (`shared-node/task-page.mjs`, in the one look of `shared-node/page-design.mjs`) leads with what is worked on now, then each standing scenario with its test cases. One pure model and renderer (`shared-node/task-tests.mjs`) ties each case to its tests through the placeholders' rows (`test_case_id`; renames and splits applied) and gives each a state with a short why: proposed, writing test, RED, GREEN, refactor, done, needed no new code, cut or stopped. The report's TESTS section is drawn by the same renderer, each test's tries table folded under its row, so the two cannot drift apart. pb's records call a test that passed at RED before any new code `covered`; no surface says so: it "needed no new code". Every count reads `countSentence` (`shared-node/test-words.mjs`): the tests that pass now out of the total first, then the ones to go (not passing once the build is over) and any cut, and last, as detail, how many needed no new code ("18 of 20 pass · 2 to go (13 needed no new code)"). The pane's BUILT row names the changed files only; the count is the TESTS row's.

**Height budget.** The platform shows a pane's body in a window of `scroll.bodyRows` rows (the room, on the `Pane` render's props) and draws no "more" hint under it. `paneBudget` in `shared-node/pane-height.mjs` shares that room: GOAL, STATUS, the rule, PR, BUILT, SPENT and the rows under the details never fold; while they, STEPS, TESTS, REVIEW and the PLAN block's floor (`PLAN_FLOOR`, 7 rows, or the whole block when it is shorter) do not fit, it folds STEPS to one line (`✓ 4 done · ▸ write the pull request`), then TESTS to its count and the running test, then REVIEW to its summary (`lensSummaryLines`, `endReviewSummaryLines`). Before that it folds the same rows while PLAN would get fewer than `PLAN_TARGET` (12) rows, passing over a TESTS row whose build still runs; once the work is finished (an end review) REVIEW folds first. The PLAN block then gets the rows left, at least its floor and at most `PLAN_ROWS`, as the room `windowRows` fills; short of its target it shows the open unit's commits on `SHORT_COMMIT_ROWS` (2) rows. The window's focus is the open unit while its pull request is being written or not opened yet (its last task; `planFocus`' third argument). When the pane still runs past the room, `hiddenRows` counts the rows below and the room's last row says so while the window is at the top (`↓ 12 more rows · ctrl+x tab, then arrows`; `arrows scroll` once the pane has the keys). With the room not known (an older platform, the tests' `PANE` fixture) the pane draws as for a tall room. The pane lists at most `UNKNOWN_LABEL_ROWS` (3) labels pb could not read, the latest, under the count of all of them.
The pane's lens block (Task 86) is built by the pure `lensRound` and `lensLines` in `shared-node/lens-round.mjs` and drawn below the now-building block. The mod's `tool.call` hook on `StructuredOutput` records each workflow agent's return (its `pb_key` and fields) with the time it saw it, never holding, changing or denying the call; spawns and calls from before the stage's `startedAt`, or with a key for another stage or attempt, are left out. The block shows only while the active stage has a lens spawn or return, or its fixes reached their cap: each lens running, returned with its count, or uncovered (a return with no findings list, or a finished spawn with no return); findings by the workflow's id rule `<lens>-<n>`, with each refuter's verdict joined by its key item through `acceptVerdict` (no text parsing); fixes per group and round from fix and course-checker returns and `ledger.fixes.rollbacks`, against the one stall rule's `STALL_AFTER` in `shared-node/limits.mjs`; and, dim, the stage's output-token figure once known. Lens names have plain names, with dashes as spaces as the fallback. `tests/smoke/run-recorder.mjs` saves these returns as `calls.jsonl`, and the replay rig feeds a recording's calls through `$.tool.call`.
The mod also alerts when the run stops or needs a human (`mod/alert.ts`, `mod/pane-open.ts`): it plays the bundled `mod/assets/alert.wav` (configurable through the `alertSound` userConfig), sets the status line and opens the pane. Each event alerts once, tracked through `$.store` keyed by run id, kind and event seq. The ledger carries a `runId`, written by `pb run open`, and a stop carries a `stop.code` from `STOP_CODES` in `shared-node/stop-codes.mjs`; every code has a plain name in `shared-node/plain-names.mjs`. A stop may also record `why` (a short cause, which the bar and the status line show in place of the plain name), `detail` and `options` (what the human can do): `pb stage stop step-failed` fills them from the stage's newest checkpoint refusal (`run/task/last-refusal.json`, kept beside the ledger so a refusal leaves the ledger alone), and RED's checkpoint raises `red-passes` with them at a test's first pass before any code, since no retry changes that. With no human to answer (the auto policy, Solo or `claude -p`) it raises no stop: the first pass is refused back to the test writer with the run as evidence, and a second keeps the test as a regression guard (`covered.guard: "no-human"`), which `pb task end` lists under `guards` and the report puts under NEEDS YOU as a decision. A test whose `red-passes` stop the human was shown (`humanAsked` on its record) and that passes before any code again with no human to ask is kept at once as `covered.guard: "human"`: the run went on past the human's answer, so `pb task end` names it as their choice and the report asks nothing. The stop hook gives the session the cause and the options, `pb status` the fields, the pane a bounded WHY row in plain text, and the report the whole text. A loud state is said once per surface: the pane's bar (up to 3 lines, `barLines` in `shared-node/end-state.mjs`) replaces STATUS's head, and the band's bar wraps onto up to 2 rows; the question count stays outside the bar. Alerts stay read-only: they never write run state. Platform rule: the platform places an unasked pane only from 144 columns (110 once the person has opened it). On a narrower terminal the alert still beeps and sets the status line, but the pane stays undrawn; the alert logs this through `$.ui.log` and never claims the pane opened, and the person opens details with `/pb`, which the band's hint names (the band draws no button: the classic renderer has no mouse). The band budgets for the platform's `[-]` control and drops whole segments rather than wrapping. The band leads with the goal's gist on a row of its own, the tracer bullet over the task before it (`tracerGoal` in `shared-node/tracer-context.mjs`: `TB12 · <name> › <task>`, the name cut first, then only the id; the pane's GOAL the same on up to two lines), then its step row, which opens with the run's status as the pane's STATUS draws it (`STATUS_LOOKS` in `mod/pane.tsx`; `statusFirst` in `mod/view.ts`). The pane's first glance is GOAL and STATUS above a rule; the detail rows below have dim labels. The pane also opens by itself, without the keyboard, once per run when the run starts, recorded in `$.store` so a pane closed with `/pb` or esc is not opened again for that run. The pane draws no control: `/pb` toggles it, `/pb-report` writes the report and `/pb-plan` the whole plan, each an immediate `command.run` with no model turn. When the unit is done with nothing left to do, the alert plays the sound, opens the pane and sends one `$.ui.notify` notice, but sets no status line: Claude Code draws every plugin status line as a `⚠` warning notice, which fits only needs-you and a stop.

The mod keeps a snapshot of the last run in `$.state`, so after `pb task end` removes `.pairingbuddy/run/task` the pane still shows "last run finished" and `/pb-report` still writes its report. `/pb` is a registered command that answers and opens or closes the pane; `/pb-report` writes the report and answers with its absolute path. Every command is `immediate`, so it runs while Claude is working. The commands are one list, `MOD_COMMANDS` in `mod/commands.ts`: `register.tsx` registers each from it, and the band's hint ("details: /pb · task: /pb-task · plan: /pb-plan · report: /pb-report") names each one with a hint label in the list's order, dropping whole commands from the right when narrow (report first, `details: /pb` last).

Live smokes fix the publish gate outcome they test instead of leaving it to the model (Task 114b). `fixPublishGate(repo, "ask" | "pass")` in `tests/smoke/s3.mjs` runs before the claude run: `ask` seeds one open question in the unit record, `pass` writes nothing (no smoke steers the gate with guidance text), and `holdPublishGate` answers any question a gate defers, as the human, while the run goes on. S3 and S4 use `ask` or `pass` as their asserts need, and S5, S6 and S9 the same. S4 copies run artifacts into its recording with a plain JS `copyTree`, since `cpSync` aborts node when `pb task end` removes the folder midway.

Task 114c fixed the code-path causes S4, S5 and S6 found, each pinned by a test. S5: after a refactoring task ends, `pb status --action` and the stop hook say to open the publish run, and `noRunAnswer` in `cli/pb.mjs` names `pb run open --kind publish` when no run is open and the unit's finished task is unpublished (a spike run is unchanged). S6: the `pr-draft` permanence lens no longer judges the coordination comment or the base branch (see PR draft). S4's lens-call check matches each lens read against the gate's own trace, not the transcript.

The first-pane smoke (Task 59) has a lab (`tests/smoke/t4a-lab.mjs`) and a broken-copy helper (`tests/smoke/broken-plugin.mjs`, `makeBrokenCopy` with `load` and `render` modes). `s2.mjs --plugin-dir` runs S2 against a broken copy, and `tests/smoke/T4A-RUNBOOK.md` guides the human session.

### macOS Sleep Prevention

Solo Buddy uses `caffeinate -s` to prevent macOS from suspending the process when the screen locks. Without it, macOS App Nap freezes the terminal process entirely. Claude Code's built-in `caffeinate -i` only prevents idle sleep, not display/system sleep triggered by screen lock. The caffeinate process is cleaned up via the exit trap.

### Operational Notes

- **macOS only** — Solo Buddy currently only works on macOS (caffeinate, /dev/tty assumptions)
- **VPN interference** — VPN causes sessions to terminate after 1-4 tasks due to connection timeouts. Disable VPN before running. Without VPN, 29-task plans complete in a single session
- **Output format** — Must use `--output-format stream-json --verbose`, captured to `.pairingbuddy/solo-stream.jsonl`. The `text` format causes early session termination after 1 task
- **API key safety** — The script unsets `ANTHROPIC_API_KEY` by default. If present in the environment, it silently overrides Max/Pro subscription billing. Use `--use-api-key` only for explicit API billing
- **Session resumability** — Plan MD checkboxes are the durable state. Restarting the script picks up from the first unchecked task. The report preserves entries from previous sessions and reconciles against the current plan

### Key Design Properties

- **No workflow pseudocode changes** — Solo behavior comes from `_ask_human` auto-yes and the Solo Mode instructions section
- **Sequential execution** — on task failure, the session stops (no skip-ahead)
- **No revert on stop** — uncommitted changes stay as-is for human review
- **Never pushes to main/master** — only pushes to the branch the human set up

---

## References

- [Claude Code Plugin Documentation](https://code.claude.com/docs/en/sub-agents)
- [Claude Agent Skills Best Practices](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices)
- [Claude 4 Prompt Engineering](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-4-best-practices)
- [xUnit Test Patterns](https://xunitpatterns.com/) - Four-Phase Test, SUT convention
- [Clean Code (Robert C. Martin)](https://www.oreilly.com/library/view/clean-code-a/9780136083238/) - SOLID, code smells
- [Test-Driven Development (Kent Beck)](https://www.oreilly.com/library/view/test-driven-development/0321146530/) - RED-GREEN-REFACTOR

---

*Built by [Alberto Prieto Löfkrantz](https://albertoprietolofkrantz.dev/)*
