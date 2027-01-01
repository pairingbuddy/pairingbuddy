"""Runs the explicitly listed JS test files with `node --test`."""

import contextlib
import os
import re
import signal
import subprocess
import sys
import time
import uuid
from pathlib import Path

JS_TEST_FILES = [
    "tests/js/head-files.test.mjs",
    "tests/js/checkpoint-git-reads.test.mjs",
    "tests/js/pb-own-files.test.mjs",
    "tests/js/alert-config.test.mjs",
    "tests/js/auto-route.test.mjs",
    "tests/js/auto-mode.test.mjs",
    "tests/js/failure-pattern.test.mjs",
    "tests/js/failure-pattern-structure.test.mjs",
    "tests/js/failure-scenarios.test.mjs",
    "tests/js/step-recovery.test.mjs",
    "tests/js/step-recovery-structure.test.mjs",
    "tests/js/step-scenarios.test.mjs",
    "tests/js/never-stop.test.mjs",
    "tests/js/never-stop-audit.test.mjs",
    "tests/js/one-source.test.mjs",
    "tests/js/human-pause.test.mjs",
    "tests/js/build-drift.test.mjs",
    "tests/js/stop-pb-updated.test.mjs",
    "tests/js/quiet-on-update.test.mjs",
    "tests/js/parse-check.test.mjs",
    "tests/js/headless-wait.test.mjs",
    "tests/js/no-outside-publish-instructions.test.mjs",
    "tests/js/slow-tier-guard.test.mjs",
    "tests/js/leak-scan.test.mjs",
    "tests/js/leak-check.test.mjs",
    "tests/js/repo-boundary.test.mjs",
    "tests/js/repo-boundary-gate.test.mjs",
    "tests/js/shell-write-boundary.test.mjs",
    "tests/js/allowed-folders.test.mjs",
    "tests/js/allow-folder-gate.test.mjs",
    "tests/js/publish-leak.test.mjs",
    "tests/js/every-ask-answerable.test.mjs",
    "tests/js/band-width.test.mjs",
    "tests/js/claude-run-kill.test.mjs",
    "tests/js/code-command.test.mjs",
    "tests/js/code-config.test.mjs",
    "tests/js/code-router.test.mjs",
    "tests/js/code-safety-net.test.mjs",
    "tests/js/code-refactor-scope.test.mjs",
    "tests/js/code-scenarios.test.mjs",
    "tests/js/fix-family.test.mjs",
    "tests/js/failing-handed.test.mjs",
    "tests/js/fixes-keep-finish-valid.test.mjs",
    "tests/js/final-checks.test.mjs",
    "tests/js/code-tdd.test.mjs",
    "tests/js/code-tdd-coverage.test.mjs",
    "tests/js/agents-per-task.test.mjs",
    "tests/js/hook-fields-allowed.test.mjs",
    "tests/js/closed-batch.test.mjs",
    "tests/js/draft-ready.test.mjs",
    "tests/js/code-tdd-real-cli.test.mjs",
    "tests/js/red-build-recovery.test.mjs",
    "tests/js/red-suite-mend.test.mjs",
    "tests/js/renumber-on-merge.test.mjs",
    "tests/js/rename-leftovers.test.mjs",
    "tests/js/runner-forms.test.mjs",
    "tests/js/real-runners-self-check.test.mjs",
    "tests/js/real-runners-mod.test.mjs",
    "tests/js/mod-heavy-tests.test.mjs",
    "tests/js/flaky.test.mjs",
    "tests/js/flaky-cli.test.mjs",
    "tests/js/pb-long-job.test.mjs",
    "tests/js/pb-in-process.test.mjs",
    "tests/js/job-env.test.mjs",
    "tests/js/suite-verbs-as-jobs.test.mjs",
    "tests/js/unit-end-routes.test.mjs",
    "tests/js/parking-rule.test.mjs",
    "tests/js/park-unit.test.mjs",
    "tests/js/parked-answers.test.mjs",
    "tests/js/parked-standing.test.mjs",
    "tests/js/human-step-order.test.mjs",
    "tests/js/progress-guard.test.mjs",
    "tests/js/precondition-guard.test.mjs",
    "tests/js/stuck-unit-draft.test.mjs",
    "tests/js/human-only-block.test.mjs",
    "tests/js/ask-evidence.test.mjs",
    "tests/js/parked-asks-cli.test.mjs",
    "tests/js/futile-rerun.test.mjs",
    "tests/js/human-answer-overrides-task.test.mjs",
    "tests/js/check-red.test.mjs",
    "tests/js/futile-rerun-cli.test.mjs",
    "tests/js/worktree-ready.test.mjs",
    "tests/js/worktree-compose-project.test.mjs",
    "tests/js/ready-stamp.test.mjs",
    "tests/js/no-runner-no-build.test.mjs",
    "tests/js/every-test-id-has-a-runner.test.mjs",
    "tests/js/runner-for.test.mjs",
    "tests/js/retry-caps.test.mjs",
    "tests/js/real-decisions.test.mjs",
    "tests/js/stage-tries-cli.test.mjs",
    "tests/js/strict-progress.test.mjs",
    "tests/js/strict-progress-cli.test.mjs",
    "tests/js/skip-markers.test.mjs",
    "tests/js/placeholder-test.test.mjs",
    "tests/js/env-blocked-build.test.mjs",
    "tests/js/config-seen.test.mjs",
    "tests/js/typed-answer.test.mjs",
    "tests/js/parked-human-lines.test.mjs",
    "tests/js/runner-cut-off.test.mjs",
    "tests/js/snapshot-step.test.mjs",
    "tests/js/call-results.test.mjs",
    "tests/js/runner-return.test.mjs",
    "tests/js/stage-end.test.mjs",
    "tests/js/step-end.test.mjs",
    "tests/js/stage-leaves-no-edits.test.mjs",
    "tests/js/stage-paths.test.mjs",
    "tests/js/given-up-leftovers.test.mjs",
    "tests/js/clean-attempts.test.mjs",
    "tests/js/false-passes.test.mjs",
    "tests/js/recovery-matrix.test.mjs",
    "tests/js/refused-finish.test.mjs",
    "tests/js/loses-work-findings.test.mjs",
    "tests/js/red-right-reason.test.mjs",
    "tests/js/guardrail-intent.test.mjs",
    "tests/js/runner-names.test.mjs",
    "tests/js/placeholder-covered.test.mjs",
    "tests/js/build-pass.test.mjs",
    "tests/js/build-pass-cli.test.mjs",
    "tests/js/unfixed-findings.test.mjs",
    "tests/js/could-not-review.test.mjs",
    "tests/js/task-end-queues.test.mjs",
    "tests/js/stale-findings.test.mjs",
    "tests/js/rework-limits.test.mjs",
    "tests/js/finding-standing.test.mjs",
    "tests/js/draft-defects.test.mjs",
    "tests/js/rework-limits-cli.test.mjs",
    "tests/js/settle-respects-answer.test.mjs",
    "tests/js/auto-never-waits.test.mjs",
    "tests/js/red-on-existing-tests.test.mjs",
    "tests/js/existing-tests.test.mjs",
    "tests/js/renamed-older-tests.test.mjs",
    "tests/js/red-start-seen.test.mjs",
    "tests/js/red-start-mend.test.mjs",
    "tests/js/mend-no-new-test.test.mjs",
    "tests/js/mend-cap-reset.test.mjs",
    "tests/js/stop-family-draft-matrix.test.mjs",
    "tests/js/stop-family-publish-matrix.test.mjs",
    "tests/js/code-refactor-apply.test.mjs",
    "tests/js/code-spike-document.test.mjs",
    "tests/js/code-spike-unit.test.mjs",
    "tests/js/committing-changes-skill.test.mjs",
    "tests/js/compare-lab.test.mjs",
    "tests/js/config-hash-in-ledger.test.mjs",
    "tests/js/config-known.test.mjs",
    "tests/js/path-words.test.mjs",
    "tests/js/configured-branch-rules.test.mjs",
    "tests/js/course-check-call.test.mjs",
    "tests/js/course-verdict-schema.test.mjs",
    "tests/js/curate-guidance-drops-suggestions.test.mjs",
    "tests/js/current-test.test.mjs",
    "tests/js/d17-guard.test.mjs",
    "tests/js/d17-rules.test.mjs",
    "tests/js/duration-safeguards.test.mjs",
    "tests/js/full-suite-ends.test.mjs",
    "tests/js/full-suite-plan.test.mjs",
    "tests/js/narrow-tests.test.mjs",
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
    "tests/js/approval-summary.test.mjs",
    "tests/js/human-door.test.mjs",
    "tests/js/pb-human-wait.test.mjs",
    "tests/js/pb-crash.test.mjs",
    "tests/js/run-summary.test.mjs",
    "tests/js/run-task.test.mjs",
    "tests/js/stated-type.test.mjs",
    "tests/js/skipped-steps.test.mjs",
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
    "tests/js/plan-runs-unattended.test.mjs",
    "tests/js/plan-parity-before-main.test.mjs",
    "tests/js/refactor-scope-contracts.test.mjs",
    "tests/js/refactor-step-checkpoint.test.mjs",
    "tests/js/runner-command-forms.test.mjs",
    "tests/js/gate-pb-path-forms.test.mjs",
    "tests/js/refactoring-flip.test.mjs",
    "tests/js/lenses-contract.test.mjs",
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
    "tests/js/plan-to-prs-unattended.test.mjs",
    "tests/js/auto-settles-parked.test.mjs",
    "tests/js/auto-session-parked.test.mjs",
    "tests/js/auto-publish-circle.test.mjs",
    "tests/js/take-up-inputs.test.mjs",
    "tests/js/detector-born.test.mjs",
    "tests/js/detector-born-cli.test.mjs",
    "tests/js/auto-publish-switched-in.test.mjs",
    "tests/js/no-run-null-ledger.test.mjs",
    "tests/js/merge-review.test.mjs",
    "tests/js/orphaned-parked.test.mjs",
    "tests/js/stale-stops-clear.test.mjs",
    "tests/js/keep-going-one-guard.test.mjs",
    "tests/js/one-stall-rule.test.mjs",
    "tests/js/auto-decides.test.mjs",
    "tests/js/pb-unit-fix.test.mjs",
    "tests/js/check-detect.test.mjs",
    "tests/js/pb-human.test.mjs",
    "tests/js/owner-last-seen.test.mjs",
    "tests/js/pb-human-adopt.test.mjs",
    "tests/js/pb-config-propose.test.mjs",
    "tests/js/file-forms.test.mjs",
    "tests/js/pb-plan-next.test.mjs",
    "tests/js/pb-red-green.test.mjs",
    "tests/js/pb-rollback.test.mjs",
    "tests/js/pb-run-open.test.mjs",
    "tests/js/pb-snapshot.test.mjs",
    "tests/js/pb-spike.test.mjs",
    "tests/js/pb-spike-document.test.mjs",
    "tests/js/pb-stage.test.mjs",
    "tests/js/pb-task-end.test.mjs",
    "tests/js/pb-test.test.mjs",
    "tests/js/process-tree.test.mjs",
    "tests/js/plain-names.test.mjs",
    "tests/js/plan-boxes-safeguards.test.mjs",
    "tests/js/plan-parse.test.mjs",
    "tests/js/plan-missing-depends.test.mjs",
    "tests/js/plan-step.test.mjs",
    "tests/js/pane-height.test.mjs",
    "tests/js/plan-window.test.mjs",
    "tests/js/plan-page.test.mjs",
    "tests/js/plan-draft-page.test.mjs",
    "tests/js/task-page.test.mjs",
    "tests/js/task-tests.test.mjs",
    "tests/js/test-words.test.mjs",
    "tests/js/report-tests-groups.test.mjs",
    "tests/js/plan-now.test.mjs",
    "tests/js/plan-store.test.mjs",
    "tests/js/project-store.test.mjs",
    "tests/js/plan-store-cli.test.mjs",
    "tests/js/slice-check.test.mjs",
    "tests/js/tracer-bullet-definition.test.mjs",
    "tests/js/page-design.test.mjs",
    "tests/js/questions-page.test.mjs",
    "tests/js/tracer-context.test.mjs",
    "tests/js/questions.test.mjs",
    "tests/js/answer-any-time.test.mjs",
    "tests/js/stack-rule.test.mjs",
    "tests/js/scope-stack-smoke.test.mjs",
    "tests/js/unit-restack.test.mjs",
    "tests/js/dropped-base-work.test.mjs",
    "tests/js/dropped-base-work-cli.test.mjs",
    "tests/js/held-base-lift.test.mjs",
    "tests/js/root-unit-routing.test.mjs",
    "tests/js/base-repair-route.test.mjs",
    "tests/js/placeholders-all-covered.test.mjs",
    "tests/js/unit-merge.test.mjs",
    "tests/js/unit-names.test.mjs",
    "tests/js/rework-approved.test.mjs",
    "tests/js/task-numbers.test.mjs",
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
    "tests/js/comment-tense.test.mjs",
    "tests/js/publish-steps.test.mjs",
    "tests/js/rewritten-branch.test.mjs",
    "tests/js/publish-binding.test.mjs",
    "tests/js/gate-policy.test.mjs",
    "tests/js/repo-template.test.mjs",
    "tests/js/stage-evidence.test.mjs",
    "tests/js/stage-spend.test.mjs",
    "tests/js/cycle-rules.test.mjs",
    "tests/js/cycle-route.test.mjs",
    "tests/js/rollback-args.test.mjs",
    "tests/js/publish-gate-answers.test.mjs",
    "tests/js/publish-gate-eval.test.mjs",
    "tests/js/publish-drafter-defects.test.mjs",
    "tests/js/publish-run.test.mjs",
    "tests/js/publish-comment.test.mjs",
    "tests/js/publish-labels.test.mjs",
    "tests/js/progress-row.test.mjs",
    "tests/js/now-building-safeguards.test.mjs",
    "tests/js/test-list.test.mjs",
    "tests/js/report-content.test.mjs",
    "tests/js/report-safeguards.test.mjs",
    "tests/js/report-whole-task.test.mjs",
    "tests/js/report-human.test.mjs",
    "tests/js/reports-kept.test.mjs",
    "tests/js/kept-runs-prune.test.mjs",
    "tests/js/task-runs.test.mjs",
    "tests/js/needs-you.test.mjs",
    "tests/js/answered-stop.test.mjs",
    "tests/js/answered-stop-cli.test.mjs",
    "tests/js/recovering-stop.test.mjs",
    "tests/js/needs-you-piled-up.test.mjs",
    "tests/js/channels.test.mjs",
    "tests/js/run-words.test.mjs",
    "tests/js/run-hooks.test.mjs",
    "tests/js/runner-relay.test.mjs",
    "tests/js/run-recorder.test.mjs",
    "tests/js/session-binding.test.mjs",
    "tests/js/one-root.test.mjs",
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
    "tests/js/unit-fix-base-merge.test.mjs",
    "tests/js/conflict-publish-hold.test.mjs",
    "tests/js/conflict-route.test.mjs",
    "tests/js/base-first.test.mjs",
    "tests/js/base-first-cli.test.mjs",
    "tests/js/human-take-base.test.mjs",
    "tests/js/human-take-base-cli.test.mjs",
    "tests/js/plan-base.test.mjs",
    "tests/js/plan-base-cli.test.mjs",
    "tests/js/mend-run.test.mjs",
    "tests/js/mend-run-cli.test.mjs",
    "tests/js/mend-task-cli.test.mjs",
    "tests/js/changelog-merge.test.mjs",
    "tests/js/stage-result.test.mjs",
    "tests/js/fresh-mend.test.mjs",
    "tests/js/task-once.test.mjs",
    "tests/js/light-mend.test.mjs",
    "tests/js/light-mend-cli.test.mjs",
    "tests/js/changelog-merge-cli.test.mjs",
    "tests/js/generated-files.test.mjs",
    "tests/js/generated-files-cli.test.mjs",
    "tests/js/take-in-rebuild-lint.test.mjs",
    "tests/js/movable.test.mjs",
    "tests/js/attempt-put-away.test.mjs",
    "tests/js/pinned-types-cli.test.mjs",
    "tests/js/pushed-take-in.test.mjs",
    "tests/js/take-in-merge.test.mjs",
    "tests/js/advice-runnable.test.mjs",
    "tests/js/parked-own-questions.test.mjs",
    "tests/js/parked-paths.test.mjs",
    "tests/js/unit-status.test.mjs",
    "tests/js/rebase-map.test.mjs",
    "tests/js/stacking-branches-skill.test.mjs",
    "tests/js/workflow-resume.test.mjs",
    "tests/js/ambiguity-definition.test.mjs",
    "tests/js/branch-not-evidence.test.mjs",
    "tests/js/linked-worktree-root.test.mjs",
    "tests/js/output-buffer.test.mjs",
    "tests/js/pb-final-check.test.mjs",
    "tests/js/final-check-replaces.test.mjs",
    "tests/js/final-check-stack.test.mjs",
    "tests/js/final-check-standing.test.mjs",
    "tests/js/no-human-doubt-skill.test.mjs",
    "tests/js/route-skip.test.mjs",
    "tests/js/pb-guidance-record.test.mjs",
    "tests/js/pb-human-cut-test.test.mjs",
    "tests/js/pb-human-reopen.test.mjs",
    "tests/js/pb-question-add.test.mjs",
    "tests/js/auto-answer-own-option.test.mjs",
    "tests/js/pb-help.test.mjs",
    "tests/js/publish-retry-stop.test.mjs",
    "tests/js/smoke-s9.test.mjs",
    "tests/js/solo-exit-report.test.mjs",
    "tests/js/solo-new-workflows.test.mjs",
    "tests/js/solo-no-pr-creation.test.mjs",
    "tests/js/solo-output-format.test.mjs",
    "tests/js/pr-text-fit.test.mjs",
    "tests/js/solo-renderer-state.test.mjs",
    "tests/js/subject-pieces.test.mjs",
    "tests/js/review-pieces.test.mjs",
    "tests/js/lens-cost.test.mjs",
    "tests/js/coverage-record.test.mjs",
    "tests/js/band-and-pane-agree.test.mjs",
    "tests/js/duplicate-findings-merged.test.mjs",
    "tests/js/gates-show-what-is-decided.test.mjs",
    "tests/js/report-found-has-fix-outcome.test.mjs",
    "tests/js/report-ran-and-not-covered-wording.test.mjs",
    "tests/js/report-refuted-is-explained.test.mjs",
    "tests/js/s9-smoke-design-fixed.test.mjs",
    "tests/js/skipped-steps-shown-as-skipped.test.mjs",
    "tests/js/smoke-publish-gate.test.mjs",
    "tests/js/suite-shrink.test.mjs",
    "tests/js/suite-shrink-cli.test.mjs",
    "tests/js/green-before-merge.test.mjs",
    "tests/js/suite-verdict.test.mjs",
    "tests/js/red-check-task-end-cli.test.mjs",
    "tests/js/retry-offer.test.mjs",
    "tests/js/pb-build.test.mjs",
    "tests/js/publish-take-in.test.mjs",
    "tests/js/unit-git-cwd.test.mjs",
    "tests/js/done-conditions.test.mjs",
    "tests/js/done-conditions-cli.test.mjs",
    "tests/js/edge-behaviour.test.mjs",
    "tests/js/edge-behaviour-cli.test.mjs",
    "tests/js/code-tdd-edge-gaps.test.mjs",
    "tests/js/build-gaps-handoff.test.mjs",
    "tests/js/edge-gaps-unbuilt.test.mjs",
    "tests/js/decision-gaps.test.mjs",
    "tests/js/declared-base.test.mjs",
    "tests/js/accepted-work.test.mjs",
    "tests/js/rework-routes.test.mjs",
    "tests/js/edge-gap-parts.test.mjs",
    "tests/js/full-env-cover.test.mjs",
    "tests/js/mutation-proof.test.mjs",
    "tests/js/edge-gaps-later-attempt.test.mjs",
    "tests/js/safety-net-dedupe.test.mjs",
]


# The suite runs as a pool of jobs side by side, one `node --test` per job, each under its own
# time cap, so a busy machine slows a job rather than timing out the suite. A job is a file, or
# one part of a long file (JS_PARTS): tests/js/test-parts.mjs keeps every n-th test of the file
# in a part, so the parts together run every test once. Jobs start heaviest first so the long
# ones never start last. A file's weight is its wall seconds as a whole-file job in the pool
# (15 at a time), measured 2026-12-14; the slow tier keeps its 2026-12-13 figures. Files under
# 8 s take DEFAULT_WEIGHT. A stale weight only
# orders the jobs a little worse, it never drops one.
JS_PARTS = {
    "tests/js/pb-red-green.test.mjs": 4,
    "tests/js/publish-b.test.mjs": 2,
    "tests/js/pb-stage.test.mjs": 2,
    "tests/js/pb-checkpoint.test.mjs": 2,
    "tests/js/publish.test.mjs": 2,
    "tests/js/gate.test.mjs": 2,
}
# The slow tier (human, 2026-12-13): tests too slow for each step's suite, full suite only.
# pb sets PB_SLOW=1 from the runner's full_env at task end and publish (`pb test --full`);
# the suite it runs at each step's commit leaves these out. Each file imports
# ./slow-tier.mjs first, which ends it without PB_SLOW=1 under any runner.
JS_SLOW_FILES = [
    "tests/js/real-runners-mod.test.mjs",
]
DEFAULT_WEIGHT = 3
JS_WEIGHTS = {
    "tests/js/pb-red-green.test.mjs": 183,
    "tests/js/pb-checkpoint.test.mjs": 89,
    "tests/js/real-runners-mod.test.mjs": 81,
    "tests/js/gate.test.mjs": 72,
    "tests/js/recovery-matrix.test.mjs": 67,
    "tests/js/pb-stage.test.mjs": 66,
    "tests/js/stage-leaves-no-edits.test.mjs": 60,
    "tests/js/red-suite-mend.test.mjs": 54,
    "tests/js/renumber-on-merge.test.mjs": 12,
    "tests/js/unit-status.test.mjs": 52,
    "tests/js/gate-eval-b.test.mjs": 51,
    "tests/js/pb-task-end.test.mjs": 51,
    "tests/js/red-right-reason.test.mjs": 51,
    "tests/js/guardrail-intent.test.mjs": 20,
    "tests/js/publish-run.test.mjs": 50,
    "tests/js/red-on-existing-tests.test.mjs": 49,
    "tests/js/pb-test.test.mjs": 48,
    "tests/js/publish-b.test.mjs": 47,
    "tests/js/red-start-seen.test.mjs": 46,
    "tests/js/park-unit.test.mjs": 44,
    "tests/js/gate-eval.test.mjs": 37,
    "tests/js/publish.test.mjs": 36,
    "tests/js/run-hooks.test.mjs": 36,
    "tests/js/pr-refresh.test.mjs": 34,
    "tests/js/pb-rollback.test.mjs": 31,
    "tests/js/pb-run-open.test.mjs": 31,
    "tests/js/publish-retry-stop.test.mjs": 31,
    "tests/js/unit-end-routes.test.mjs": 31,
    "tests/js/t4a-lab-setup.test.mjs": 29,
    "tests/js/unit-open.test.mjs": 29,
    "tests/js/pb-snapshot.test.mjs": 28,
    "tests/js/given-up-leftovers.test.mjs": 27,
    "tests/js/placeholder-covered.test.mjs": 27,
    "tests/js/code-tdd-real-cli.test.mjs": 26,
    "tests/js/build-pass-cli.test.mjs": 25,
    "tests/js/runner-return.test.mjs": 25,
    "tests/js/session-binding.test.mjs": 25,
    "tests/js/config-globs.test.mjs": 24,
    "tests/js/never-stop-audit.test.mjs": 24,
    "tests/js/red-build-recovery.test.mjs": 24,
    "tests/js/pb-human.test.mjs": 23,
    "tests/js/suite-verbs-as-jobs.test.mjs": 23,
    "tests/js/publish-comment.test.mjs": 22,
    "tests/js/pb-spike-document.test.mjs": 21,
    "tests/js/publish-leak.test.mjs": 21,
    "tests/js/refactor-step-checkpoint.test.mjs": 21,
    "tests/js/runner-names.test.mjs": 20,
    "tests/js/stop-family-publish-matrix.test.mjs": 20,
    "tests/js/pb-unit-fix.test.mjs": 19,
    "tests/js/publish-gate-eval.test.mjs": 19,
    "tests/js/code-router.test.mjs": 18,
    "tests/js/pb-cli-safeguards.test.mjs": 18,
    "tests/js/pb-plan-next.test.mjs": 18,
    "tests/js/publish-labels.test.mjs": 18,
    "tests/js/pb-fix-checkpoint.test.mjs": 17,
    "tests/js/publish-gate-answers.test.mjs": 17,
    "tests/js/solo-exit-report.test.mjs": 17,
    "tests/js/verbs.test.mjs": 17,
    "tests/js/spike-setup.test.mjs": 15,
    "tests/js/stop-code-cli.test.mjs": 15,
    "tests/js/t4a-broken-copy-helper.test.mjs": 15,
    "tests/js/unit-base-merge.test.mjs": 15,
    "tests/js/gate-type.test.mjs": 14,
    "tests/js/pb-human-task-done.test.mjs": 14,
    "tests/js/pb-long-job.test.mjs": 13,
    "tests/js/spike-unit-checkpoint.test.mjs": 13,
    "tests/js/compare-lab.test.mjs": 12,
    "tests/js/ledger.test.mjs": 12,
    "tests/js/read-confinement.test.mjs": 12,
    "tests/js/tap.test.mjs": 12,
    "tests/js/code-scenarios.test.mjs": 11,
    "tests/js/never-stop.test.mjs": 11,
    "tests/js/unfixed-findings.test.mjs": 11,
    "tests/js/pb-human-reopen.test.mjs": 10,
    "tests/js/headless-wait.test.mjs": 9,
    "tests/js/pr-lint-cli.test.mjs": 9,
    "tests/js/job-env.test.mjs": 8,
    "tests/js/pb-human-legacy.test.mjs": 8,
    "tests/js/pb-human-task-skip.test.mjs": 8,
}
# Workers: one fewer than the cores, at least 2. PB_JS_WORKERS sets another number.
# The cap per job catches a hang, not a slow machine: the real-runners self-check runs the mod
# suite (`claude plugin test`) in one test, about 80 s alone, and took over 300 s at load 100.
JS_TIMEOUT_PER_JOB = 600


def slow_tier_on():
    return os.environ.get("PB_SLOW") == "1"


def js_jobs(files=None, parts=None):
    if files is None:
        files = [f for f in JS_TEST_FILES if slow_tier_on() or f not in JS_SLOW_FILES]
    files = list(files)
    parts = JS_PARTS if parts is None else parts
    jobs = []
    for name in files:
        count = parts.get(name)
        jobs += (
            [(name, None)]
            if count is None
            else [(name, f"{i}/{count}") for i in range(1, count + 1)]
        )
    return sorted(jobs, key=lambda job: (-js_job_weight(job), job[0], job[1] or ""))


def js_job_weight(job):
    name, part = job
    weight = JS_WEIGHTS.get(name, DEFAULT_WEIGHT)
    return weight if part is None else weight / int(part.split("/")[1])


def _workers():
    wanted = os.environ.get("PB_JS_WORKERS")
    if wanted:
        return max(1, int(wanted))
    return max(2, (os.cpu_count() or 2) - 1)


def _job_name(job):
    name, part = job
    return name if part is None else f"{name} (part {part})"


class PoolResult:
    def __init__(self, results):
        self.results = results
        self.failures = [(job, result) for job, result in results if result.returncode != 0]
        self.passed = not self.failures

    def report(self):
        lines = [f"{len(self.results) - len(self.failures)} of {len(self.results)} JS jobs passed"]
        for job, result in self.failures:
            lines.append(f"\nFAILED {_job_name(job)}:\n{result.stdout}\n{result.stderr}")
        return "\n".join(lines)


def run_js_pool(jobs, cwd, workers=None, timeout=JS_TIMEOUT_PER_JOB):
    """Runs each job as its own `node --test`, `workers` at a time, in the order given."""
    from concurrent.futures import ThreadPoolExecutor

    def run(job):
        name, part = job
        return job, run_node_tests([name], cwd=cwd, timeout=timeout, part=part)

    with ThreadPoolExecutor(max_workers=workers or _workers()) as pool:
        return PoolResult(list(pool.map(run, jobs)))


def _failed(command, stderr, stdout=""):
    return subprocess.CompletedProcess(args=command, returncode=1, stdout=stdout, stderr=stderr)


def _node_env(part, token):
    # A part is the runner's to set: one left in the caller's env would cut whole files short.
    env = {k: v for k, v in os.environ.items() if k not in ("PAIRINGBUDDY_SOLO", "PB_TEST_PART")}
    if part is not None:
        env["PB_TEST_PART"] = part
    env[LEFTOVER_TOKEN_ENV] = token
    return env


# A test file must leave nothing running: node setInterval children of
# tests/js/pb-test.test.mjs were found alive after suite runs (2026-12-16). Every process a
# job starts carries the job's token in its environment, whatever group it set up or
# whichever parent it lost, so what is still running with it after the job ended was left
# by the job. macOS shows the environment of the processes ps may read (not of its own
# system binaries, such as /bin/sleep); Linux keeps it in /proc.
LEFTOVER_TOKEN_ENV = "PB_TEST_FILE_TOKEN"
_PS_ROW = re.compile(r"^\s*(\d+)\s+(.*)$")
_LEFTOVER_SETTLE_S = 0.5
_COMMAND_SHOWN = 120


def pids_carrying(text, token):
    """`ps -E -o pid=,command=` lines: (pid, command) of each that carries the token."""
    mark = re.compile(rf"(?:^|\s){LEFTOVER_TOKEN_ENV}={re.escape(token)}(?:\s|$)")
    found = []
    for line in text.splitlines():
        row = _PS_ROW.match(line)
        if row is None:
            continue
        held = mark.search(row.group(2))
        if held is not None:
            found.append((int(row.group(1)), row.group(2)[: held.start()].strip()))
    return found


def environ_carries(environ, token):
    """Whether a Linux /proc/<pid>/environ holds the token as its whole value."""
    return f"{LEFTOVER_TOKEN_ENV}={token}".encode() in environ.split(b"\0")


def _running_with(token):
    if sys.platform == "darwin":
        out = subprocess.run(
            ["ps", "-A", "-ww", "-E", "-o", "pid=,command="],
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        )
        return pids_carrying(out.stdout, token)
    found = []
    for entry in Path("/proc").glob("[0-9]*"):
        try:
            if environ_carries((entry / "environ").read_bytes(), token):
                command = (entry / "cmdline").read_bytes().replace(b"\0", b" ")
                found.append((int(entry.name), command.decode(errors="replace").strip()))
        except OSError:
            continue
    return [(pid, command) for pid, command in found if pid != os.getpid()]


def _stop_leftovers(token):
    """Stops what a job left running and says what it was, or None when it left nothing.

    A process the job stopped just before it ended may take a moment to go."""
    deadline = time.monotonic() + _LEFTOVER_SETTLE_S
    left = _running_with(token)
    while left and time.monotonic() < deadline:
        time.sleep(0.05)
        left = _running_with(token)
    if not left:
        return None
    for pid, _ in left:
        with contextlib.suppress(ProcessLookupError, PermissionError):
            os.kill(pid, signal.SIGKILL)
    noun = "process" if len(left) == 1 else "processes"
    shown = "; ".join(f"{pid} {command[:_COMMAND_SHOWN]}" for pid, command in left)
    return (
        f"node --test left {len(left)} {noun} running: {shown}. "
        "They were stopped; a test must stop what it starts, on every path"
    )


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


def run_node_tests(files, cwd, timeout=300, part=None):
    command = ["node", "--test", "--test-reporter=tap", *files]
    if not files:
        return _failed(command, "No JS test files listed")
    missing = [f for f in files if not (Path(cwd) / f).exists()]
    if missing:
        return _failed(command, "Missing JS test files: " + ", ".join(missing))

    token = uuid.uuid4().hex
    proc = subprocess.Popen(
        command,
        cwd=cwd,
        env=_node_env(part, token),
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
        _stop_leftovers(token)
        return _failed(command, f"{stderr}\nnode --test timed out after {timeout}s", stdout)

    if left := _stop_leftovers(token):
        return _failed(command, f"{stderr}\n{left}", stdout)
    if proc.returncode == 0 and (problem := _problem_with_run(files, stdout)):
        return _failed(command, f"{stderr}\nnode --test proved nothing: {problem}", stdout)
    return subprocess.CompletedProcess(command, proc.returncode, stdout, stderr)
