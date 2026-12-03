"""Runs the explicitly listed JS test files with `node --test`."""

import os
import re
import signal
import subprocess
from pathlib import Path

JS_TEST_FILES = [
    "tests/js/alert-config.test.mjs",
    "tests/js/leak-scan.test.mjs",
    "tests/js/leak-check.test.mjs",
    "tests/js/repo-boundary.test.mjs",
    "tests/js/repo-boundary-gate.test.mjs",
    "tests/js/shell-write-boundary.test.mjs",
    "tests/js/allowed-folders.test.mjs",
    "tests/js/allow-folder-gate.test.mjs",
    "tests/js/publish-leak.test.mjs",
    "tests/js/band-width.test.mjs",
    "tests/js/claude-run-kill.test.mjs",
    "tests/js/code-command.test.mjs",
    "tests/js/code-config.test.mjs",
    "tests/js/code-router.test.mjs",
    "tests/js/code-safety-net.test.mjs",
    "tests/js/code-refactor-scope.test.mjs",
    "tests/js/code-scenarios.test.mjs",
    "tests/js/fix-family.test.mjs",
    "tests/js/code-tdd.test.mjs",
    "tests/js/code-tdd-coverage.test.mjs",
    "tests/js/code-tdd-refactor.test.mjs",
    "tests/js/code-tdd-real-cli.test.mjs",
    "tests/js/red-build-recovery.test.mjs",
    "tests/js/red-suite-mend.test.mjs",
    "tests/js/shared-test-change.test.mjs",
    "tests/js/dependents.test.mjs",
    "tests/js/pb-long-job.test.mjs",
    "tests/js/runner-cut-off.test.mjs",
    "tests/js/multi-json-relay.test.mjs",
    "tests/js/stop-family-matrix.test.mjs",
    "tests/js/stop-family-review-matrix.test.mjs",
    "tests/js/stop-family-draft-matrix.test.mjs",
    "tests/js/stop-family-publish-matrix.test.mjs",
    "tests/js/code-refactor-apply.test.mjs",
    "tests/js/code-spike-document.test.mjs",
    "tests/js/code-spike-unit.test.mjs",
    "tests/js/committing-changes-skill.test.mjs",
    "tests/js/compare-lab.test.mjs",
    "tests/js/config-hash-in-ledger.test.mjs",
    "tests/js/config-wait.test.mjs",
    "tests/js/configured-branch-rules.test.mjs",
    "tests/js/course-check-call.test.mjs",
    "tests/js/course-verdict-schema.test.mjs",
    "tests/js/curate-guidance-drops-suggestions.test.mjs",
    "tests/js/current-test.test.mjs",
    "tests/js/d17-guard.test.mjs",
    "tests/js/d17-rules.test.mjs",
    "tests/js/duration-safeguards.test.mjs",
    "tests/js/full-suite-plan.test.mjs",
    "tests/js/gate-eval.test.mjs",
    "tests/js/gate-eval-b.test.mjs",
    "tests/js/gate-watch.test.mjs",
    "tests/js/gate-facts.test.mjs",
    "tests/js/gate-question.test.mjs",
    "tests/js/gate.test.mjs",
    "tests/js/gate-rules-safeguards.test.mjs",
    "tests/js/gates-safeguards.test.mjs",
    "tests/js/gate-type.test.mjs",
    "tests/js/git-config-bootstrap.test.mjs",
    "tests/js/git-config-schema.test.mjs",
    "tests/js/glob-match.test.mjs",
    "tests/js/git-doctor-cli.test.mjs",
    "tests/js/git-doctor.test.mjs",
    "tests/js/config-globs.test.mjs",
    "tests/js/fix-undo-cap.test.mjs",
    "tests/js/glance-sentences.test.mjs",
    "tests/js/glance-stop-names.test.mjs",
    "tests/js/glance-alert-kind.test.mjs",
    "tests/js/human-wait.test.mjs",
    "tests/js/pb-human-wait.test.mjs",
    "tests/js/pb-crash.test.mjs",
    "tests/js/run-summary.test.mjs",
    "tests/js/stated-type.test.mjs",
    "tests/js/glance-safeguards.test.mjs",
    "tests/js/harness.test.mjs",
    "tests/js/hook-stdin.test.mjs",
    "tests/js/hooks-json.test.mjs",
    "tests/js/intake-contract.test.mjs",
    "tests/js/intake.test.mjs",
    "tests/js/keys-labels.test.mjs",
    "tests/js/lens-attack.test.mjs",
    "tests/js/lens-round.test.mjs",
    "tests/js/end-state.test.mjs",
    "tests/js/review-outcomes.test.mjs",
    "tests/js/read-confinement.test.mjs",
    "tests/js/lens-schema.test.mjs",
    "tests/js/refuter-schema.test.mjs",
    "tests/js/setting-up-spike-skill.test.mjs",
    "tests/js/curating-guidance-skill.test.mjs",
    "tests/js/sequencing-tasks-skill.test.mjs",
    "tests/js/refactor-scope-contracts.test.mjs",
    "tests/js/refactor-step-checkpoint.test.mjs",
    "tests/js/refactoring-flip.test.mjs",
    "tests/js/lenses-contract.test.mjs",
    "tests/js/light-review.test.mjs",
    "tests/js/light-review-call.test.mjs",
    "tests/js/light-review-schema.test.mjs",
    "tests/js/label-contract.test.mjs",
    "tests/js/human-abandon.test.mjs",
    "tests/js/ledger.test.mjs",
    "tests/js/ledger-safeguards.test.mjs",
    "tests/js/long-lists.test.mjs",
    "tests/js/looping-and-counts.test.mjs",
    "tests/js/mistake-check.test.mjs",
    "tests/js/mod-test-one.test.mjs",
    "tests/js/paths-mode-no-ask.test.mjs",
    "tests/js/permission-wait.test.mjs",
    "tests/js/pb-checkpoint.test.mjs",
    "tests/js/pb-cli-safeguards.test.mjs",
    "tests/js/pb-human-legacy.test.mjs",
    "tests/js/pb-human-task-done.test.mjs",
    "tests/js/pb-human-task-skip.test.mjs",
    "tests/js/plan-skipped-words.test.mjs",
    "tests/js/plan-questions.test.mjs",
    "tests/js/pb-unit-fix.test.mjs",
    "tests/js/check-detect.test.mjs",
    "tests/js/pb-human.test.mjs",
    "tests/js/owner-last-seen.test.mjs",
    "tests/js/pb-human-adopt.test.mjs",
    "tests/js/pb-config-propose.test.mjs",
    "tests/js/pb-plan-next.test.mjs",
    "tests/js/pb-red-green.test.mjs",
    "tests/js/pb-refactor.test.mjs",
    "tests/js/pb-rollback.test.mjs",
    "tests/js/pb-run-open.test.mjs",
    "tests/js/pb-snapshot.test.mjs",
    "tests/js/pb-spike.test.mjs",
    "tests/js/pb-spike-document.test.mjs",
    "tests/js/pb-stage.test.mjs",
    "tests/js/pb-task-end.test.mjs",
    "tests/js/pb-test.test.mjs",
    "tests/js/plain-names.test.mjs",
    "tests/js/plan-boxes-safeguards.test.mjs",
    "tests/js/plan-parse.test.mjs",
    "tests/js/plan-step.test.mjs",
    "tests/js/pane-height.test.mjs",
    "tests/js/plan-window.test.mjs",
    "tests/js/plan-page.test.mjs",
    "tests/js/page-design.test.mjs",
    "tests/js/questions-page.test.mjs",
    "tests/js/tracer-context.test.mjs",
    "tests/js/questions.test.mjs",
    "tests/js/question-repeats.test.mjs",
    "tests/js/answer-any-time.test.mjs",
    "tests/js/stack-rule.test.mjs",
    "tests/js/pr-body-tap.test.mjs",
    "tests/js/pr-draft-contracts.test.mjs",
    "tests/js/pr-draft.test.mjs",
    "tests/js/pr-lint.test.mjs",
    "tests/js/pr-lint-safeguards.test.mjs",
    "tests/js/pr-lint-cli.test.mjs",
    "tests/js/pr-lint-run-safeguards.test.mjs",
    "tests/js/pr-refresh.test.mjs",
    "tests/js/publish.test.mjs",
    "tests/js/publish-b.test.mjs",
    "tests/js/pr-comment.test.mjs",
    "tests/js/failure-signature.test.mjs",
    "tests/js/comment-gate.test.mjs",
    "tests/js/publish-steps.test.mjs",
    "tests/js/publish-gate-answers.test.mjs",
    "tests/js/publish-gate-eval.test.mjs",
    "tests/js/publish-run.test.mjs",
    "tests/js/publish-comment.test.mjs",
    "tests/js/publish-labels.test.mjs",
    "tests/js/progress-row.test.mjs",
    "tests/js/now-building-safeguards.test.mjs",
    "tests/js/report-content.test.mjs",
    "tests/js/report-safeguards.test.mjs",
    "tests/js/report-whole-task.test.mjs",
    "tests/js/report-human.test.mjs",
    "tests/js/reports-kept.test.mjs",
    "tests/js/kept-runs-prune.test.mjs",
    "tests/js/task-runs.test.mjs",
    "tests/js/needs-you.test.mjs",
    "tests/js/needs-you-piled-up.test.mjs",
    "tests/js/channels.test.mjs",
    "tests/js/run-words.test.mjs",
    "tests/js/run-hooks.test.mjs",
    "tests/js/runner-relay.test.mjs",
    "tests/js/run-recorder.test.mjs",
    "tests/js/session-binding.test.mjs",
    "tests/js/shell-hooks-isolation.test.mjs",
    "tests/js/smoke-s2.test.mjs",
    "tests/js/smoke-s4.test.mjs",
    "tests/js/smoke-s5.test.mjs",
    "tests/js/smoke-s5-spike.test.mjs",
    "tests/js/smoke-s6.test.mjs",
    "tests/js/force-red.test.mjs",
    "tests/js/spike-flip.test.mjs",
    "tests/js/spike-repeat.test.mjs",
    "tests/js/spike-setup.test.mjs",
    "tests/js/spike-unit-checkpoint.test.mjs",
    "tests/js/stage-names.test.mjs",
    "tests/js/stages-safeguards.test.mjs",
    "tests/js/stage-graph-safeguards.test.mjs",
    "tests/js/stage-report-coverage.test.mjs",
    "tests/js/stage-run-safeguards.test.mjs",
    "tests/js/stage-skill-gate.test.mjs",
    "tests/js/stop-code-cli.test.mjs",
    "tests/js/stop-code-ledger.test.mjs",
    "tests/js/stop-code-plain-names.test.mjs",
    "tests/js/human-line.test.mjs",
    "tests/js/pb-status-plain.test.mjs",
    "tests/js/spent-agents.test.mjs",
    "tests/js/spent-paused.test.mjs",
    "tests/js/stop-waits.test.mjs",
    "tests/js/idle-waits.test.mjs",
    "tests/js/stranded.test.mjs",
    "tests/js/t4a-broken-copy-helper.test.mjs",
    "tests/js/t4a-lab-setup.test.mjs",
    "tests/js/t4a-lab-show.test.mjs",
    "tests/js/t4a-plugin-dir-option.test.mjs",
    "tests/js/t4a-runbook.test.mjs",
    "tests/js/tap.test.mjs",
    "tests/js/tdd-agent-contracts.test.mjs",
    "tests/js/tool-rule.test.mjs",
    "tests/js/unit-open.test.mjs",
    "tests/js/unit-files-safeguards.test.mjs",
    "tests/js/verbs.test.mjs",
    "tests/js/fix-reporting.test.mjs",
    "tests/js/lens-attack-fix-loop.test.mjs",
    "tests/js/pb-fix-checkpoint.test.mjs",
    "tests/js/pb-rollback-cap.test.mjs",
    "tests/js/unit-status-rule.test.mjs",
    "tests/js/unit-base-merge.test.mjs",
    "tests/js/unit-status.test.mjs",
    "tests/js/rebase-map.test.mjs",
    "tests/js/stacking-branches-skill.test.mjs",
    "tests/js/workflow-resume.test.mjs",
    "tests/js/ambiguity-definition.test.mjs",
    "tests/js/branch-not-evidence.test.mjs",
    "tests/js/linked-worktree-root.test.mjs",
    "tests/js/output-buffer.test.mjs",
    "tests/js/pb-final-check.test.mjs",
    "tests/js/no-human-doubt-skill.test.mjs",
    "tests/js/stall.test.mjs",
    "tests/js/pb-guidance-record.test.mjs",
    "tests/js/pb-human-cut-test.test.mjs",
    "tests/js/pb-human-reopen.test.mjs",
    "tests/js/pb-question-add.test.mjs",
    "tests/js/pb-help.test.mjs",
    "tests/js/publish-retry-stop.test.mjs",
    "tests/js/smoke-s9.test.mjs",
    "tests/js/solo-exit-report.test.mjs",
    "tests/js/solo-new-workflows.test.mjs",
    "tests/js/solo-no-pr-creation.test.mjs",
    "tests/js/solo-output-format.test.mjs",
    "tests/js/pr-text-fit.test.mjs",
    "tests/js/solo-renderer-state.test.mjs",
    "tests/js/subject-diff-bound.test.mjs",
    "tests/js/band-and-pane-agree.test.mjs",
    "tests/js/duplicate-findings-merged.test.mjs",
    "tests/js/gates-show-what-is-decided.test.mjs",
    "tests/js/report-found-has-fix-outcome.test.mjs",
    "tests/js/report-ran-and-not-covered-wording.test.mjs",
    "tests/js/report-refuted-is-explained.test.mjs",
    "tests/js/s9-smoke-design-fixed.test.mjs",
    "tests/js/skipped-steps-shown-as-skipped.test.mjs",
    "tests/js/smoke-publish-gate.test.mjs",
]


# The suite runs in shards, each its own `node --test` under its own time cap, so a
# busy machine slows a shard rather than timing out the whole suite. Files are dealt
# heaviest first onto the lightest shard. A file's weight is its CPU seconds, measured
# on 2026-12-02 for the heavy ones (they spawn the CLI and git per test), else a flat
# small weight; a stale weight only unbalances the shards a little, it never drops a file.
JS_SHARDS = 4
DEFAULT_WEIGHT = 3
JS_WEIGHTS = {
    "tests/js/publish.test.mjs": 49,
    "tests/js/publish-b.test.mjs": 49,
    "tests/js/stop-family-matrix.test.mjs": 81,
    "tests/js/stop-family-review-matrix.test.mjs": 16,
    "tests/js/stop-family-draft-matrix.test.mjs": 16,
    "tests/js/stop-family-publish-matrix.test.mjs": 12,
    "tests/js/verbs.test.mjs": 80,
    "tests/js/gate.test.mjs": 59,
    "tests/js/gate-eval.test.mjs": 29,
    "tests/js/gate-eval-b.test.mjs": 29,
    "tests/js/pb-red-green.test.mjs": 52,
    "tests/js/pb-stage.test.mjs": 40,
    "tests/js/publish-run.test.mjs": 39,
    "tests/js/pb-checkpoint.test.mjs": 33,
    "tests/js/publish-gate-eval.test.mjs": 30,
    "tests/js/publish-gate-answers.test.mjs": 24,
    "tests/js/run-hooks.test.mjs": 23,
    "tests/js/pb-task-end.test.mjs": 23,
    "tests/js/unit-open.test.mjs": 19,
    "tests/js/pb-rollback.test.mjs": 18,
    "tests/js/pb-run-open.test.mjs": 18,
    "tests/js/unit-status.test.mjs": 18,
    "tests/js/pr-refresh.test.mjs": 17,
    "tests/js/pb-test.test.mjs": 15,
    "tests/js/ledger.test.mjs": 13,
}


def js_shards(files=None, count=JS_SHARDS, root=None):
    files = list(JS_TEST_FILES if files is None else files)
    shards = [[] for _ in range(count)]
    loads = [0] * count
    for name in sorted(files, key=lambda f: (-JS_WEIGHTS.get(f, DEFAULT_WEIGHT), f)):
        lightest = loads.index(min(loads))
        shards[lightest].append(name)
        loads[lightest] += JS_WEIGHTS.get(name, DEFAULT_WEIGHT)
    return [sorted(shard) for shard in shards]


def _failed(command, stderr, stdout=""):
    return subprocess.CompletedProcess(args=command, returncode=1, stdout=stdout, stderr=stderr)


def _problem_with_run(files, stdout):
    summary = re.findall(r"^# (pass|skipped|todo) (\d+)$", stdout, re.M)
    counts = {name: int(n) for name, n in summary}
    if counts.get("pass", 0) == 0:
        return "no test passed"
    if counts.get("skipped", 0) or counts.get("todo", 0):
        return "tests were skipped or marked todo"
    # node reports a file that defines no tests as one passing test named after the file
    empty = [f for f in files if re.search(rf"^(not )?ok \d+ - {re.escape(f)}$", stdout, re.M)]
    if empty:
        return "these files ran no tests: " + ", ".join(empty)
    return None


def run_node_tests(files, cwd, timeout=300):
    command = ["node", "--test", "--test-reporter=tap", *files]
    if not files:
        return _failed(command, "No JS test files listed")
    missing = [f for f in files if not (Path(cwd) / f).exists()]
    if missing:
        return _failed(command, "Missing JS test files: " + ", ".join(missing))

    proc = subprocess.Popen(
        command,
        cwd=cwd,
        env={k: v for k, v in os.environ.items() if k != "PAIRINGBUDDY_SOLO"},
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        start_new_session=True,
    )
    try:
        stdout, stderr = proc.communicate(timeout=timeout)
    except subprocess.TimeoutExpired:
        os.killpg(proc.pid, signal.SIGKILL)
        stdout, stderr = proc.communicate()
        return _failed(command, f"{stderr}\nnode --test timed out after {timeout}s", stdout)

    if proc.returncode == 0 and (problem := _problem_with_run(files, stdout)):
        return _failed(command, f"{stderr}\nnode --test proved nothing: {problem}", stdout)
    return subprocess.CompletedProcess(command, proc.returncode, stdout, stderr)
