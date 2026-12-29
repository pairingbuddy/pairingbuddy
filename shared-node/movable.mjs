// The one predicate for "this parked unit can move now". The cap chooser and the parking rule (shared-node/parked.mjs
// entryFacts, read by parking.mjs and park-route.mjs) take a unit up only when it holds, and pb unit switch releases, the
// same things the run's own check reads after the switch (shared-node/next-action.mjs, through auto-route.mjs holdFrom).
// Live, 2026-12-17: a unit set aside on a line only the human types, answered with words in place of the line, was named
// "can go on now"; the switch brought its kept line back, and the very next status parked it again on that line.
// Pure, with no node: imports.
//
// state: { entry, ledger, answered?, refusal?, crashed?, rebuilt? }
// - entry: the parked entry (kind, goOn, held, selfFault).
// - ledger: the parked run's { stop, needsHuman }, or null with no run.
// - answered: { answer, gate } of a gate the human answered that still blocks (gates.mjs answeredGate), or undefined.
// - refusal: the refusal the unit was set aside on (run/human-wait.json), or null.
// - crashed: a crash is recorded in the parked run.
// - rebuilt: pb changed since the unit stopped (auto-route.mjs retryOnNewBuild).
// - conflictsLeft: its branch still holds conflicts a base merge left that its tasks could not resolve.
// - typePinned: its run waits at G:type on a Mend whose type pb knows, so pb answers that question itself.
import { holdFrom, retryLater } from "./auto-route.mjs";

const PUBLISH_GATE = "G:publish";
const TYPE_GATE = "G:type";

// Whether taking the unit up clears what it holds of its own: the human said go on, pb takes its own failure up again,
// pb changed since it stopped, pb cleared a stop whose cause is gone at its HEAD (staleCleared, stale-stop.mjs), or pb set
// it aside for another unit (nobody was asked anything). A gate's open question, and the human's answer at one, are
// released only by the human: their go-on after their own stop at a gate is their answer there (pb unit switch approves it).
export function releasedBySwitch(entry, { rebuilt = false } = {}) {
  if (entry?.kind === "aside") return true;
  return entry?.kind === "decision" && (entry.goOn === true || entry.staleCleared !== undefined || retryLater(entry) || rebuilt === true);
}

// The state as pb unit switch leaves it: a released unit's stop, crash, kept refusal and pb's own hold go (pb stage fail
// clears the stop and the crash, the refusal file goes); an unanswered G:publish question goes for every unit, since gate
// eval asks it again with what stands now; and a G:type question on a Mend whose type pb pins goes, since pb answers it
// (unit-end.mjs pinnedRoute).
export function afterSwitch(state) {
  const released = releasedBySwitch(state.entry, state);
  const ledger = state.ledger ?? null;
  const asked = ledger?.needsHuman ?? null;
  return {
    ...state,
    entry: released ? { ...state.entry, held: false } : state.entry,
    ledger: ledger === null ? null : { ...ledger, stop: released ? null : ledger.stop ?? null, needsHuman: asked?.gate === PUBLISH_GATE || (asked?.gate === TYPE_GATE && state.typePinned === true) ? null : asked },
    answered: state.entry?.goOn === true && state.answered?.answer === "stop" ? undefined : state.answered,
    refusal: released ? null : (state.refusal ?? null),
    crashed: released ? false : state.crashed === true,
  };
}

const hasLines = (refusal) => Array.isArray(refusal?.lines) && refusal.lines.length > 0;

// The facts the one failure pattern reads (auto-route.mjs holdFrom), from a state: the same facts next-action.mjs reads
// from the run folder once the unit is back.
export function holdFacts({ ledger, answered, refusal, crashed }) {
  return {
    crashed: crashed === true ? "a pb verb" : undefined,
    crashDetail: "pb crashed in the unit's run",
    silentStage: null,
    goOnGate: null,
    answered: ledger?.needsHuman ? undefined : answered,
    held: ledger?.stop ? { code: ledger.stop.code, text: ledger.stop.why ?? ledger.stop.reason ?? "" } : null,
    needsHuman: ledger?.needsHuman ? { gate: ledger.needsHuman.gate, reason: ledger.needsHuman.reason } : null,
    humanLine: hasLines(refusal),
    refusal: () => (refusal && !hasLines(refusal) && refusal.verb ? refusal : undefined),
  };
}

// Why the unit still waits once it is taken up, or null when it can move: the hold the run reads after the switch, or a
// hold pb set that the run does not show (the entry's held: a loop, a crash past its reruns) and no go-on released.
export function stillHeld(state) {
  const after = afterSwitch(state);
  // Conflicts its tasks could not resolve stay on its branch until the human resolves them (park-route.mjs parkingFacts).
  if (after.conflictsLeft === true) return "its base merge left conflicts marked that its tasks could not resolve";
  const hold = holdFrom(holdFacts(after));
  if (hold !== null) return hold.why;
  return after.entry?.held === true ? "pb set it aside on a hold of its own, until the human says go on" : null;
}

export const movableNow = (state) => stillHeld(state) === null;
