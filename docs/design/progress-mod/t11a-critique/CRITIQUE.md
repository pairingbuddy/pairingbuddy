# Critique of the code path and stage reports (Task 113)

## Spike goal

Give the human a full critique to judge the code path from. Findings cite real captures from S2, S4, S6 and a live S9 run. Each stage's report is checked against R20 (what ran, what was found, what was refuted, what was not covered). A side-by-side with ported Solo is prepared. Architecture docs: D11, R6, R20.

Exploration mode: questions. Code and captures live in `docs/design/progress-mod/t11a-critique/`, in one folder per unit (u1 to u4). The write-up is this file, `docs/design/progress-mod/t11a-critique/CRITIQUE.md`.

Human guidance applied: the live S9 run failed both phases because of the smoke's design. The human's answer is recorded in `.pairingbuddy/human-guidance.json` (entry dated 2026-11-26T13:46:54Z, raised at G:unit in Task 113): "Cite the failing S9 run as it stands, and list S9's design flaws as findings. Task 114 fixes S9 and runs it again before my verdict." Nothing in this document waits for S9 to be fixed.

## Summary of what the human should know first

- The strongest evidence is S4 (real calls, artifacts) and the live S9 run. S2 and S6 recordings keep only ledger snapshots, so their content checks are limited by the capture, not by the product.
- Evidence limit for S9: the committed `u4/captures/` no longer holds the stage reports, the refuter artifacts or `solo-stream.jsonl` (see "What is left of the S9 capture"). The S9 claims that rest on them (the refuted `existing-behaviour-1` and its `not_checked`, and the S9 safety-net and pr-draft R20 gaps) are as recorded in the unit notes at capture time and cannot be re-checked from the committed folder.
- The side-by-side supports the mod over Solo on only some points, and only weakly. The only real Solo evidence is S9, which failed both phases and shows one published unit. S2, S4 and S6 were not Solo runs: their Solo side is Solo's renderer printed over the mod's files, with no plan and no stream. On that footing the captures show the mod giving plain-language state, tests, review, PR and step names where Solo shows none (differences 1 to 4 and 6), and Solo's final screen is the only place that says "Session unfinished" (difference 7). Treat these as indications from a thin comparison, not a verdict.
- Defects in the mod that the captures show directly: skipped steps shown as still to come, gates that hide what is being decided, duplicate findings with opposite outcomes, and the band and pane disagreeing at the end of the code run and in the publish run.
- Defects that are PLAUSIBLE only, because they depend on the replay's rebuilt `unit.json` or on the replay not starting a new session: state leaking from the previous task (the TESTS row and STATUS carrying Task 1's test into Task 3), SPENT running backwards, and the NEEDS YOU still showing after the asker is gone. For the last one, the frame itself is not wrong about the question being unanswered; the open point is that nobody is left to answer it and no fix line says so (see Pass 5 and difference 7).
- Stage reports meet R20 for "what ran" and for "not covered" lists, but fall short on "what was found" (no fix outcome), "what was refuted" (no reason, and no line when nothing was attacked), and on GREEN evidence.
- S9 as a smoke is flawed in three ways (an undeclared Task 2 dependency, a unit count taken after the run, a forced stop that depends on a surviving finding). Task 114 owns these.

## Live S9 capture (u4)

### What was run

S9 ran live in two phases, $0.437 of the $6 cap, about 17 minutes. Plain `node tests/smoke/s9.mjs` keeps none of Solo's stdout and puts its repos in tmpdir, so a capture script, `u4/capture.mjs` (since removed with the old Solo script), ran the same two phases with S9's exported helpers and saves each phase's evidence before any check, so a failed check still leaves it behind. The sample repos sat in the session scratchpad, because auto mode refuses in-repo writes in the plugin dir. Only copies were made into the folder.

Result: FAIL in both phases (`u4/captures/s9-result.json`). The cause is the smoke's design, not a flake.

### What is left of the S9 capture

The capture was later trimmed to keep summaries and drop copied raw run state. The committed `u4/captures/` has no `reports/` folder, no `solo-stream.jsonl` and no artifacts. The only report left is the intake report at `run/task/report.json` (for the finish phase, `u4/captures/finish/pairingbuddy/run/task/report.json`). The S9 stage reports of safety-net, pr-draft and the later intake, and the refuter artifact for `existing-behaviour-1`, are gone from the folder. What survives is the summary material: `s9-result.json`, `exit-summary.txt`, `draft-pr-creates.json`, `remote-refs.txt` and the finish phase's `SOLO_BUDDY_REPORT.md`. Anything below that cites a gone file is marked "as recorded at capture time": it comes from the unit notes written when the files existed and cannot be checked from the committed folder.

### Finish phase

Exit 1 after 548 s. Task 1 ran end to end: three commits, one draft `gh pr create` for `fix/apply-discount` with `--draft` (`u4/captures/finish/draft-pr-creates.json`), and that branch pushed (`u4/captures/finish/remote-refs.txt`).

Task 2 stopped at G:type, waiting on a human, even under auto policy. The classifier said "unsure" because Task 2's example (`discounted_total(100,10,2)==180`) depends on Task 1's fix, but Task 2's branch was cut from develop, not stacked on Task 1's. Evidence: `u4/captures/finish/pairingbuddy/SOLO_BUDDY_REPORT.md` and the ledger's `needsHuman`. The exit summary says "Session unfinished: waiting on a human at G:type" (`u4/captures/finish/exit-summary.txt`).

### Forced-stop phase

Exit 1 after 460 s, and not as a forced stop. `force-red.mjs --always` only fails a test run once a code-safety-net fix return is on file. As recorded at capture time, the safety net's one finding was refuted (refuter `existing-behaviour-1`, whose `not_checked` says it did not read the tests or run them). That refuter artifact is no longer in the committed folder, so this claim cannot be checked from it. What the committed files do show: no fix ran, the test command never went red, and Task 1 was pushed and drafted as a PR (`refs/heads/fix/apply-discount-fix`, one `pr create`; `u4/captures/forced/remote-refs.txt`). Task 2 then stopped at G:type as before. The summary said "unfinished", not "Session stopped". Both forced-stop checks failed: "does not say Session stopped" and "forced stop pushed a ref".

### S9 design flaws (findings, per the human's guidance)

- The sample plan has a real code dependency between its units that the plan never declares, so the classifier is unsure and auto mode stops for a human.
- `summarizeDraftPrs` and the "remote holds each unit branch" check take their units from the plan's PR lines written after the run. With one of two units published, "one draft per unit" and "each PR link listed" still passed, on one unit instead of two.
- The forced stop depends on the model producing a finding that survives refutation, so it is not deterministic. `tests/smoke/s9.mjs` relies on `force-red.mjs`, which only fails after a safety-net fix return exists.

### Other things the captures show

- The exit summary on a non-tty stdout carries the final Solo status frame, ANSI codes and all, before the summary line.
- Spend shows as tokens ("Spend: 740742 tokens") while cost is in dollars elsewhere.
- At capture time each run's stage reports were under `pairingbuddy/reports/runs/<id>/report.json` plus artifacts, which gave u2 the R20 fields for S9. These are not in the committed folder (see "What is left of the S9 capture"). The live `run/task` ledger and `question.md` copies are gitignored.
- Stream and ledger files hold absolute local paths (scratchpad and `~/.claude` transcript dirs).

### Recommendation (for Task 114)

- Make the sample's Task 2 independent of Task 1, or declare the dependency so the unit stacks.
- Count units from the plan's tasks or PR headings, not from PR lines written after the run, so a partial publish fails the check.
- Make the forced stop deterministic, for example by forcing red on the TDD or full-suite runs rather than only after a safety-net fix return.
- Keep these captures as the real S9 evidence and cite them as a failing run, and when S9 is re-run keep the stage reports and refuter artifacts in the committed folder so the R20 claims can be checked.

## Code-path critique (u1)

### How the captures were made

`node replay.mjs` (run from `u1`) runs the mod's own code: `mod/poll.ts` with its alerts, `mod/view.ts`, the Band in `mod/band.tsx`, the Pane in `mod/pane.tsx` and `openReport` in `mod/report.ts`. Sucrase compiles the TS and TSX on load through a node:module hook. Only three things are faked: the engine `$` (serves the recorded files), a clock set to each recording's wall time, and `h()` for the JSX. `register.tsx`'s `viewNow` is copied in.

Six runs were replayed: S2 (`t97-s2-3` and `s2-human-answers-4`), S4 (`s4-t86-run1`, the only S2/S4/S6 recording with `calls.jsonl` and artifacts), S6 (`s6-t103-run4`), and the u4 S9 capture (finish and forced). Each run's captures are in `u1/captures/<run>/`. `frames.txt` draws every frame after a poll: the band at 60, 100 and 140 columns, a styled band line, the pane at 80 columns and the pane at 60 columns with room 18. Frames that differ only by a clock are dropped. `moments.txt` has one line per frame with the same F ids. `effects.jsonl` lists alerts, status line and pane opens. `report-live` and `report-ended` come as `.html` and `.txt`.

### Limits of the replay

- The recorder does not keep `unit.json` or `reports/runs`. For S2, S4 and S6 the replay rebuilds both from the ledger series, labelled "rebuilt". The PLAN row's "branch replay/unit-N" comes from that.
- S2 and S6 have no StructuredOutput calls, so their REVIEW "could not check ..." rows and empty end REVIEW come from missing returns and are not cited as product bugs.
- S9 keeps only its end state, so S9 F01 to F04 use a plan and `unit.json` rebuilt from it. The gap where S9 F02 shows no ledger is made by the replay.
- The "ledger gone" frame at the end of every run is the replay removing the ledger. The `process.run(git log/open)` effects come from the replay's own `/pb-report` call.
- PR "—" in S4 and S6 is a recorder gap: nothing kept `pb publish`'s output.

### Pass 1: mental model

- Skipped steps are drawn as still to come. In S4, intake was preset, yet between every step the band says "● between steps · next: work out the task type" (`u1/captures/s4-t86-run1/moments.txt` F09, F21, F43, F45). STEPS keeps "○ work out the task type" at sign-off (`frames.txt` F44), and the report lists it as "work out the task type | not reached" (`report-ended.txt` line 22). The cause is `betweenText`/`stepLines` in `view.ts`, which pick the first stage not done.
- Before intake classifies the task, STEPS shows the config path ("○ make the config change") for a bug fix (`s2-t97-3/frames.txt`, pane at 80; `s6-t103-run4/frames.txt` F53).
- The band and pane disagree at the end of the code run. The band reads "● all steps done" while STATUS reads "● working · next: write the pull request" (s6 moments F35, F92; `s9-finish` F01). In the publish run STATUS reads "● working · all steps done" (s4 F57, s6 F48, s9-finish F03).

### Pass 2: information architecture

- PLAUSIBLE: a test from the previous task shows up in the next one. At Task 3's start, TESTS still shows Task 1's "▸ apply discount 100 10 returns 90 ✓RED ●GREEN 2:21" (s6 `frames.txt` F53), and STATUS says "making the test pass for apply discount 100 10 returns 90" while Task 3 builds (s6 moments F69 to F72). The session's spawns carry over across runs. This leans on the rebuilt `unit.json`.
- PLAUSIBLE: SPENT does not restart with the task and can run backwards. Task 3 starts at "1:11 · 0 agents" or "1:15 · 0 agents" (s6 F53, F54), reads 3:36 at F91, then 2:45 at F96. This partly depends on the rebuilt `unit.json`.

### Pass 3: affordances

- The question's substance is hidden. S9's G:type asks a real doubt: `apply_discount` still returns 10 on unit 2's base, so should it be fixed too? The band, pane and report only say "your OK on the task type" (`s9-finish` F05; `report-live.txt` line 7).
- At G:publish the PR row is "—", so the person approves without seeing the title (s4 `frames.txt` F58).
- At G:task-end, BUILT is "—" although TESTS reads ✓ 1 of 1. BUILT fills in only after sign-off (s4 F44 against F45).

### Pass 4: cognitive load

- The same issue appears twice with opposite outcomes. S9's REVIEW reads "2 issues · 1 fixed · 1 left as is", with "left as is · Needless alias sut in regression test" next to "fixed · Needless sut alias in regression test" (`s9-finish/frames.txt` F02). Two lenses reported the same thing.
- Finding gists are cut without "…", for example "The new test assigns `sut = apply_discount` and calls" (s4 F44, F58, F61 at 80 columns; `report-ended.txt` line 40). The 60-column pane adds "…" (s4 F61), so the two widths are inconsistent.
- The pane opens on its own at every run start and every gate. S6 opens it 8 times in 2 tasks, at F02, F37, F49, F53, F93, F95, F107 and F110 (`s6 effects.jsonl`).

### Pass 5: state design

- The safety net's refuters, fix rounds g1 to g3 and a g1 rollback are never shown. For about 60 seconds REVIEW says "checked: the code, the tests, docs and plan" and STATUS says "safety-net review" (s4 moments F27 to F42; only the spawn labels in frames.txt headers mention "rollback"). The report never uses the word "refuted" (s4 `report-ended.txt`).
- STATUS DONE contradicts the report. The S4 report says "✓ DONE" and then lists a left-as-is finding under NEEDS YOU (`report-ended.txt` lines 5 to 8). The S9 report says "Where it is finished" during NEEDS YOU (`s9-finish/report-live.txt` line 16).
- PLAUSIBLE, and read two ways: thirty minutes after Solo has exited, the band still says "▲ NEEDS YOU · your OK on the task type" with no fix line (`s9-finish` F06). The u3 side-by-side reads the same frame as the mod correctly still showing an unanswered question (difference 7). Both hold. The question really is unanswered, so NEEDS YOU is accurate about the state. What is missing is any sign that Solo, the asker, is gone and that the person must restart or answer another way, which is why it is listed as a gap and not as a wrong value. It stays PLAUSIBLE because the replay does not start a new session and the frame's timing is set by the replay.

### Pass 6: flow integrity

- S9's forced phase never stopped. It opened PR #7, and the mod showed "✓ DONE · goal met · PR #7 opened" (`s9-forced/moments.txt` F04). No S9 capture has a STOPPED frame, and the recordings have no stop either.
- Once the run has ended, a G:type that was never answered reads as "○ ended · not signed off" or "last run finished", and the status line is cleared (`s9-finish` F07). That frame is set up by the replay deleting the ledger, so it shows what the mod does when the ledger is gone, not a real session end. Nothing tells the person that a question went unanswered.

### Ranked fixes

1. Name skipped stages as skipped. In `betweenText`/`stepLines` and the report, show intake as skipped when the task type was preset, not as "next" or "not reached".
2. Scope `currentStep` and the TESTS row to the live run's spawns (by runId or run start), and restart SPENT per task.
3. Make band and STATUS share one phrase at the end of the code run and in the publish run. Drop "working · all steps done".
4. At each gate show what is being decided: the `needsHuman` question text for G:type, the draft PR title for G:publish, and BUILT plus left-as-is findings at G:task-end.
5. Merge findings from different lenses that point at the same place into one entry with one outcome, and always mark a cut gist with "…".
6. Show the safety net's fix rounds, rollbacks and refuted findings in REVIEW and in the report (R20's "what was refuted").
7. Mark a `needsHuman` whose asker is gone as stranded, with a fix line, and never let an unanswered question end as just "not signed off".
8. Cap automatic pane opens to once per task.

For the next capture: re-run S9's forced phase so a STOPPED frame can be captured, and have the recorder keep StructuredOutput calls for S2 and S6.

## Stage reports against R20 (u2)

### Method

I checked 36 rows of stage reports against R20. They cover 35 distinct stages: the S4 code-scenarios stage appears twice in `u2/r20-table.txt` (lines 14 and 18, once rebuilt and once kept). Of the 36 rows, 19 are ledger-only for S2 and S6 (no report in the capture), so 17 rows have report content to check. A stage report is the `report.json` that `pb stage finish` writes with `shared-node/stage-run.mjs` `buildReport`. Each stage overwrites the one before, so a run keeps only the report of its last stage. `u2/check-r20.mjs` uses three sources:

- Seven kept reports were checked as they were at capture time: the S4 code-scenarios report, plus the code-safety-net, pr-draft and live intake report from each S9 phase. The S4 one is the only one still present as a report; the six S9 ones are gone from the committed `u4/captures` (see "What is left of the S9 capture"), apart from the intake report at `run/task/report.json`. Their results below are as recorded in `u2/r20-table.txt` and `u2/r20.json`.
- The other S4 and S9 stages are rebuilt by running the real `buildReport` over the recorded ledger and returns. The rebuild matches all 7 kept reports except one thing: it adds the finishing runner's own return (e.g. `code-safety-net.runner.-.r2.a1`), filed after stage finish. So rebuilt "ran" lists overcount by one runner and are otherwise exact.
- S2 and S6 keep only `ledger.jsonl`, spawns, task-end and timing. Their 19 stages are marked "report not in capture". Only the ledger's agent and token counts and the safety-net lens record (survivor, refuted and unrefuted counts, with no content) can be checked.

Outputs: `u2/r20-table.txt` (pass and gap table per stage with per-stage detail citing each source file, and a count of gaps by kind), `u2/r20.json` (the same as data) and `u2/rebuilt/`.

### What passes

- Every kept or rebuilt report lists its returns, checkpoints and voided keys.
- Every one has a non-empty `notCovered` that includes each lens's own `not_checked` text.
- Wherever a refuter ran, the refuted counts match the refuter verdicts.
- In reports rebuilt from returns, survivors that went unattacked always had a refuter return.

### Gaps

- Found, fix outcome missing (7 reports: S4 safety-net and pr-draft, S9 safety-net finish, S9 pr-draft x2, S9 intake x2). Survivors stay listed after fixes ran, and none says whether it was fixed. The course-checker verdicts that say so sit in the returns but not in the report, for example classification-1 "better" in `intake.course-checker.g1.r2.a1`. The S9 members of this count rest on reports no longer in the committed folder.
- Refuted, never attacked and not said (5 reports). Intake and pr-draft wire no refuter, so their survivors are never attacked, yet refuted and unrefuted are both empty and `notCovered` has no line saying so. Two of those S9 intake survivors are marked blocking (`u4/captures/finish/pairingbuddy/run/task/report.json`, the intake report, which is still in the folder).
- Refuted, no reason. In S9-forced the safety net refuted `existing-behaviour-1`, but, as recorded at capture time, the refuter return has only `finding_id`, `verdict`, `ambiguity` and `not_checked`. The human sees that it was refuted, not why. The report (`reports/runs/087e26ee-37aa-449c-9835-e06bd8a8cfc3/report.json` under the forced capture) and the refuter artifact are no longer in `u4/captures`, so this gap cannot be re-checked from the folder.
- Ran, GREEN missing in code-tdd (S4 and both S9 phases). RED evidence carries exit codes and an excerpt. GREEN shows only as a checkpoint commit, though the ledger's `tests.perTest.green` holds exit codes [0] and an excerpt.
- Found, noise in S4 (Task 86 build): 3 of 5 ambiguities are a refuter's reasoning for "survives", listed as questions for the human. One finding (the `sut` alias) appears twice, from the code and tests lenses at the same line. Survivors have no title and an empty rule; S9 reports do have titles, so that part looks fixed since.
- Not covered, bare name in S4. The uncovered lens shows only as the bare name "existing-behaviour" (`u2/rebuilt/s4-t86-run1/code/code-safety-net.json`).
- Notes rather than gaps: refuter limits appear as an anonymous "a reviewer could not check" with no finding named (both S9 safety nets), and "the full suite did not run in this stage" appears in stages that never run it.

### Capture limit

S2 and S6 hold no stage reports, so the R20 content checks cite S4 and S9 only. For those 19 stages the check is ledger counts. This is stated plainly rather than treated as a pass. The S9 content checks are further limited because the S9 stage reports and refuter artifacts are no longer committed.

### Recommendation (to meet R20 in `buildReport`)

- Attach a per-survivor outcome from the course-checker verdicts and from rollbacks.
- Add a `notCovered` line such as "findings in this stage were not refuted" when the stage wires no refuter and has survivors.
- Have the refuter schema return a reason, and carry it into refuted.
- Add GREEN exit codes and an excerpt next to `redEvidence`.
- Keep refuter "survives" reasoning out of ambiguities.
- Phrase an uncovered lens as a sentence.
- Name the finding in a refuter's `not_checked` line.
- Drop "the full suite did not run" from stages that never run tests.

## Side-by-side with ported Solo (u3)

### How it is made

Text captures at 60 and 140 columns in `u3/`. The mod side is u1's `replay.mjs` run with three patches (scratch captures, pane also drawn at 140, a per-frame hook), so frame counts match u1's `index.json` (41/65/61/110/7/7) and every moment cites `u1/captures/<run>/frames.txt` by the same F id. The Solo side is Solo's real `render_status`, `print_header` and `read_state_line`, cut out of the old Solo script (since removed) and run by bash over the same file map. The S9 stream is cut at the moment's time. Solo never clips to the terminal width, so the terminal's soft wrap is applied. Where Solo had already exited (S9 thirty minutes later, and the run's end) the Solo side is the real `u4` `exit-summary.txt`.

Faithfulness check: Solo's render at S9 F05 matches the real exit-summary status block row for row, with only the spinner and token count masked, for both finish and forced (`u3/moments.json`, result SAME).

68 moments in all. For S2, S4 and S6, the first frame of each kind: stage start, between steps, a review lens checking, could not check, review result, RED/GREEN, each needs-you gate, and the run's end. For each S9 phase, all 7 frames. S2, S4 and S6 were not Solo runs, so their Solo side is what Solo's renderer prints over those files: no task list, "Plan: (no plan recorded)" and "Spend: unknown", labelled in each moment header. The only real Solo evidence is S9, and S9 failed both phases and published one unit.

Layout: at 60 the two are joined into true columns (123 wide). At 140 each pair is stacked, Solo above the mod.

Files: `u3/side-by-side-60.txt`, `u3/side-by-side-140.txt`, `u3/moments.json`, `u3/replay-for-side-by-side.mjs` (generated). The script that wrote them was removed with the old Solo script.

### Differences the captures show

Differences 1 to 5 are S9 moments (real Solo, one published unit). Difference 6 draws on all runs, so for S2, S4 and S6 the Solo side is only Solo's renderer over the mod's files.

1. Solo never says the run is waiting on you in plain words. At S9 F05 and F06 it keeps the spinner on Task 2 and prints the raw "Waiting on: G:type". The mod says "▲ NEEDS YOU · your OK on the task type" and sounds an alert.
2. Solo's task list moves on before the unit is published. At S9 F02 Task 2 already has the spinner while the PR is not open. The mod says "between runs · next: write the pull request".
3. Solo's Agent line goes stale. At S9 F04 the unit is `feat/discounted-total` (0 tasks) but it still shows "Agent: runner: pb1 pr-draft - runner - r3".
4. At S9 F01, after all of Task 1's steps are done, Solo still shows [0/2] 0%.
5. The two spend numbers measure different things. Solo shows total tokens from the stream (473805 at S9 F01); the mod shows output tokens (27898). They are about 17 times apart, so the gap is not a cost difference.
6. Solo has no tests, review, PR or step names. It shows raw stage ids such as "code-safety-net done (attempt 1)". The mod shows TESTS, REVIEW ("2 issues · 1 fixed · 1 left as is"), PR #7 and plain step names. For S2, S4 and S6 this compares the mod with Solo's renderer printing over files Solo would not have written, so it shows what Solo's renderer does not read, not how a real Solo run would look.
7. Evidence for Solo, or for a replay artefact, not for the mod. Solo's final screen is the only place that says "Session unfinished". After the ledger is gone the mod says "last run finished" and "○ ended · not signed off" (S9 F07), but that frame is set up by the replay deleting the ledger, so the mod's wording there is not a real session end. At F06 the ledger stays, which is the real S9 situation, and the mod keeps showing NEEDS YOU 30 minutes later. That is accurate about the unanswered question but gives no sign that Solo has exited, which is the same frame u1 Pass 5 lists as a gap (stale NEEDS YOU, PLAUSIBLE). Both readings hold: the state is right, the missing "asker is gone" line is the defect.
8. Mod defect: the pane at 60 columns with room 18 prints "↓ 2 more rows · ctrl+x tab, then arrows" above one more row ("○ Task 2: Add discounted_total") at S9 F04. This is also in `u1/captures/s9-finish/frames.txt`, so it comes from the mod and not from this harness.
9. Mod defect: the band at 60 cuts its hints mid-word with a trailing space, for example "│ details: /pb " (S2 F10, S4 F58).

### Recommendation

Use `side-by-side-60.txt` as the main comparison and cite u1 F ids next to it. Put S9 moments F02, F04, F05 and F06 first, because S9 is the only real Solo run and its render was checked against the real exit screen. Hand differences 1 to 4 to the critique as reasons the mod does better than Solo in the one real Solo run, and keep difference 6 as indicative only. Treat difference 7 as a point for Solo's exit screen and as a replay artefact for the mod's "not signed off" frame. Check differences 8 and 9 as mod defects for Task 114. Add a note that the two spend numbers are different measures.

## Caveats and limits

- S2 and S6 recordings hold only ledger snapshots (no `report.json`, no returns, no StructuredOutput calls). Their REVIEW rows and the R20 content checks are limited by the capture, not shown as product bugs.
- `unit.json` and kept runs for S2, S4 and S6 are rebuilt by the replay from the ledger series. Findings that lean on the rebuild (the TESTS and STATUS carry-over, the SPENT clock running backwards, the PLAN branch name) are PLAUSIBLE.
- S9 keeps only its end state, so S9 F01 to F04 use a rebuilt plan and `unit.json`.
- The stale NEEDS YOU after Solo's exit is PLAUSIBLE, since the replay does not start a new session.
- For S2, S4 and S6 the Solo side is what Solo's renderer prints over the mod's files, not a real Solo run. The mod-versus-Solo comparison therefore rests on S9, a failed run with one published unit.
- The committed `u4/captures/` no longer has the S9 stage reports, refuter artifacts or `solo-stream.jsonl`. S9 claims that rested on them are as recorded at capture time and cannot be re-checked from the folder.
- Solo and the mod spend numbers are different measures and cannot be compared.

## Unexplored areas

- No STOPPED frame exists in any capture: the S9 forced phase never stopped, and no recording has a stop.
- S2 and S6 stage-report content (found, refuted) was not checked, because the reports are not in the capture.
- No S9 run with both units published, so a normal two-unit finish, stacking and the second PR were not observed.
- PR titles at G:publish in S4 and S6 were not captured (recorder gap).
- The mod defects in differences 8 and 9 were not fixed or explored further here.

## Issues encountered

- Both S9 phases failed live (see the live S9 section). Auto mode refused in-repo writes in the plugin dir, so the sample repos went in the scratchpad.
- Plain `tests/smoke/s9.mjs` keeps no stdout, so `u4/capture.mjs` was written (since removed with the old Solo script).
- The copied `.pairingbuddy/run/` and `bin/` folders carry their own `.gitignore`, so the live ledger and `question.md` copies are not committed.
- The S9 capture was trimmed afterwards to keep summaries and drop copied raw run state, which removed the S9 stage reports, refuter artifacts and stream file.
- The replay's own artefacts (the "ledger gone" frame, the `/pb-report` effects, the gap at S9 F02) are labelled and are not product findings.

## Limitations discovered

- The recorder drops `unit.json`, `reports/runs`, StructuredOutput calls for S2 and S6, and `pb publish` output.
- A run keeps only its last stage's `report.json`.
- The S9 smoke cannot detect a partial publish and cannot force a stop deterministically.
- Solo never clips to the terminal width.

## Consolidated recommendations

For the human's verdict:

- Cite S4 and the live S9 run first, and say that the S9 stage reports and refuter artifacts are no longer committed. Treat S2 and S6 REVIEW rows as capture-limited.
- Use the side-by-side at 60 columns, starting with S9 F02, F04, F05 and F06, and read it as a comparison on one failed real Solo run, not as a general result.

Mod (from u1, u3): the eight ranked fixes in the code-path critique, plus the overflow hint above a remaining row and the mid-word band hint cut at 60 columns.

Stage reports (from u2): per-survivor outcome, a "not refuted" line, a refuter reason, GREEN evidence, refuter reasoning out of ambiguities, uncovered lens as a sentence, named refuter limits, and no "full suite did not run" in stages that never run it.

S9 smoke and recorder (from u4, u1), for Task 114: independent or declared-dependent Task 2, unit count from the plan, a deterministic forced stop, re-run the forced phase to capture a STOPPED frame, keep the stage reports and refuter artifacts in the committed capture, and keep StructuredOutput calls for S2 and S6.
