# Strict at the edges, forgiving inside

## The top rule: under auto, nothing stops while work can move

In auto mode the session never ends a turn, waits or asks the human while any work can move. It stops only when pb
shows that nothing can go on: every unit left waits on the human (its approval, a decision, a `[HUMAN]` task), or a hard
hold stands with nothing independent left. Then it ends at one queue, `/pb-questions`, with nothing pushed.

One rule decides it, in one place: `shared-node/auto-route.mjs`, the one failure pattern every path composes. It is pure
(no git, no files): callers read the facts, and the pattern classifies the hold (`holdFrom`), weighs it with the loop
guard's verdict (`loopWhy`) and the stage's liveness (`stageSilentAt`), routes it (`autoDecide`), says whether a unit set
aside is taken up again (`retryLater`), and tells the hooks whether work can move (`workCanMove`, `autoTurnEnd`). Stages
and verbs never route a failure themselves: they name a stop code, which the table must know. Every hold a run can be in
has an automatic route:

- **Rerun.** pb stage fail clears the stop or the crash and the stage runs again. A stage runs again until `STALL_AFTER`
  (3) failed runs in a row made no progress; a failed run counts (`stopsCleared` in the ledger) unless its red suite
  fails fewer tests than any run before it. A cap stops loops, not work: every retry cap counts only tries with no
  progress (`stallAfter` in `shared-node/limits.mjs`). The stop of
  its last try is not cleared: the unit is set aside, pb offers no further attempt, and the gate refuses one.
- **Set aside.** `pb unit park` parks the unit, with nothing pushed, and the next independent unit goes on. What the run
  left uncommitted is put away under a rollback ref first. A unit that depends on one waiting on a decision is passed
  over, so the plan's next independent unit is found (`blocked` in `shared-node/plan.mjs`).
- **Wait.** Only the human moves the run on: their own stop, a guard that is off, or a ledger that does not read. The
  human's own uncommitted changes are never moved (H5), and never a reason to wait: setting a unit aside moves the run
  folder only. Files pb's own test runs wrote (`tree.written`) are pb's: parking and task end put them away.
- **Try pb's own failure again later.** A unit set aside for pb's own failure (a stop past its reruns, a crash, a dead
  workflow, a loop, a refusal) is taken up again on its own once no other work is left, with fresh reruns and a note in
  the task on what went wrong, up to `AUTO_RETRIES` (2) times (`retryLater`). Only then is it the human's.
- **Settle what nothing new can move.** In auto mode a unit set aside on a refusal, a line only the human types or a loop,
  whose retries brought nothing new (`retryCause` finds no cause), is settled by pb once no other work is left
  (`settlesItself` in `shared-node/parked-view.mjs`): `pb unit switch` ends its stuck run, moves its branch back to its
  green work (its ended tasks; what the run built past them is kept under a rollback ref), records its open tasks as
  skipped by pb, and names the open part as a decision pb made, so the unit publishes its green part as a draft whose body
  lists it. A unit with no green work cannot publish: pb records the open part as a doubt `pb status` lists (`settled`)
  and goes on past it. The human's one approval at the end reverses either. Outside auto the unit waits for the human.
- **Green code holds nothing up.** A unit set aside on a decision whose last task ended on a green suite, with nothing
  after, blocks none of its dependants: they stack on its branch, as on a unit waiting for its approval.

| Hold | Route |
|---|---|
| `step-failed`, `attempt-cap`, `check-failed`, `missing-artifact`, `commit-plan-unusable`, `commit-failed`, `tests-red`, a pb crash, a dead workflow | rerun, then set aside, then tried again later |
| `tests-not-built`, `blocked`, `pr-label-missing`, `config-cannot-run` | set aside |
| a gate waiting on the human (G:publish, its open notes from a unit's follow-up rework included, the config gate, any other), an answered gate waiting for the human's line | set aside |
| a refusal pb handed the human a line for, a finishing verb refused on this same state | set aside, then tried again later, then settled by pb in auto mode |
| the same step told on the same state `LOOP_LIMIT` (3) times by the Stop hook or `STATUS_LOOP_LIMIT` (6) by status, a state that keeps coming back in a cycle, or `CHAIN_CAP` (60) steps with no commit | set aside, then tried again later, then settled by pb in auto mode |
| `human-stopped`, the human's stop answer at a gate, the human's pause, `gate-off`, a ledger that does not read | wait |

`tests/js/auto-route.test.mjs` fails when a stop code or a hold has no route, and when the CLI or a stage script writes a
stop code the table does not know. `tests/js/failure-pattern-structure.test.mjs` fails when a stage, hook, verb or view
builds a hold, compares a retry, loop or liveness cap, or decides "work can move" outside the pattern.
`tests/js/failure-pattern.test.mjs` and `tests/js/failure-scenarios.test.mjs` test the pattern and every failure the chaos
nights and the audit threw at a run as unit tests, in milliseconds.

Three places hold the rule, whatever the cause:

- `pb status --action` names the route (`readRun(..., { auto: true })` in `shared-node/next-action.mjs`), with
  `nothingCanGoOn`.
- The Stop hook blocks every turn end while a route stands, fresh turn or not, and lets it end only when nothing can go
  on. Its loop guard (`shared-node/auto-loop.mjs`) notes the state each time it tells a step; the same state told
  `LOOP_LIMIT` times is a loop, which sets the unit aside; past that the turn ends, pb's own fault and never a question.
- The PreToolUse gate denies the main context's AskUserQuestion while work can move, naming pb's next step: the same
  `workCanMove` the Stop hook blocks on.

### What the audit closed (2026-12-13)

An independent read of the rule found the ways a night could still end with work left. Each is closed and tested in
`tests/js/never-stop-audit.test.mjs`, and `tests/js/failure-scenarios.test.mjs` has each as a unit test of the pattern:

- **A turn that ends on an API error** (a usage limit, an outage, a failed compaction) never reaches the Stop hook. The
  StopFailure hook keeps what ended it, and when a usage limit resets, in `run/stop-failure.json`. `pb human watch` is the
  supervisor for the night: it runs the session headless (`claude -p --resume <session> --permission-mode auto "go on"`),
  waits for a reset, backs off on an outage, stops on what only the human fixes (the account, the login), and ends when
  pb says nothing can go on. Rules in `shared-node/watch.mjs`.
- **A long stage under `claude -p`** was stopped 10 minutes after the last turn: claude -p waits for background work only
  that long by default and drops its result, and a stage runs 20 to 60 minutes. Every place pb starts claude headless (the
  watch, Solo, the smoke runs) sets `CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=0` (`shared-node/headless-env.mjs`), and a test
  finds any launcher that does not. A turn that ends while pb's own work runs in the background (a pb stage workflow, a
  shell running pb's CLI, read from the Stop hook's `background_tasks`) is a wait, so the Stop hook does not block it
  (`shared-node/background-wait.mjs`): blocking there would only burn Claude Code's cap of 8 blocks in a row. Other
  background work (a log tail, a monitor) may never end, so it never holds the run.
- **A stage workflow that dies** (a thrown error, a lost stop-runner) left its stage active for good, read as running.
  Its transcript folder is the heartbeat: silent for `STAGE_SILENT_MS` (30 minutes) is a dead stage
  (`shared-node/stage-liveness.mjs`), rerun like a crash. A stage verb called with words pb does not take is kept as a
  crash too.
- **A Workflow call that fails or is denied** before its run starts frees its start at once (`hooks/workflow-failed.mjs`,
  on PostToolUseFailure and PermissionDenied), instead of 120 seconds of silence; a denied pb step is handed back as one
  to retry. A stage start that passes the stage-order checks is allowed outright, so auto mode's classifier never denies
  it or falls back to a prompt.
- **AskUserQuestion** is denied exactly where the Stop hook blocks: both read `shared-node/auto-read.mjs`, which adds a
  unit open between tasks and the step after a publish. SessionStart says nobody answers in the auto permission mode too.
- **Plan stepping** goes past any number of units whose next task is a human's, queues each, and sends the session on
  after a publish the human kept local. A plan that does not read is named, never silence.
- **The Stop hook** never fails silently under auto: on its own error it blocks with the way back, at most 3 times in a row.
  A bug while reading a run is not an unreadable run: the session reads it again. Every hook has an explicit timeout.
- **The loop guard** ignores a crash's timestamp, counts status readings, cycles and long chains with no commit.
- **The route table's scan** covers every stage script (the plan-* and design-* stages T8 and T9 add included), the hooks
  and the mod, in every form a stage names a stop.

`tests/js/failure-scenarios.test.mjs` replays what the chaos nights threw at a run, one failure at a time, as unit tests
of the pattern and the parking rule: stages that crash, return nothing usable or run out of tries, dead workflows, a
flaky red suite, three units with a dependency, reviews that leave style points, real problems and problems that lose
work, a base merge that conflicts, two `[HUMAN]` units in a row, and a human who never answers. A night's promise (never
let end or ask while a step exists, everything buildable built, one queue at the end, nothing pushed) is the sum of
those steps, so no whole night runs through the CLI any more.

pb used to check every step from the inside, and a check that refused a step three times stopped the run for the human.
Each check was written for one case, so the next corner case tripped it, and a fix for one stop often caused the next:
about a third of the live stops of pb's own build (2026-12-01 to 2026-12-09) came from a check an earlier fix had added.

The rule now:

- **Five guarantees are hard.** pb checks them where work leaves the build: at the build's end, the task's end, and
  publish.
- **A check inside a step is feedback.** Its refusal goes to the step's next try. On the step's last try it is recorded
  as advice in the ledger and lets the step through.
- **A step that never settles is left for the build's end.** A test's RED or GREEN that ran out of tries is put away
  (`pb tdd skip`). The build's end builds every open test once more, and asks the human only then.
- **A stop is either the human's decision or pb unable to go on.** `DECISION_STOPS` and `CANNOT_GO_ON_STOPS` in
  `shared-node/stop-codes.mjs` hold every code, once.

### The human's pause, and a restart

The never-stop rule is the session's, never the human's. `pb human pause` is the human's clean stop: the stage already
running finishes, then nothing new starts. `pb status --action` says the run is paused (`paused`, with `nothingCanGoOn`),
the Stop hook lets the turn end, the gate refuses a stage start, and `pb human watch` ends with `paused`. The pause is a
hold whose route is the human (`paused` in `HOLD_ROUTES`), laid over every reading of the run by one rule,
`pausedOver` in `shared-node/auto-route.mjs`. `pb human resume`, or the human saying go on at the prompt
(`hooks/prompt-resume.mjs`; never the prompt `claude -p` sends), lifts it. Nothing is cleared or undone. Like every
`pb human` verb, the session cannot run it.

A stage's workflow runs inside the Claude Code process that started it. The SessionStart hook records each session's
latest process start (`.pairingbuddy/run/session-starts.json`, on startup or resume, never on compaction or /clear), and
a stage started before it died with the earlier process (`stageGhostAt`): it is dead at once and rerun as a dead
workflow is, with no 30 minutes of silence to wait. The 30-minute rule (`stageSilentAt`) stays for a hang inside a live
process. `tests/js/human-pause.test.mjs` tests both.

## The five guarantees

| # | Guarantee | Where pb checks it |
|---|---|---|
| H1 | Nothing is posted or published without the human's approval | the gate's write block (`gh api`, `curl` to the GitHub API, `gh issue/pr/release create`), G:publish, `pb publish`, held comments |
| H2 | Nothing private reaches a public repo | `refuseLeaks`, `refuseTextLeaks` (leak check), `refuseForeignRemote`, the repo boundary, allowed folders |
| H3 | The task ends only on a green full suite with real tests, its slow tier included (each runner's `full_env`): no placeholder, no run that ran no test, every task test present and passing. A step's commit runs the smaller step tier, whose record (`tests.checkpoint`) no end reads (`tests/js/slow-tier-guard.test.mjs`) | the build's end (`tdd recheck`, `rebuild`, mend of a red suite), the safety net's start (full suite, send-back), `pb task end` (`assertGreenRunStands`, `assertTaskFinished`), publish and the local close (`suiteMissing`, `staleFullSuite`), the green mark on a parked unit (`lastTaskGreen`). Every end reads one rule, `shared-node/full-suite.mjs`: no record, a failed one, a stale one or the step tier's is never green (`tests/js/full-suite-ends.test.mjs`). A human's keep-local answer closes the unit as kept, not done, and reads none |
| H4 | Real review findings are fixed or accepted by the human, never dropped | G:publish, where every queued decision is answered (`unsettledAnswers`, `questionsReason`, `draftUnfixedReason`); G:task-end asks outside auto, and under auto with a unit open queues them (`deferredAtGate`, `triageUnfixed`); `assertReviewSettled` |
| H5 | pb never commits, moves or deletes the human's own changes | `tree.at` (recorded at `pb run open`, never put away), `assertCleanTree` at task end |

## Inventory

Every check that could refuse a step or stop a run before this change. Class: **H** (one of the five guarantees),
**S** (safety of the human's work or of pb's own run), **F** (process inside a step). Live stops: the stops of pb's
own build each check caused, by the PR that fixed them.

### Guarantees and safety: kept

| Check | Protects | Class | Live stops | Now |
|---|---|---|---|---|
| gate write block on GitHub writes | H1 | H | — | kept |
| G:publish approval, held comment, `drafter_notes` never posted | H1 | H | #124 | kept |
| `pr-label-missing` | H1 (the draft the human approved) | H | — | kept, decision |
| rejected push (someone else pushed) | H1, H5 | H | #130 | kept, now `blocked` (decision) |
| leak check, foreign remote, repo boundary, allowed folders | H2 | H | — | kept |
| safety net's full suite at its start, send-back to the build | H3 | H | #131, #136, #138 | kept |
| `tdd recheck` at the build's end (reopen once) | H3 | H | #131 | kept, second red is `tests-red` (decision) |
| mend of a red suite (code, then tests) | H3 | H | #137, #146 | kept, still red is `tests-red` (decision) |
| tests not closed at the build's end (`rebuild` once) | H3 | H | #146 | kept, second time is `tests-not-built` (decision) |
| a pass that ran no test (`ranNoTest`) | H3 | H | #144 | kept, as the step's feedback |
| `assertGreenRunStands`, `assertTaskFinished`, `suiteMissing` | H3 | H | #120, #121 | kept |
| `assertRowsKept` (a test with evidence dropped from the list) | H3 | H | — | kept |
| G:task-end on unfixed real findings, `assertReviewSettled` | H4 | H | #149, Task 116 2026-12-13 | kept outside auto; under auto with a unit open the findings wait on the unit's questions and G:publish decides them (see "Waiting on the human never stops the work") |
| G:task-end on refactoring steps left undone | H4 | H | — | the step is left as is; outside auto the task's end asks, under auto it is queued |
| a finding that loses the human's work or data is never demoted (`losesWork`) | H4, H5 | H | — | new: blocking and high whatever its rule and severity, ranked first |
| `tree.at`, whose dirty file | H5 | H | — | one rule: pb's own leftovers put away, the human's never touched nor refused on |
| protected branch, commit signing (`commit-failed`) | S | S | — | kept, cannot go on |
| `gate-off`, `pb-crash`, ledger hand edit, changed config (waits on the human) | S | S | — | kept |
| `config-cannot-run` | S (the test config cannot run the tests) | S | — | kept, cannot go on |
| `missing-artifact`, `commit-plan-unusable` | S | S | — | kept, cannot go on |
| `relay-unread` | S (pb never got an answer) | S | #136, #138 | folded into `step-failed`, rerun |
| `attempt-cap` | S (cost) | S | — | kept for `pb publish` only (no stage writes it); the `agent-budget` stop is gone: no count of agents stops a stage |
| a runner pb cannot start (`check-failed`) | S | S | #142 | kept, cannot go on |
| `human-stopped` | the human's own stop | S | — | kept, decision |
| a step that names the same blocker twice | the human's word | S | #123 | kept, now `blocked` (decision) |

### Process inside a step: demoted or removed

| Check | Added for | Class | Live stops it caused | Now |
|---|---|---|---|---|
| shared test files a step changed: their dependents must pass (`requireSharedTestsPass`, `dependentTestFiles`) | #137 | F | #142, #148 | removed: the full suite at the safety net's start judges, and the build mends |
| production code a step changed: its dependents must pass (`codeDependentTestFiles`) | #139 | F | #142 | removed (same) |
| a rewritten test file runs whole (older tests in it) | #139 | F | #148 | removed (same) |
| a new test file must pass the tests that list its folder (`enumeratingTests`) | #146 | F | — | removed: the full suite finds it, the test side of the mend lists it |
| suite wrappers skipped or read for nested failures | #147, #148 | F | #148 | removed with the checks above |
| pb's own call of a runner (several files, `judgedCheckRuns`) | #142 | F | #142 | removed with the checks above |
| a change no step listed refuses every step (`assertNoUnlistedChange`) | #140 | F | #143 | removed: pb puts it away (rollback ref, `leftovers`) |
| a change no step listed stops the stage at its end (`uncommitted`) | #140 | F | #143 | removed: put away at the end |
| a change no step listed stops the recheck | #143 | F | — | removed: put away first |
| a test that passes before any code stops the run (`red-passes`) | — | F | — | removed: refused once with the evidence, then kept as a regression guard the task's end names |
| a runner that names no test stops the run (`runner-names-no-test`) | #145 | F | — | removed: its failing exit stands as RED, with advice |
| pb's call of one test fails while its file names it (`check-failed`) | #142, #144 | F | #144 | removed: the file's run judges the step |
| a RED that also changed another test of the task (`assertOwnTestOnly`) | #148 | F | #148 | removed: the RED principle (a test exists and fails for the right reason) |
| a row already in its file (`assertRowsNew`) | — | F | — | removed: who wrote a test and when does not matter |
| a row spelled another way than its file (`assertNamesAsDeclared`) | #135 | F | — | advice |
| an older test the scenarios name has no row (`assertExistingRows`, `olderTestsProblem`) | #148 | F | #271 | removed: RED's ran-no-test check judges the name |
| scenarios bookkeeping: a handed failing test uncovered, a final check as a case, the handed-on hash, the cycle recount, a dropped finished row | — | F | — | removed: pb cuts, reads its own record, or the full suite judges |
| the suite-shrink regex over the tidy-up list | #262 | F | #262, #293 | removed: only the task text and the human's cuts excuse a smaller suite |
| a cut test still in its file, at placeholders | — | F | — | advice (taking out a cut test keeps it as its own check) |
| a step broke an earlier test of the task (`requireEarlierTestsPass`) | #131 | F | #133 | advice: the build's end rechecks every closed test |
| a RED or GREEN refused past its tries (`step-failed`) | — | F | #122, #125, #131, #142, #143, #144, #148 | routed: `pb tdd skip`, the build's end builds it once more |
| a GREEN sent back to RED twice | #122 | F | #125 | routed: `pb tdd skip` |
| a refactoring task's step refused past its tries | — | F | — | left as is; queued for G:publish under auto, asked at G:task-end otherwise (H4) |
| a mend whose tries ran out | #137 | F | — | goes back to the build's finish, which hands the next way its turn |
| a RED that changed nothing | — | F | #146, a shared suite failing rightly | removed: a test that already fails for the right reason is RED with no edit; a test still at its placeholder fails for the wrong reason |
| a RED not failing, a GREEN not passing, failing for the wrong reason | — | F | — | kept as the step's own definition: feedback to the next try |
| a commit on the branch that no task recorded refuses `pb publish` (`unrecordedCommits`) | — | F | 18 h at T11w's publish | removed: listed as `outsideTasks`; the full suite on HEAD, the leak scan and G:publish already cover it |
| a review fix nothing could judge stops the stage (`step-failed`: no course-checker verdict, a checkpoint refused for no stated cause, no lint verdict, a checkpoint pb never answered) | — | F | T8a safety net, 2026-12-12 | routed: the checker is asked once more of a fresh agent; then the fix is set aside with `pb rollback --unjudged` and the group is tried again, up to the cap; its findings left as is go to G:task-end (H4) |
| a rollback pb refuses stops the stage (`step-failed`) | — | F | — | removed: that group's findings are left as is for G:task-end, with the reason in the stage's lessons, and the next group runs |
| a command the runner ran again after "still running" counted as a second command | — | F | T8a safety net, 2026-12-12 (an empty call, read as nothing usable) | removed: the same words waited on again are one command (`commandAnswers`), and a call is never resumed past its end |

## The unit end

The same rule holds from the publish run on. A publish run nothing runs in (its draft done, approved or not) is where a
unit waits to go out, and it gives way whenever the unit needs more. `shared-node/unit-end.mjs` names the one way on from
each state, `pb status --action` reads it before any gate or publish, and it never names a verb that would refuse (T11w,
2026-12-10 to 2026-12-12).

| Check or refusal | Protects | Class | Live stops | Now |
|---|---|---|---|---|
| `pb publish`: approval, leak check, foreign remote, rejected push | H1, H2 | H | — | kept |
| `pb publish`: a green full suite at HEAD (`staleFullSuite`) | H3 | H | 2026-12-12 | kept; a red suite at HEAD is a task: `pb plan next` adds `Mend <k> in <unit>` with what failed, ends the publish run and names the task |
| `pb publish`: a suite stopped at its runner's limit | H3 | H | 2026-12-12 (540s) | kept as a decision: status names the limit and the `pb config propose` line; the default limit is now 30 minutes, since suites run as jobs |
| `pb publish`: no suite at HEAD | H3 | H | — | kept: sent back once to the draft stage, which runs it |
| `pb publish`: blocking findings open, auto approval without a lens record, by hand, over hand-resolved files or a failing lint | H4 | H | — | kept, decision |
| `pb publish`: an answer the session has not settled (`unsettledAnswers`) | H4 (the human's word) | H | 2026-12-12 | new: refuses; status names `pb plan next`, which lists the answers |
| `pb publish`: the human's own uncommitted files (`dirtyTree`) | H5 | H | — | kept, decision |
| `pb publish`: plan tasks with no record, unticked tasks | H3 | F | 2026-12-12 | routed: an agent task is run (plan next ends the idle publish run); a `[HUMAN]` task is the human's, and status says so with no verb |
| `pb publish`: a base that moved (`assertBaseCurrent`) | — | F | 2026-12-11 | routed: status names `pb unit status` from the local tracking ref, which brings the base in when nothing stands in the way and runs the suite |
| `pb publish`: an approval HEAD moved past | H1 | H | 2026-12-12 | routed: status names `pb gate eval`, which asks again; the doubts the approval was given over come back as open questions |
| `pb publish`: a commit no task recorded | — | F | 18 h at T11w | removed (#157): listed as `outsideTasks` |
| `pb question settle` while a run is open | — | F | 2026-12-12 | narrowed: refused only while a task's run is open; an idle publish run takes it |
| `pb plan next` hid the answers while any run was open | — | F | 2026-12-12 | narrowed: an idle publish run shows them |
| at most 3 rework tasks per unit (`REWORKS_PER_UNIT`) | — | F | (T11w had 3) | removed: each rework task is the human's own answer |
| approving G:publish cleared every question, answered ones too | — | F | 2026-12-12 (a Rework answer lost) | narrowed: an answered, unsettled question stays |
| G:publish waited for with the plan's next units untouched | H1 | H | overnight, 2026-12-12 | routed: the unit is parked (nothing pushed) and the plan goes on; see "Waiting on the human never stops the work" |
| past `pr.stack_depth` on a parked chain | — | F | — | narrowed: a heads-up, not a stop; a cap of 0 still turns stacking off |
| a suite verb run in the caller's process (`pb unit status`, `pb unit rebase`) | S | S | 2026-12-11 (killed twice) | routed: every verb that reaches a suite runs as a job (a test finds them all); a caller cut off by SIGTERM or SIGHUP leaves the job running |
| a cut-off call ending its suite job with it (the job a descendant of the caller; EPERM on the runner's group) | S | S | 2026-12-12 (pb's own `pb test --full`) | removed: the job starts through a launcher that exits at once, so it is no descendant of the call; a group macOS will not signal counts as gone |
| pb's job settings reaching the project's tests (`PB_JOB_DONE`) | S | S | 2026-12-12 | removed: a job takes its settings out of the environment, and no project command gets pb's private settings (`shared-node/child-env.mjs`) |
| the status loop on a refused publish | — | F | 18 h at T11w | removed (#157): status names the refusal and its route |
| a base merge or restack that conflicts is aborted and handed to the session to merge by hand | — | F | 2026-12-12 (T11w, and every restack of a parked child) | routed: pb merges with the conflicts marked, commits that on the local branch (nothing pushed) and records `unit.mergeConflicts`; `pb plan next` puts `Mend <k> in <unit>: resolve the conflicts ...` first among the unit's tasks; after 2 such tasks the conflicts are the human's decision, and the unit is parked like any other so the build goes on |
| `pb publish` with conflict markers left from a base merge | H3 | H | — | new: refuses; status names the task that resolves them |

`tests/js/step-scenarios.test.mjs` tests each of these as a unit of the rule that routes it (the `soak:` cases of the unit end).

## Waiting on the human never stops the work

A guarantee says what may not happen without the human; it never says the work waits for them. pb waits on the human
in four places, and none of them stops the run while other work can go on (overnight build, 2026-12-12: the build sat
at G:publish all night with the plan's next units untouched).

| Where pb waits on the human | Protects | Now |
|---|---|---|
| G:publish: the approval to push and open the pull request | H1 | parked: the unit's run folder moves to `.pairingbuddy/parked/<id>/`, its branch stays, nothing is pushed; pb goes on with the plan's next unit |
| a decision at a gate inside the unit (G:task-end on unfixed findings, a failed final check, an undone refactoring step, coverage gaps, an uncovered lens, a decide finding, a high finding past the refuter cap; G:scenarios and G:scope the same) | H4 | never waits under auto with a unit open: queued on the unit's questions, the gate passes, the next task goes on; G:publish asks them all |
| a gate question that still asks (G:type unsure, a human stop) | H4 | parked as a decision when the next unit does not depend on the unit; else the run waits |
| a stop pb cannot go on from | S | parked as a decision when the next unit does not depend on the unit; else the run waits |
| a `[HUMAN]` task next in the unit | the plan | parked when the next unit does not depend on the unit; else the run waits |

**Decisions inside a unit queue (Task 116, 2026-12-13).** The night of 2026-12-12 stopped at the first task: its review
left three findings no fix answered, all test style or a repeat of a fixed one, G:task-end asked, and the session asked
the human and waited. Guarantee 4 says a real finding is fixed or accepted by the human; it does not say when, and the
moment that matters is before the pull request goes out. So under auto with a unit open a continue gate (G:scenarios,
G:task-end) and G:scope never ask: `deferredAtGate` in `shared-node/gates.mjs` sets each decision aside on the unit's
questions and the gate passes. Only pb itself being stuck still stops (`askingHold`: a stop as `holdFrom` classifies it, or a changed
config, a record it cannot read). G:publish refuses while any question is open or any answer is unsettled, and its
approval with open questions shown is the human accepting them as they are.

- **Triage** (`triageUnfixed`): a finding the human decides is one that can lose work, a behaviour risk (`kind: risk`)
  or high severity; one that repeats a finding a kept fix answered (same file, most title words shared) and any other
  local quality point (a name, a comment, a brittle test) is accepted with a note in `unit.json` `acceptedFindings`.
  G:publish and `/pb-questions` list those, so nothing is hidden; nothing about them is asked.
- **Loss of work**: a finding that can lose the human's work is queued already answered "Rework" by pb (`answeredBy:
  pb`), so the next task boundary turns it into a rework task with no human; pb does this once per finding (its gist is
  kept in `autoReworked`), and the same finding left again waits for the human.
- **Reworks born of a review end by the one stall rule**: a task opened from the findings the task before it left (pb's
  own rework answer, or a task the session opened with no plan while the last task's review left findings and the human
  said nothing since) is born of a review. The reworks in a row are tries of one series: each is what its review left, and
  the row goes on while that gets fewer (`shared-node/rework-cap.mjs`). G:task-end of the rework whose review stalls the
  row sets what that review left down as open notes on the unit (queue entries of kind `note`, one line each: what and where),
  never as questions a rework could settle; `pb run open` refuses a task born of its review, and `pb question settle
  --rework` of pb's own answer once the row stalled settles it as a note. G:publish never passes on its own over open notes: it
  lists them, and the unit waits there for the human (a gate, so set aside), who can still ask for another rework. Live
  case: one unit went from Rework 3e to 3j over a day, each opened from the last one's review, until the human capped it
  by hand.
- **The session**: the coding skill sends a `needs-human` gate through `pb status --action`, which parks the unit when
  other work can go on; it says to ask with AskUserQuestion only when nothing else can go on.

The rule is pure (`shared-node/parking.mjs`); `shared-node/park-route.mjs` reads the run, the parked store, the plan and
git for it, and `pb status --action` and the Stop hook say what it decides:

- **Park** (`pb unit park`): the open unit waits on the human, and other work can go on: the plan's next unit, a parked
  unit the human answered, or one that needs work. With units already parked, a waiting unit joins them, so everything
  for the human is in one queue. The human's dirty files never hold it up: pb leaves them as they are.
- **Stack locally**: the next unit that depends on a unit parked for its approval branches from that unit's local
  branch (`stackedOn.local`), since the parent is finished and only waits to go out. A unit parked unfinished (a
  decision, a `[HUMAN]` task) is not built on: its dependants wait. Parked links count toward `pr.stack_depth`; past the
  cap a parked chain still stacks, with a heads-up, and a cap of 0 still turns stacking off.
- **The human's queue**: `/pb-questions` asks about each parked unit first, oldest first, and the pane and the band count
  them, with a run open or not. The answers go through `pb human parked`: publish, keep it local, or words that rework the
  unit; approve, redo or stop for a gate; go on for a stop. The human can type each answer too, as
  `pb human parked <id> <answer>`, while another unit builds; the answer lands on the parked unit only. An approval binds to what the question showed, taken when the
  unit was parked, and stands only while the unit's HEAD, body, title, labels and target still match.
- **Take up** (`pb unit switch <id>`), only at a task boundary, never inside a running task: an approved unit whose parent
  is out (parents first; a child never publishes before its parent, and `pb publish` refuses a locally stacked unit), then
  a parked unit that needs work (an answer to act on, a task added to it, a parent whose branch moved, which `pb unit
  status` restacks it onto), then a unit set aside or a decision the human answered. An open unit whose own approval is in
  publishes first. Publishing a parent moves its children onto its pull request. Taking a unit up again keeps its place
  in the queue.
- **Wait**: only when every unit left waits on the human and nothing in the plan can go on without them. Then status says
  how many units wait and on what, tells the session to point the human at `/pb-questions`, and the Stop hook lets it end
  the turn.

`tests/js/step-scenarios.test.mjs` tests the night as units of the parking, stacking and review rules: three stacked units
built with no human, each parked at G:publish with nothing pushed; then all three approved and published parents first; then
a rework of the first, which restacks the other two; a rework that conflicts with the second, which a task in the second
resolves; and Task 116's reviews that leave a style point, a real problem and a loss-of-work problem, which end the task
with the last two queued and pb's own rework of the loss-of-work problem run once.

## Counts

| Class | Checks | Kept | Now feedback, advice or a route | Removed |
|---|---|---|---|---|
| H | 16 | 16: five stop as a decision for the human, the rest refuse or ask at a gate | — | — |
| S | 9 | 9: two are the human's decision, the rest pb unable to go on | — | — |
| F | 29 | 0 stop the run | 15 | 14 |

## How it is tested

- **One step-failure pattern** (`shared-node/step-recovery.mjs`): a stage reads pb's answer to each step, and pb's
  checkpoint routes each refused try, only through it; `tests/js/step-recovery-structure.test.mjs` fails when a stage
  reads pb's answer or names a stop on its own. **`tests/js/step-scenarios.test.mjs`** is every live stop the soak test
  and the stop-family matrices replayed through whole stages (now retired), as a unit test of the rule that routes it:
  each must end done, or at a decision for the human; never at a stop of pb's own process. pb's own refusal of each
  mistake is tested once per rule at the CLI.
- **`tests/js/recovery-matrix.test.mjs`** runs every stop that can still happen with edits in the tree, then
  `pb stage fail`, then a good attempt, which must finish clean.
- **`tests/js/real-runners-self-check.test.mjs`** runs this repo's real runners in the forms pb calls them.
