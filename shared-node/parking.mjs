// The pure rule behind parking. A unit that waits on the human (its G:publish approval, a decision at a gate or a stop, a
// [HUMAN] task) never stops the work while other work exists: pb parks it, with its branch and run state kept, and goes
// on. Guarantee 1 is untouched: nothing parked is pushed or posted until the human approves it. No I/O.
//
// active: null with no unit open; else { unit, kind, waiting, busy, approved } where kind is what it would park as
//   ("publish", "decision", "human-task", "aside"), busy means a task is running in it (never interrupted), and approved
//   means its own G:publish is answered, so it publishes first.
// entries: the parked units, oldest first, each { id, unit, kind, waiting, approved, needsWork, parent }: parent is the
//   parked unit it stacks on locally (null when it stacks on nothing parked).
//   An entry may also carry work ("mend" or "rework": what its needed work is), dependents (how many later plan units depend
//   on it), and queued (true for a unit only queued for its first [HUMAN] task, never opened).
// planNext: the plan's next task past the parked units and the active one, as { unit, chain } (chain: the units it depends
//   on, nearest first), or null when the plan has none to start.
// cap: the cap on unfinished units (shared-node/unfinished-cap.mjs); 0 or left out, no cap. At the cap no new unit opens.
//
// Returns { do: "park" }, { do: "switch", id }, { do: "plan-next" }, { do: "wait", waiting: [ids], capped? }, or null when
// the normal next action stands. capped: { count, cap } when the cap is why the plan's next unit did not open.
import { capHolds, unfinishedCount } from "./unfinished-cap.mjs";

// A parent that is parked, or open, is not published yet: its child waits.
const parentUnpublished = (entries, entry, active) => entry.parent !== null && entry.parent !== undefined && (entries.some((other) => other.unit === entry.parent) || active?.unit === entry.parent);

// Dependencies first: of entries equally close to merge, the one more later units depend on, then the older (a stable sort).
const firstOf = (entries, test) => [...entries].sort((a, b) => (b.dependents ?? 0) - (a.dependents ?? 0)).find(test);

// The parked unit to take up next, closest to merge first: an approved one whose parent is out (parents first, as they are
// older), then one that needs a mend, then a rework, then other work, then a set-aside unit or an answered decision.
const approvedReady = (entries, active) => firstOf(entries, (entry) => entry.kind === "publish" && entry.approved && !entry.needsWork && !parentUnpublished(entries, entry, active));
const NAMED_WORK = ["mend", "rework"];

// A unit set aside for pb's own failure (retryLater) is tried again only once no other work is left: other work first.
function actionable(entries) {
  const approved = approvedReady(entries, null);
  const work = (kind) => firstOf(entries, (entry) => entry.needsWork && (kind === null ? !NAMED_WORK.includes(entry.work) : entry.work === kind));
  // A [HUMAN] task that comes after unfinished units (later) waits on nobody now, and is not taken up either.
  const ready = firstOf(entries, (entry) => entry.kind !== "publish" && !entry.waiting && entry.retryLater !== true && entry.later !== true);
  return approved ?? work("mend") ?? work("rework") ?? work(null) ?? ready ?? null;
}

// The plan's next unit can start unless it depends on a unit that is unfinished: parked for a decision, a [HUMAN] task or
// set aside. A unit parked only to wait for its approval is finished, so its dependants stack on its branch.
function startable(planNext, blockers) {
  if (planNext === null || planNext === undefined) return false;
  return !(planNext.chain ?? []).some((name) => blockers.has(name));
}

// A unit parked on a decision with its code green (its last task ended on a green suite and nothing came after) is finished
// code too: its dependants stack on its branch, as they do on one waiting for its approval.
const unfinished = (entries) => new Set(entries.filter((entry) => entry.kind !== "publish" && entry.green !== true).map((entry) => entry.unit));

export function parkingStep({ active, entries, planNext, cap = 0 }) {
  if (active?.busy) return null;
  const take = actionable(entries);
  // Finish before starting: at the cap on unfinished units the plan's next unit does not open, whatever else holds.
  const count = unfinishedCount({ open: Boolean(active), entries });
  const capped = capHolds({ count, cap });
  if (active?.waiting) {
    const blockers = unfinished(entries);
    if (active.kind !== "publish" && active.green !== true) blockers.add(active.unit);
    // With units already parked, the open one joins them, so everything waiting on the human is in one queue.
    return take !== null || (!capped && startable(planNext, blockers)) || entries.length > 0 ? { do: "park" } : null;
  }
  if (active) {
    // An open unit whose own approval is in publishes first; else an approved parked unit goes out at this task boundary.
    const approved = active.approved ? undefined : approvedReady(entries, active);
    return approved ? { do: "switch", id: approved.id } : null;
  }
  if (take !== null) return { do: "switch", id: take.id };
  const canStart = startable(planNext, unfinished(entries));
  if (canStart && !capped) return { do: "plan-next" };
  const retry = firstOf(entries, (entry) => entry.retryLater === true);
  if (retry !== undefined) return { do: "switch", id: retry.id };
  if (entries.length === 0) return null;
  const waiting = entries.filter((entry) => entry.waiting).map((entry) => entry.id);
  return canStart ? { do: "wait", waiting, capped: { count, cap } } : { do: "wait", waiting };
}
