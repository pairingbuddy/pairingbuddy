// The one rule under auto (docs/design/strict-at-the-edges.md, the top rule): the session never ends a turn, waits or asks
// the human while any work can move. Every hold a run can be in has an automatic route here, and the run waits on the human
// only when pb has shown that nothing can go on. Pure, with no imports but the stop codes, so the mod can load it.
//
// Routes:
// - RETRY: pb stage fail clears the stop (or the crash) and the stage runs again; past AUTO_CLEARS the unit is set aside.
// - PARK: the unit is set aside (pb unit park, nothing pushed) so the next independent unit goes on; with none, the run
//   waits on the human with one queue.
// - HARD: only the human moves the run on: their own stop, a guard that is off, a run pb cannot read, their own changes.
import {
  ATTEMPT_CAP, BLOCKED, CHECK_FAILED, COMMIT_FAILED, COMMIT_PLAN_UNUSABLE, GATE_OFF, HUMAN_STOPPED, MISSING_ARTIFACT, NO_SELECTOR_TEMPLATE, PB_CRASH,
  PR_LABEL_MISSING, TESTS_NOT_BUILT,
} from "./stop-codes.mjs";

export const RETRY = "retry";
export const PARK = "park";
export const HARD = "hard";

// How many times under auto one stage's stop or crash is cleared and the stage run again before its unit is set aside.
export const AUTO_CLEARS = 3;
// How many times the Stop hook may tell the same step on the same state before pb takes it for a loop and sets the unit aside.
export const LOOP_LIMIT = 3;

// Every stop code pb writes (shared-node/stop-codes.mjs STOP_CODES), once.
export const STOP_ROUTES = {
  [PB_CRASH]: RETRY,
  [MISSING_ARTIFACT]: RETRY,
  [CHECK_FAILED]: RETRY,
  [COMMIT_PLAN_UNUSABLE]: RETRY,
  [COMMIT_FAILED]: RETRY,
  "agent-budget": RETRY,
  [ATTEMPT_CAP]: RETRY,
  "step-failed": RETRY,
  "relay-unread": RETRY,
  // pb cannot run one test with this config, and a rerun changes nothing: a decision on the config.
  [NO_SELECTOR_TEMPLATE]: PARK,
  // A red full suite at a stage's end is run again first: one flaky run must not set a unit aside for the night.
  "tests-red": RETRY,
  [TESTS_NOT_BUILT]: PARK,
  [BLOCKED]: PARK,
  [PR_LABEL_MISSING]: PARK,
  [HUMAN_STOPPED]: HARD,
  [GATE_OFF]: HARD,
};

// Every other way a run can hold for the human, besides a stop.
export const HOLD_ROUTES = {
  // A pb verb failed with a bug in pb: cleared like a stop, and the step runs again.
  crash: RETRY,
  // A stage whose workflow ended without finishing or stopping (shared-node/stage-liveness.mjs): cleared like a crash.
  "dead-stage": RETRY,
  // The question whether to go on past the human's own stop, and their stop answer at a gate: their word, kept.
  "human-stopped-question": HARD,
  "answered-stop": HARD,
  // The human answered a gate in a way only their typed line finishes (approve after redo, a changed config).
  "answered-gate": PARK,
  // A gate waiting for the human's answer, the config gate among them.
  gate: PARK,
  // A refusal pb handed the human a line for, and a finishing verb pb refused on this same state.
  "human-line": PARK,
  refused: PARK,
  // The Stop hook told the same step on the same state LOOP_LIMIT times: whatever it is, it does not move.
  loop: PARK,
  // The ledger does not read, or its seal does not match: pb cannot tell what the run is.
  unreadable: HARD,
  // The human's own uncommitted changes: pb never moves them, so it cannot set the unit aside or open another.
  "own-changes": HARD,
};

export const HOLD_KINDS = ["stop", ...Object.keys(HOLD_ROUTES)];

export const routeOf = (hold) => (hold.kind === "stop" ? (STOP_ROUTES[hold.code] ?? PARK) : (HOLD_ROUTES[hold.kind] ?? PARK));

// hold: { kind, code?, why? } or null; clears: how many times this stage's stop was cleared already; park: "park" when
// setting the unit aside lets other work go on (the parking rule), else null. The human's own uncommitted changes are no
// reason to wait: setting a unit aside never touches them.
// Returns null (the normal next action stands), { do: "retry" }, { do: "park" } or { do: "wait", why }.
export function autoDecide({ hold, clears = 0, park = null }) {
  if (hold === null || hold === undefined) return null;
  const route = routeOf(hold);
  if (route === HARD) return { do: "wait", why: hold.why ?? hold.kind };
  if (route === RETRY && clears < AUTO_CLEARS) return { do: "retry" };
  return park === "park" ? { do: "park" } : { do: "wait", why: hold.why ?? hold.kind };
}
