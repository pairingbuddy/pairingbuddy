// A stall: with no human to answer, the session ended its turn while pb's next step was its own, after the Stop hook had
// told it again as often as it tells (hooks/stop.mjs). Pure, no node: imports, so the mod can import it. The views read a
// standing stall as the question waiting on the human, so STATUS, the band and the alert say WAITING FOR YOU with the step
// it stopped on, until the run moves past it.
import { plainName } from "./plain-names.mjs";

// The gate-like id a stall stands under in needsHuman.
export const STALL_GATE = "stall";

// What the human does about a stall.
export const GO_ON_LINE = "Tell it to go on, or say why it should not.";

// pb verbs that take a second word, so the step names the whole verb.
const TWO_WORD = new Set(["gate", "task", "unit", "stage", "run", "plan", "question", "pr", "refactor", "spike", "tdd", "guidance", "config", "artifact"]);

// The step after a publish, and the words the action for it opens with (shared-node/next-unit.mjs), so a stall there names it.
export const NEXT_UNIT_STEP = "open the next unit";
export const NEXT_UNIT_LEAD = `The unit is published and the plan has tasks left: ${NEXT_UNIT_STEP}.`;

// The step an action names, short: the workflow it starts by its plain name, else the pb verb it runs, else its first sentence.
export function stepOf(action) {
  const text = String(action ?? "");
  if (text.startsWith(NEXT_UNIT_LEAD)) return NEXT_UNIT_STEP;
  const workflow = /pairingbuddy:([a-z0-9-]+)/.exec(text);
  if (workflow) return plainName(workflow[1]) ?? workflow[1];
  const verb = /\bpb(?:\.mjs)? ([a-z-]+)(?: ([a-z-]+))?/.exec(text);
  if (verb) return `pb ${verb[1]}${verb[2] && TWO_WORD.has(verb[1]) ? ` ${verb[2]}` : ""}`;
  return text.split(/(?<=\.)\s/)[0];
}

// What pb status says of a standing stall: the step, the action it stopped on, and what the human does.
export const stallReport = (stall) => ({ step: stepOf(stall.action), action: stall.action, at: stall.at, what: `The session stalled at: ${stepOf(stall.action)}. ${GO_ON_LINE}` });

const seqOf = (at, fallback) => (Number.isFinite(Date.parse(at)) ? Date.parse(at) : fallback);

const stallWait = (stall) => ({ gate: STALL_GATE, why: `the session stalled at: ${stepOf(stall.action)}`, detail: stall.action, options: [GO_ON_LINE], seq: seqOf(stall.at, 1) });

// The ledger's last stall while it stands: recorded at the ledger's last write, so nothing has moved the run since.
export const standingStall = (ledger) => {
  const last = Array.isArray(ledger?.stalls) ? ledger.stalls.at(-1) : undefined;
  return last && last.seq === ledger.seq ? last : undefined;
};

// The file under .pairingbuddy/run/ that keeps the stall of a unit open with no run, which has no ledger to keep it.
export const UNIT_STALL_FILE = "stall.json";

// Where an open unit is: its branch and how many tasks it has recorded. A task that ends or a new unit moves it.
export const unitStallKey = (unitFile) => `${String(unitFile?.branch)} ${Array.isArray(unitFile?.tasks) ? unitFile.tasks.length : 0}`;

// Where a stall after a publish is: no unit open, before the plan's next one opens.
export const BETWEEN_UNITS = "between units";

// A unit's stall stands while the unit is open where it stopped; one between units, while no unit is open.
export const standingUnitStall = (unitStall, unitFile) =>
  unitStall && typeof unitStall.action === "string" && unitStall.unit === (unitFile ? unitStallKey(unitFile) : BETWEEN_UNITS) ? unitStall : undefined;

// A run's ledger, as against the wait a view reads with no run open (a unit's stall), which is marked noRun.
export const isRun = (ledger) => Boolean(ledger) && ledger.noRun !== true;

// The ledger as the views read it: a standing stall, while no stop stands and no gate asks, is the question waiting on the
// human. With no run, the open unit's stall (run/stall.json) is read the same way.
export function withStall(ledger, { unitStall, unitFile } = {}) {
  if (!ledger) {
    const stall = standingUnitStall(unitStall, unitFile);
    return stall ? { noRun: true, needsHuman: stallWait(stall) } : ledger;
  }
  if (ledger.stop || ledger.needsHuman) return ledger;
  const stall = standingStall(ledger);
  return stall ? { ...ledger, needsHuman: stallWait(stall) } : ledger;
}
