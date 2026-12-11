# Strict at the edges, forgiving inside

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

## The five guarantees

| # | Guarantee | Where pb checks it |
|---|---|---|
| H1 | Nothing is posted or published without the human's approval | the gate's write block (`gh api`, `curl` to the GitHub API, `gh issue/pr/release create`), G:publish, `pb publish`, held comments |
| H2 | Nothing private reaches a public repo | `refuseLeaks`, `refuseTextLeaks` (leak check), `refuseForeignRemote`, the repo boundary, allowed folders |
| H3 | The task ends only on a green full suite with real tests: no placeholder, no run that ran no test, every task test present and passing | the build's end (`tdd recheck`, `rebuild`, mend of a red suite), the safety net's start (full suite, send-back), `pb task end` (`assertGreenRunStands`, `assertTaskFinished`), publish (`suiteMissing`) |
| H4 | Real review findings are fixed or accepted by the human, never dropped | G:task-end (`runUnfixedFindings`, undone refactoring steps), `assertReviewSettled`, G:publish (`draftUnfixedReason`) |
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
| G:task-end on unfixed real findings, `assertReviewSettled` | H4 | H | #149 | kept |
| G:task-end on refactoring steps left undone | H4 | H | — | new: the step is left as is, the task's end asks |
| a finding that loses the human's work or data is never demoted (`losesWork`) | H4, H5 | H | — | new: blocking and high whatever its rule and severity, ranked first |
| `tree.at`, `assertCleanTree` | H5 | H | — | kept |
| protected branch, commit signing (`commit-failed`) | S | S | — | kept, cannot go on |
| `gate-off`, `pb-crash`, ledger hand edit, changed config (waits on the human) | S | S | — | kept |
| `no-selector-template` | S (pb cannot run one test) | S | — | kept, cannot go on |
| `missing-artifact`, `commit-plan-unusable` | S | S | — | kept, cannot go on |
| `relay-unread` | S (pb never got an answer) | S | #136, #138 | kept, cannot go on |
| `agent-budget`, `attempt-cap` | S (cost) | S | — | kept, cannot go on |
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
| a RED that also changed another test of the task (`assertOwnTestOnly`) | #148 | F | #148 | advice |
| a row already in its file (`assertRowsNew`) | — | F | — | advice |
| a row spelled another way than its file (`assertNamesAsDeclared`) | #135 | F | — | advice |
| an older test the scenarios name has no row (`assertExistingRows`) | #148 | F | — | advice |
| a cut test still in its file, at placeholders | — | F | — | advice (taking out a cut test keeps it as its own check) |
| a step broke an earlier test of the task (`requireEarlierTestsPass`) | #131 | F | #133 | advice: the build's end rechecks every closed test |
| a RED or GREEN refused past its tries (`step-failed`) | — | F | #122, #125, #131, #142, #143, #144, #148 | routed: `pb tdd skip`, the build's end builds it once more |
| a GREEN sent back to RED twice | #122 | F | #125 | routed: `pb tdd skip` |
| a refactoring task's step refused past its tries | — | F | — | left as is; G:task-end asks (H4) |
| a mend whose tries ran out | #137 | F | — | goes back to the build's finish, which hands the next way its turn |
| a RED that changed nothing | — | F | #146 | kept as the step's own definition, and stands when the test is already written in its file |
| a RED not failing, a GREEN not passing, failing for the wrong reason | — | F | — | kept as the step's own definition: feedback to the next try |
| a commit on the branch that no task recorded refuses `pb publish` (`unrecordedCommits`) | — | F | 18 h at T11w's publish | removed: listed as `outsideTasks`; the full suite on HEAD, the leak scan and G:publish already cover it |

## Counts

| Class | Checks | Kept | Now feedback, advice or a route | Removed |
|---|---|---|---|---|
| H | 16 | 16: five stop as a decision for the human, the rest refuse or ask at a gate | — | — |
| S | 9 | 9: two are the human's decision, the rest pb unable to go on | — | — |
| F | 25 | 0 stop the run | 12 | 13 |

## How it is tested

- **`tests/js/soak.test.mjs`** runs whole tasks with stand-in agents that make real agents' mistakes, against the real CLI
  and the built stages, stage after stage through the gate. It covers new features, bug fixes, reworks and refactoring.
  Each case must end done and correct, or at a decision for the human; never at a stop of pb's own process. The cases
  replay the live stops above.
- **`tests/js/recovery-matrix.test.mjs`** runs every stop that can still happen with edits in the tree, then
  `pb stage fail`, then a good attempt, which must finish clean.
- **`tests/js/real-runners-self-check.test.mjs`** runs this repo's real runners in the forms pb calls them.
