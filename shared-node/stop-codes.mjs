// Every stop code the CLI can write, with no imports, so the mod can load it too.
// Why a stage's own script may stop the run. A script has no shell, so this is how a stop reaches the ledger.
export const STAGE_STOP_REASONS = {
  "agent-budget": "agent-budget: the stage spawned its maxAgents, and a re-run keeps every test already done",
  "attempt-cap": "attempt-cap: the stage reached its cap of fix attempts, see pb status for the attempts and lessons",
  "tests-red": "tests-red: the full suite fails, and refactoring, the review's fixes and a stage's last commit go on only from green tests; no earlier step can be run again to mend it",
  "step-failed": "step-failed: a step of the stage failed past its retries, and a re-run keeps every test already done",
  // pb had no usable answer of its own: the runner never ran the command on any rerun, or the answer lacked what the stage needed. No step failed and nothing changed.
  "relay-unread": "relay-unread: pb had no usable answer to a step of the stage after every rerun (the runner never ran the command, or the answer lacked what the stage needed), so it stopped before acting on it; a re-run keeps every test already done",
};

// Stop codes the CLI writes itself; STOP_CODES adds the stage stops.
export const MISSING_ARTIFACT = "missing-artifact";
export const COMMIT_PLAN_UNUSABLE = "commit-plan-unusable";
export const COMMIT_FAILED = "commit-failed";
export const NO_SELECTOR_TEMPLATE = "no-selector-template";
export const HUMAN_STOPPED = "human-stopped";
export const ATTEMPT_CAP = "attempt-cap";
// A test that passes at RED before any code: no retry can change that, so the CLI stops at the first one.
export const RED_PASSES = "red-passes";
// A draft label the repo does not have: the approved draft cannot change between publish retries, so the run stops at
// once and the draft is written again.
export const PR_LABEL_MISSING = "pr-label-missing";
// A stage that would finish with changes made during the run still uncommitted: ones no step listed, which pb never
// commits, or ones a step listed whose commit failed (shared-node/leftovers.mjs).
export const UNCOMMITTED = "uncommitted";
// pb's own check of a step's tests failed in a way that says nothing of the step's work: a runner it could not start, a
// run past the runner's timeout naming no test, a runner error naming no test even in its whole run. No retry of the step
// mends that, so the run stops at once and spends no try (2026-12-05).
export const CHECK_FAILED = "check-failed";
// A runner whose output never names a test, failing or not: pb cannot tell a test that fails for the wrong reason from
// one that fails on its assertion, so a RED it cannot judge stops at once as a config problem, spending no try. The fix is
// the runner's reporter in test-config.json, often proposed (shared-node/runner-names.mjs).
export const RUNNER_NAMES_NO_TEST = "runner-names-no-test";
// The views' own stop: no ledger holds it. They read it from the marker hooks/gate-watch.mjs leaves (shared-node/gate-off.mjs).
export const GATE_OFF = "gate-off";
// The views' stop for a pb verb that failed with a bug in pb: no ledger holds it (shared-node/crash.mjs).
export const PB_CRASH = "pb-crash";
export const STOP_CODES = [PB_CRASH, MISSING_ARTIFACT, UNCOMMITTED, CHECK_FAILED, RUNNER_NAMES_NO_TEST, COMMIT_PLAN_UNUSABLE, COMMIT_FAILED, NO_SELECTOR_TEMPLATE, HUMAN_STOPPED, RED_PASSES, PR_LABEL_MISSING, GATE_OFF, ...Object.keys(STAGE_STOP_REASONS)];
