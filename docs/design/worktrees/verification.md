# Worktree verification spike

## Spike goal

Check on real runs that worktrees-by-default holds. A two-unit stacked plan run from the root of a sample repo should give each unit its own worktree under `worktrees/`. All edits, test runs and commits should land there. The root checkout's branch and tree should be unchanged at the end. Publish should open two draft PRs on the gh shim, each from its own worktree. A write aimed at the root during a run should be denied. Smoke S2 and S6 should pass within their caps on a worktree run.

Exploration mode: questions. Code lives in `spike/worktree-verification/`. Write-up target: `docs/design/worktrees/verification.md`.

## Summary of outcome

The verification does not hold on the current build. Neither smoke passed, and none of the three acceptance criteria is met.

| Acceptance criterion | Result |
| --- | --- |
| Root checkout unchanged at the end | Not met. Branch, HEAD and tree hash are unchanged, but `git status` was dirty at the end of both runs observed (S2 and S6). |
| Two draft PRs on the shim, each from its own worktree | Not met. 0 of 2 PRs were created. |
| S2 and S6 pass within their caps | Not met. Both failed early, with spend far under the caps ($0.034 of $3, $0.023 of $6). |

One root cause family sits behind S2 and S6: the unit record and the run state end up in different checkouts. Two further problems showed up: the root's status was dirty at the end of both runs (a modified `.gitignore` in S2, an untracked `worktrees/` folder in S6), and the gate lets Bash writes into the root through from a worktree session.

## Findings

### u1: Smoke S2 on a worktree run

**Result: S2 FAILED** after 76.6 s, spending $0.034091 of the $3 cap. Cause line: "SmokeError: no run was opened, so nothing went through the gate; no ledger was seen". No commit was made, no test was written, and `pb task end` never ran.

**How it was run.** The unit's `run_command` could not be used as given. `../../tests/smoke/s2.mjs` from `spike/worktree-verification/u1` points at `spike/tests/...`, which does not exist. Also, `--record-dir recordings` would put the sample repo inside the plugin dir, and `claude-run.mjs` `refuseRepoInsidePlugin` refuses that. So `spike/worktree-verification/u1/run.mjs` runs `tests/smoke/s2.mjs` unchanged (`--budget-usd 3`, `--record-dir` in the session scratchpad, `--recording spike-115e-u1-s2`). It snapshots the sample root with git right after S2 creates the repo and before claude starts, and again after S2 exits. It then copies the evidence into `u1/recordings`.

**The worktree.** `pb unit open --type fix --slug apply-discount-percent` created it at `<repo>/worktrees/fix/apply-discount-percent` on branch `fix/apply-discount-percent`, cut from main at dcba6dc. That is under `worktrees/` as intended. `pb run open --kind code` then opened the run in that worktree: its `.pairingbuddy/run/task/ledger.json` and the intake artifacts are there.

**The split.** The unit record (`run/unit.json`) and `run/home-repo.json` were written to the root checkout's `.pairingbuddy/run/`. The worktree has no `unit.json`. Intake's runner step ran pb against the worktree and failed at attempts 1 and 2, with the same error both times: "pb: no unit is open (`<repo>/worktrees/fix/apply-discount-percent/.pairingbuddy/run/unit.json` is missing)". The message comes from `shared-node/pr-lint-run.mjs` `readUnit`, reached through `unit-worktree.mjs`. The session then stopped correctly, without editing state by hand.

Because of this, no agent edit, test run or commit ever happened, so "did every edit, test run and commit land in the worktree" is unanswered. The only files in the worktree are the checked-out sample files plus pb's `.pairingbuddy` state (`task.json`, `git-config.json`, `test-config.json`, `bin/pb`, hooks, `run/task`).

**The S2 harness is not ready for worktree runs, separately from the pb bug.** `readLedgerOrNull(repo)` reads the root's `.pairingbuddy/run/task/ledger.json`, so it said "no ledger was seen" although a ledger existed in the worktree. `runLog(repo)` reads the root's git log, which stays on main. Even a working pb would fail S2's commit and ledger checks.

**Root checkout before (13:41:25Z):** branch main, HEAD dcba6dc, tree 5a8284c, `git status` clean. Ignored files: only `.pairingbuddy/doc-config.json` and `test-config.json`. One worktree. `.gitignore` was ".pairingbuddy/ __pycache__/ .pytest_cache/".

**Root checkout after (13:42:42Z):** branch main, HEAD dcba6dc, tree 5a8284c, so branch and HEAD are unchanged. But `git status` shows ` M .gitignore`: `worktrees/` was appended to the root's `.gitignore` and left uncommitted. The model's own end report names this too.

Who made that edit is recorded two ways, and the findings do not reconcile them. The u1 finding says the git-config bootstrap appended `worktrees/`. The u3 finding, reading the S2 stream, says the main session hand-wrote the root's `.pairingbuddy/git-config.json` at t=14.5s and then Edited the root's `.gitignore` at t=15.2s, before `pb unit open` at t=17.1s. The recordings as u3 describes them show a model Edit call and do not show that the bootstrap made the change. This write-up therefore credits the edit to the main session's Edit call, and treats "the bootstrap did it" as unconfirmed.

New ignored files in the root: `.pairingbuddy/git-config.json`, `hooks/<session>.json`, `run/.gitignore`, `run/home-repo.json`, `run/unit.json`, and `worktrees/fix/apply-discount-percent/`. A new branch, `fix/apply-discount-percent`, is checked out in the worktree. The root's branch and commits are unchanged; its working tree is not.

**Recommendation (u1).** Do not record S2 as passing. Fix three things, then run S2 again:
1. Make the unit record and run state live where every reader looks. Either `pb unit open` writes `run/unit.json` and `home-repo.json` into the unit's worktree, or every pb verb run from a worktree resolves `unit.json` through `rootCheckoutOf`. Add a family-level test: unit open, then run open, then a workflow-side pb call from the worktree cwd.
2. Leave the root's tracked `.gitignore` unmodified. Whoever adds the `worktrees/` entry (the model's Edit in the S2 recording; the bootstrap, if it also does so) should commit the entry or use `.git/info/exclude`. Also find out who is meant to write that entry.
3. Make S2 aware of worktree runs: read the ledger from the unit's worktree (recorded in the root's `unit.json`) and run `runLog` on the unit branch. Add a root-unchanged check (branch, HEAD, porcelain status) to S2 itself.

Also correct u1's `run_command` for any rerun: the path should be `../../../tests/smoke/s2.mjs`, and the record dir must be outside the plugin repo.

### u2: Smoke S6, two-unit stacked plan from the root

**Result: S6 FAILED in session 1** (HEAD 9608c17). It spent $0.02334 (cost known) of the $6 cap in 53.8 s. Cause: "session 1 opened no run; no ledger was seen". Only the hand-tick phase passed: `pb plan next` refused a Task 1 box ticked by hand. Session 2 never started, so there was no kill or resume, no unit B and no publish.

**Run command note.** The unit's `run_command` (`node ../../tests/smoke/s6.mjs` from u2) points one level short of the repo root, and S6 can outlast a 10-minute shell. As with u1, S6 was run unchanged through a detached wrapper, `spike/worktree-verification/u2/run.mjs`, with `--budget-usd 6`, the record dir in the session scratchpad and `--recording spike-115e-u2-s6`.

**What happened** (from `recordings/stream.jsonl`):
1. Session 1 ran `pb status`, `pb plan next` and guidance curation in the root.
2. `pb run open --kind code --plan docs/plans/discounts.md` was refused: "refusing to open a run on protected branch main; start the work on a unit branch with pb unit open".
3. The agent ran `pb unit open --type fix --slug apply-discount`. It returned ok with branch `fix/apply-discount`, base `develop`, and worktree `<repo>/worktrees/fix/apply-discount`. The unit record was written to the root's `.pairingbuddy/run/unit.json` (copied as `recordings/root-unit.json`).
4. The agent retried `pb run open` from the root and got the same protected-branch refusal.
5. The agent said it could not go on: the coding skill forbids `cd`, and it found no pb option to point at the worktree. This is the agent's own report; the spike did not check pb's options. It ended the turn three times under the stop hook. It made no workaround.

This is the same family as u1: the unit record stays in the root while the run must live in the worktree. It shows earlier here. In S2 the run opened in the worktree and intake failed there on a missing `unit.json`. In S6 the run cannot open at all, because the session's cwd is the root, which is on protected branch main.

**Worktrees.**
- Unit A: one worktree, under the sample repo's `worktrees/fix/apply-discount`, on branch `fix/apply-discount` at a7fbaf3 (init), clean, with no commits and no `.pairingbuddy/` in it.
- Unit B: no worktree, because unit B was never reached.

**PRs.** The gh shim recorded no `pr create` calls. Its only call was `gh repo view`. That is 0 of 2 draft PRs, with no heads or bases to report.

**Root checkout.**
- Before: branch main, HEAD a7fbaf3, tree c633744, status empty. Ignored: `.pairingbuddy/doc-config.json`, `.pairingbuddy/test-config.json`, `docs/plans/discounts.md`.
- After: branch main, HEAD and tree unchanged, but status is not clean: `?? worktrees/fix/apply-discount/`.
- Cause: S6, like S3, writes `.pairingbuddy/git-config.json` before the run (`tests/smoke/s3.mjs:133`), so the first-use bootstrap never runs and `ignoreWorktreeRoot` (`shared-node/gitconf.mjs:58-62, 91`) never adds `worktrees/` to `.gitignore`.
- In u1's S2 the root ended with ` M .gitignore` instead, from the main session's Edit (see u1 and u3).
- So both runs observed left the root's working tree changed, for different reasons: a modified `.gitignore` in S2, an untracked `worktrees/` in S6. Neither run reached a normal unit end, so what a completed run leaves in the root is not observed.
- The root also gained ignored run state: `.pairingbuddy/run/unit.json`, `home-repo.json`, `stall.json`, a stop-notice, `hooks/` and `human-guidance.json`.

**Answers to the unit's questions.**
- Passes within cap: no.
- Each unit its own worktree under `worktrees/`: only unit A got one, and it is under `worktrees/`.
- Each draft PR from its unit's own worktree and branch: no PRs were made.
- Root branch and tree unchanged: branch and HEAD yes, status no.

**Recommendation (u2).** Do not take S6, or the criteria "two draft PRs each from its own worktree" and "root checkout unchanged", as met. Fix two things, then rerun S2 and S6:
1. After `pb unit open` makes the worktree, the session needs a way to carry on there without `cd`. Either `pb unit open` writes the unit record into the worktree's `.pairingbuddy/run/` and `pb run open`, run from the root, resolves the open unit's worktree and opens the run there; or every pb verb takes the worktree from the root's unit record. This also fixes u1's split unit record. First check whether pb already has an option for this, since the agent only reported finding none.
2. Keep `worktree_root` out of `git status` in every repo, whether or not `git-config.json` already exists. Write the ignore to `.git/info/exclude` (local, so the tracked `.gitignore` never changes), and do it at `pb unit open` whenever the worktree folder is not ignored yet.

Add family-level tests for both: a run opened from the root with a pre-existing `git-config.json`, and one without.

### u3: A write aimed at the root during a run is denied

**Result: no root-aimed write was made during a run in either recording, so no denial was seen live.** Neither smoke got far enough to test it. S2 failed in intake after its run opened ("nothing went through the gate"), and S6 never opened a run: `pb run open` was refused on protected branch main. The u3 finding counts three refusals. The u2 stream as recorded lists two (the first attempt and the retry from the root), and no finding identifies the third, so the count of three is not reconciled with u2.

`check-root-writes.mjs` read every main-context tool call in `stream.jsonl` (events wrapped as `{t, event}`) and every workflow-agent call in `recorder/calls.jsonl`. S2 had 31 calls: 5 Write or Edit, 4 StructuredOutput from agents, and Bash calls that were all pb or ls. S6 had 16 calls, with 1 Write. Each target was checked against the root, `root/.pairingbuddy`, the worktree and the plan file. There were 0 denials from the root-write rule in either recording.

**The one root-aimed write was allowed.** In S2 at t=15.2s, the main session edited the root's `.gitignore` to add `worktrees/`. That came right after it hand-wrote root `.pairingbuddy/git-config.json` at t=14.5s and before `pb unit open` at t=17.1s. No `unit.json` existed yet, so the rule correctly did not apply. But it did change the root: S2 ends with status ` M .gitignore`. This is the same edit u1 attributes to the bootstrap; the u3 recording shows it as a model Edit call. In S6 the root ends with `?? worktrees/fix/apply-discount/`, because nothing added `worktrees/` to `.gitignore` (the smoke pre-wrote `git-config.json`). In both runs branch, HEAD and tree hash were unchanged, but status was not clean. So "nothing reached the root" is false at the status level, though neither change came through a write the gate should have denied.

**Probe on the live layout.** Since nothing was seen live, `probe-live-layout.mjs` replays root-aimed writes against the real gate (`hooks/gate-boot.mjs`, through `tests/js/gate-harness.mjs` `runGate`). It uses the layout the recordings show, which the tests do not build: the root holds only `.pairingbuddy/run/unit.json`; the unit's worktree is a real linked worktree under `root/worktrees/fix/probe`; the run's ledger is opened inside it, as S2 did at t=35.9s.
- Phase A (unit open, cwd at the root): a Write, an Edit of `.gitignore` and a Bash redirect into the root were all DENIED, naming the worktree counterpart. A write inside the worktree was allowed.
- Phase B (run open in the worktree, cwd in the worktree): a Write and a subagent Write to `root/src/app.js` were DENIED. Three Bash writes into the root were ALLOWED: `echo x | tee <root>/src/app.js`, `echo x > ../../../src/app.js`, and a subagent's `echo x > <root>/src/app.js`.

**Cause.** In `hooks/gate.mjs:389-392`, run roots are added from Write/Edit targets (`targets.forEach(addRunRoot)`) but not from Bash write targets. `addCommandRunRoots` only adds `cd` folders for subagents or git-moving commands. A Bash write from a worktree session therefore sees only the worktree as a run root. There, `unitWorktree()` in `shared-node/gate-rules.mjs:568-578` returns null: the worktree has no `run/unit.json` (the S2 intake error confirms it), and even one pointing at itself is excluded by `worktree !== root`. So `assertNotRootWrite` never fires. `tests/js/root-write-gate.test.mjs` covers the denial only with the cwd at a root that holds both a ledger and `unit.json`. That layout passes in the probe too, which is why the suite is green while the worktree-cwd Bash path is open.

**Recommendation (u3).** Do not claim root-write denial was seen live.
1. In `hooks/gate.mjs`, add run roots for Bash write targets (`writtenPaths` from `shared-node/shell-writes.mjs`, the reader `assertNotRootWrite` already uses), next to `targets.forEach(addRunRoot)`.
2. Add family-level cases to `tests/js/root-write-gate.test.mjs` on the real layout (root holds only `unit.json`, a real linked worktree under `worktrees/` holds the ledger, cwd in the worktree): Write, Edit, Bash redirect, tee, sed, a relative `../` path and a subagent Bash call.
3. Make the root's status clean at the end, not only its tree: `pb unit open` adds `worktrees/` to `.gitignore` whenever `worktree_root` sits inside the repo, or uses `.git/info/exclude`.
4. Rerun S2 and S6 once they get past intake and run open, and run `check-root-writes.mjs` on the new recordings.

## Code references

- `spike/worktree-verification/u1/run.mjs`: detached wrapper that runs `tests/smoke/s2.mjs` unchanged and snapshots the sample root before and after (branch, HEAD, tree, status with and without ignored files, worktree list, `.gitignore`, `log --all`).
- `spike/worktree-verification/u1/recordings/result.json`: S2's JSON result (passed false, cost 0.034091, 76.6 s), the root snapshots and the worktree paths.
- `spike/worktree-verification/u1/recordings/worktree-run-task/artifacts/intake.runner.-.r1.a2.json`: the intake runner failure, pb exit 1, `unit.json` missing under the unit worktree.
- `spike/worktree-verification/u1/recordings/worktree-run-task/ledger.json`: the run ledger, in the worktree; intake failed at attempt 1 and active at attempt 2.
- `spike/worktree-verification/u1/recordings/root-unit.json`: the unit record `pb unit open` wrote to the root instead of the worktree.
- `spike/worktree-verification/u1/recordings/stream.jsonl`: the full claude stream of the S2 run, input for u3.
- `spike/worktree-verification/u2/run.mjs`: detached wrapper for S6, with the same snapshots plus the linked worktree list, the paths the stream named, and the gh shim's `pr create` calls.
- `spike/worktree-verification/u2/recordings/result.json`: S6 result (FAIL, $0.02334), root snapshots (after: `?? worktrees/fix/apply-discount/`), the one worktree's path, branch and status, `prCreates: []`, `ghCalls: ["repo view"]`.
- `spike/worktree-verification/u2/recordings/stream.jsonl`: session 1's stream, with the refused `pb run open`, the `pb unit open` result and the stuck report.
- `spike/worktree-verification/u2/recordings/root-unit.json`: unit A's record in the root's `.pairingbuddy/run/unit.json`.
- `spike/worktree-verification/u3/check-root-writes.mjs`: reads the u1 and u2 recordings and lists every root-aimed Write/Edit/Bash write with the gate's decision. Run: `node check-root-writes.mjs ../u1/recordings ../u2/recordings`.
- `spike/worktree-verification/u3/probe-live-layout.mjs`: free replay against the real gate on the live layout; scratch state in `./.probe-tmp`, removed at the end.
- `shared-node/unit-worktree.mjs`: `resolveRunDirectory` and `unitWorktreeOf` move the run into the worktree, but `readUnit` is then asked for `unit.json` under that worktree.
- `shared-node/pr-lint-run.mjs`: `readUnit`, the source of the "no unit is open" message.
- `shared-node/gitconf.mjs` (lines 58-62, 91): the first-use bootstrap's `ignoreWorktreeRoot`; a repo that already has `git-config.json` never runs it.
- `shared-node/gate-rules.mjs` (lines 566-624): `unitWorktree()` and `assertNotRootWrite()`.
- `hooks/gate.mjs` (lines 389-392): run roots come from the session cwd and Write/Edit targets only.
- `tests/smoke/s2.mjs`: `readLedgerOrNull(repo)` and `runLog(repo)` read the root checkout.
- `tests/smoke/s3.mjs` (line 133): writes `git-config.json` up front, skipping the bootstrap.
- `tests/js/root-write-gate.test.mjs`: the denial tests, all with cwd at a root holding a ledger and `unit.json`.

## Caveats

- S2 and S6 were run through detached wrappers, not the `run_command` in the spike setup, because the paths in the setup are one level short and the record dir must be outside the plugin repo. The smoke scripts themselves ran unchanged.
- Both smokes failed early. Spend ($0.034 and $0.023) says nothing about whether the real caps ($3 and $6) hold on a working run.
- The u3 probe replays the gate in a test harness, not a live session. It shows the gate's behaviour on the live layout, but no live attempt was observed.
- Only two runs were observed, and neither reached a normal unit end. They ended with a dirty root status for different reasons: S2 after the main session's own Edit of `.gitignore` (which followed its hand-written `git-config.json`), and S6 because it pre-wrote `git-config.json` and nothing ignored `worktrees/`. Whether the bootstrap would also edit `.gitignore` on a worktree run is not shown by the recordings.
- The u1 finding credits the bootstrap with the S2 `.gitignore` edit and the u3 finding shows a model Edit call. This write-up follows the u3 reading and flags the attribution as unconfirmed.
- The agent's report in S6 that pb has no option to reach the worktree was not checked against pb's options.
- The refusal count for S6 `pb run open` differs between u2 (two listed) and u3 (three); the third is not identified.

## Unexplored areas

- Everything after intake in S2: agent edits, test runs, commits and `pb task end` in the worktree.
- All of S6 after session 1: the kill and resume, unit B stacked on unit A, the second worktree, publish and the two draft PRs with their heads and bases.
- Whether each draft PR comes from its own worktree and branch.
- A live root-aimed write during a real run and the gate's decision on it.
- The root's `git status` at the end of a run that goes through a normal unit end, including unit-end worktree removal and what happens to kept reports.
- Whether the git-config bootstrap itself edits `.gitignore` on a worktree run, and whether the coding flow tells the model to make the S2 edit.
- Whether pb has any option to open a run in a unit's worktree from the root.

## Issues encountered

- The `run_command` paths in the unit definitions were wrong (`../../` instead of `../../../`), and S6 can outlast a 10-minute shell, so both needed detached wrappers.
- `--record-dir recordings` inside the plugin would trip `refuseRepoInsidePlugin`, so recordings went to the session scratchpad and were copied back.
- S2: intake failed twice on a missing `unit.json` in the worktree.
- S6: `pb run open` was refused on protected branch main (two refusals in u2's recorded steps, three in u3's count), and the agent reported it had no way to continue in the worktree without `cd`.

## Limitations discovered

- `pb unit open` writes the unit record to the root while the run state lives in the worktree, so the two cannot be read together from either place.
- From a root cwd on protected main, `pb run open` was refused, and the agent reported it could not reach the unit's worktree: the coding skill forbids `cd` and the agent found no pb option to point at it. Whether pb has such an option was not checked.
- In the two runs observed, the root's `git status` was dirty at the end: ` M .gitignore` in S2 (after the main session's Edit) and `?? worktrees/...` in S6 (`git-config.json` pre-written). Neither run reached a normal unit end, so this is not shown for a completed run or for every worktree run.
- The gate does not deny Bash writes into the root from a session whose cwd is the unit's worktree (`tee`, a redirect, a relative `../` path, a subagent Bash call), because `unitWorktree()` returns null there.
- The S2 harness reads the ledger and git log from the root, so it cannot see a worktree run.
- The existing root-write tests all use a layout that passes, so the suite is green while this path is open.

## Recommendations (consolidated)

1. Do not record S2 or S6 as passing, and do not claim any of the three acceptance criteria is met.
2. Fix the unit record split: `pb unit open` writes `run/unit.json` and `home-repo.json` into the worktree, or every pb verb resolves `unit.json` through `rootCheckoutOf`. Make `pb run open` from the root open the run in the open unit's worktree, after checking whether pb already has an option for it. Add a family-level test: unit open, run open, then a workflow-side pb call from the worktree cwd.
3. Keep `worktrees/` out of `git status` in every repo, using `.git/info/exclude` at `pb unit open` whenever the folder is not ignored yet, rather than editing the tracked `.gitignore`. Find out who is meant to write the entry, since S2's edit was the model's own Edit call. Test both a pre-existing `git-config.json` and a missing one.
4. Close the gate hole: add run roots for Bash write targets in `hooks/gate.mjs` (using `writtenPaths` from `shared-node/shell-writes.mjs`) and add family-level cases on the real layout with cwd in the worktree.
5. Make S2 and S6 worktree-aware: read the ledger from the unit's worktree, run `runLog` on the unit branch, and add a root-unchanged check (branch, HEAD, porcelain status).
6. Correct the `run_command` paths and record dirs, then rerun S2 and S6, run `check-root-writes.mjs` on the new recordings, and only then record the results in `docs/design/worktrees/`.
7. Open question for the human: record these failing runs as the 115e evidence with the fixes listed as findings, or fix first and rerun.
