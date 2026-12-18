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
// A draft label the repo does not have: the approved draft cannot change between publish retries, so the run stops at
// once and the draft is written again.
export const PR_LABEL_MISSING = "pr-label-missing";
// pb's own check of a step's tests failed in a way that says nothing of the step's work: a runner it could not start, a
// run past the runner's timeout naming no test, a runner error naming no test even in its whole run. No retry of the step
// mends that, so the run stops at once and spends no try (2026-12-05).
export const CHECK_FAILED = "check-failed";
// The views' own stop: no ledger holds it. They read it from the marker hooks/gate-watch.mjs leaves (shared-node/gate-off.mjs).
export const GATE_OFF = "gate-off";
// The views' stop for a pb verb that failed with a bug in pb: no ledger holds it (shared-node/crash.mjs).
export const PB_CRASH = "pb-crash";
// The views' stop, and a hold of the run, while the session runs another pb build than the CLI it calls: the checkout moved
// under it. No ledger holds it: shared-node/session-build.mjs leaves a marker, and a restart on the new build lifts it.
export const PB_CHANGED = "pb-changed";
// Tests of the task the build could not close, after its own tries and one more round at its end: the human decides
// what the test should check, or cuts it (the build's end, docs/design/strict-at-the-edges.md).
export const TESTS_NOT_BUILT = "tests-not-built";
// A step said twice that only the human (or another step) can clear what blocks it: the human's word is the way on.
export const BLOCKED = "blocked";
// A check was red at a stage's start, and pb could not mend it: the commit that turned it red is not pb's own, pb cannot
// name it, pb's own revert or fix left it red, or the same check failed the same way at the same HEAD before
// (shared-node/check-red.mjs). The stop names the check, its error and the commit; the same inputs fail the same way.
export const CHECK_RED = "check-red";
export const STOP_CODES = [PB_CRASH, MISSING_ARTIFACT, CHECK_FAILED, COMMIT_PLAN_UNUSABLE, COMMIT_FAILED, NO_SELECTOR_TEMPLATE, HUMAN_STOPPED, PR_LABEL_MISSING, GATE_OFF, PB_CHANGED, TESTS_NOT_BUILT, BLOCKED, CHECK_RED, ...Object.keys(STAGE_STOP_REASONS)];

// pb is strict only at the edges (docs/design/strict-at-the-edges.md): a stop is either a decision that is the human's
// to make, at the build's end, the task's end or publish, or pb unable to go on at all. A check inside a step is feedback
// to the step's next try, never a stop. Every code is in exactly one list (tests/js/failure-scenarios.test.mjs).
export const DECISION_STOPS = [HUMAN_STOPPED, "tests-red", TESTS_NOT_BUILT, BLOCKED, PR_LABEL_MISSING, CHECK_RED];
export const CANNOT_GO_ON_STOPS = [PB_CRASH, GATE_OFF, PB_CHANGED, MISSING_ARTIFACT, COMMIT_PLAN_UNUSABLE, COMMIT_FAILED, NO_SELECTOR_TEMPLATE, CHECK_FAILED, "agent-budget", "attempt-cap", "step-failed", "relay-unread"];
