// Where the build routes a test next, whether that step's gate takes it, and every way pb reshapes a test's records
// between steps (the carry-over at an attempt's start, pb tdd recheck's reopen and its back-to-RED). One module, so the
// route and the gates read the same facts: no state pb leaves a test in routes it to a step that refuses it. Pure; no
// I/O. Live, build unit T14 Task 139 attempt 3: carry-over dropped a RED recorded with no commit and kept its committed
// GREEN, the build routed the test to RED, and the RED gate refused every try ("its GREEN is done") until the task stopped.
import { CYCLE_STEPS } from "./cycle-rules.mjs";
import { nextCycleStep } from "./cycle-next.mjs";

export { nextCycleStep };

// What a test's record keeps across attempts besides its committed steps: which test it is, and the human's answer.
const KEPT_FIELDS = ["selector", "humanAsked"];

const isDone = (record) => record?.done === true;
// The one conflict a route and the gates can fall into: words the refusal and the stop share.
const CONFLICT_WHY = "carry-over asked for RED, the RED gate says GREEN is done";

// What a cycle closed: RED and GREEN both done, or a covered pass. The one rule for a finished test, which pb status, the
// build's gates and the task's end (an edge gap's test, edge-behaviour.mjs) all read, so none of them can call a test
// finished that another calls open.
export const isClosedCycle = ({ red, green, covered } = {}) => isDone(covered) || (isDone(red) && isDone(green));

// Why the gate refuses step for test id, or null when it takes it. pb's RED and GREEN checkpoints apply it.
export function cycleRefusal(step, id, { red, green, covered } = {}, { cut = false } = {}) {
  if (cut) return `test ${id} was cut, so it gets no step`;
  if (step === "red" && isDone(green)) {
    return isDone(red) ? `test ${id} is finished: its GREEN is done` : `test ${id}: ${CONFLICT_WHY}. Its GREEN is recorded done and its RED is not, so the route and the gate read different facts: this is a pb bug, so report it`;
  }
  if (step === "green" && isDone(covered)) return `test ${id} is covered: it passed at RED after an earlier GREEN, so its GREEN is skipped`;
  if (step === "green" && !isDone(red)) return `test ${id} has no RED, so GREEN cannot stand on it`;
  return null;
}

// The refusal the test's next step would meet, or null when the route and the gate agree.
export function routeConflict(id, entry = {}, options = {}) {
  const step = nextCycleStep(entry, options);
  return step === null ? null : cycleRefusal(step, id, entry, options);
}

// Why one done cycle step does not carry over, or null when it does. facts: inBranch(sha) says whether a commit is still
// in the branch; testAtHead(selector) whether HEAD's test file declares the test.
function voidStep(step, entry, facts) {
  const record = entry[step];
  if (typeof record.sha === "string") return facts.inBranch(record.sha) ? null : `its commit ${record.sha.slice(0, 12)} is no longer in the branch`;
  // A RED that committed nothing stood on a test already at its HEAD (an earlier step wrote it): when the GREEN built on
  // it is committed, still in the branch, and HEAD still declares the test, its commits prove it, so it carries over.
  const provenByGreen = step === "red" && typeof record.head === "string" && facts.inBranch(record.head) && isDone(entry.green) && typeof entry.green.sha === "string" && facts.inBranch(entry.green.sha) && entry.selector !== undefined && facts.testAtHead(entry.selector);
  return provenByGreen ? null : "it was recorded with no commit";
}

// One test's record as the next attempt gets it, or null when nothing of it carries over, with each dropped done step and
// why. Only committed records carry over. A GREEN whose RED did not carry over goes with it (unless a covered pass stands
// for both), so the build routes the test to a RED the gate takes.
export function carriedRecordOf(entry, facts) {
  const done = CYCLE_STEPS.filter((step) => isDone(entry[step]));
  const why = done.map((step) => [step, voidStep(step, entry, facts)]).filter(([, reason]) => reason !== null);
  let steps = done.filter((step) => !why.some(([voided]) => voided === step));
  if (steps.includes("green") && !steps.includes("red") && !steps.includes("covered")) {
    why.push(["green", "its RED did not, so GREEN cannot stand on it"]);
    steps = steps.filter((step) => step !== "green");
  }
  const kept = KEPT_FIELDS.filter((field) => entry[field] !== undefined);
  const record = steps.length === 0 && !kept.includes("humanAsked") ? null : Object.fromEntries([...kept, ...steps].map((field) => [field, entry[field]]));
  const dropped = CYCLE_STEPS.filter((step) => why.some(([voided]) => voided === step));
  const named = dropped.map((step) => `its ${step === "covered" ? "covered" : step.toUpperCase()} record did not carry over to the attempt: ${why.find(([voided]) => voided === step)[1]}`);
  return { record, dropped, why: named.join("; ") };
}

// The stop when tests sent back to their RED and GREEN are still not built, the rebuilds stalled (ids, by perTest): a test the route
// sends to a step its gate refuses is named with that conflict, which no try can get past, never as tests not built alone.
export function rebuildStop(ids, perTest = {}) {
  const conflicts = ids.map((id) => routeConflict(id, perTest[id] ?? {})).filter((text) => text !== null);
  const built = `The build was about to finish with tests of this task not built (${ids.join(", ")}): they were sent back to their RED and GREEN until that stopped making progress, and are still not done.`;
  if (conflicts.length === 0) return { why: "tests not built", detail: built };
  return { why: CONFLICT_WHY, detail: `${built} No try could build them: ${conflicts.join("; ")}.` };
}

// A closed test pb tdd recheck found failing opens for its GREEN, keeping its RED (a covered test stands on its passed
// run as its RED). at: { stage, attempt, seq }.
export function reopenedRecord(entry, { stage, attempt, seq }) {
  const { green: _open, covered, ...kept } = entry;
  const red = covered === undefined ? kept.red : { ...covered, ...kept.red, done: true };
  return { ...kept, red: { ...red, done: true }, reopened: { stage, attempt, seq } };
}

// A test that is a placeholder again goes back to its RED: every cycle record goes, and its reopen with them.
export const backToRedRecord = (entry) => Object.fromEntries(Object.entries(entry).filter(([step]) => ![...CYCLE_STEPS, "reopened"].includes(step)));
