// Every stop code the CLI can write, with no imports, so the mod can load it too.
// Why a stage's own script may stop the run. A script has no shell, so this is how a stop reaches the ledger.
export const STAGE_STOP_REASONS = {
  "agent-budget": "agent-budget: the stage spawned its maxAgents, and a re-run keeps every test already done",
  "tests-red": "tests-red: the full suite fails, and refactoring, the review's fixes and a stage's last commit go on only from green tests; no earlier step can be run again to mend it",
  "step-failed": "step-failed: a step of the stage failed past its retries, or pb had no usable answer to it, and a re-run keeps every test already done",
};

// Stop codes the CLI writes itself; STOP_CODES adds the stage stops.
export const MISSING_ARTIFACT = "missing-artifact";
export const COMMIT_FAILED = "commit-failed";
// test-config.json cannot run the task's tests: no runner takes a test file, or its runner cannot select one test.
export const CONFIG_CANNOT_RUN = "config-cannot-run";
export const HUMAN_STOPPED = "human-stopped";
// pb publish failed with no progress (limits.mjs): another attempt is past it.
export const ATTEMPT_CAP = "attempt-cap";
// pb's own check of a step's tests failed in a way that says nothing of the step's work: a runner it could not start, or
// pb's proof that a passing test can fail left the tree changed. No retry of the step mends that, so the run stops at once
// and spends no try (2026-12-05). A run past its timeout is the step's own red run, feedback to its next try.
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
// The remote refused the push: someone else pushed commits the unit does not have. Whose commits stand is the human's.
export const BLOCKED = "blocked";
export const STOP_CODES = [PB_CRASH, MISSING_ARTIFACT, CHECK_FAILED, COMMIT_FAILED, CONFIG_CANNOT_RUN, HUMAN_STOPPED, ATTEMPT_CAP, GATE_OFF, PB_CHANGED, TESTS_NOT_BUILT, BLOCKED, ...Object.keys(STAGE_STOP_REASONS)];

// pb is strict only at the edges (docs/design/strict-at-the-edges.md): a stop is either a decision that is the human's
// to make, at the build's end, the task's end or publish, or pb unable to go on at all. A check inside a step is feedback
// to the step's next try, never a stop. Every code is in exactly one list (tests/js/failure-scenarios.test.mjs). What pb
// does first with a stop (retry, park, or hold) is another question: auto-route.mjs STOP_ROUTES.
export const DECISION_STOPS = [HUMAN_STOPPED, "tests-red", TESTS_NOT_BUILT, BLOCKED];
export const CANNOT_GO_ON_STOPS = [PB_CRASH, GATE_OFF, PB_CHANGED, MISSING_ARTIFACT, COMMIT_FAILED, CONFIG_CANNOT_RUN, CHECK_FAILED, "agent-budget", ATTEMPT_CAP, "step-failed"];
