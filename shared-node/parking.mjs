// The pure rule behind parking. A unit that waits on the human (its G:publish approval, a decision at a gate or a stop, a
// [HUMAN] task) never stops the work while other work exists: pb parks it, with its branch and run state kept, and goes
// on. Guarantee 1 is untouched: nothing parked is pushed or posted until the human approves it. No I/O.
//
// active: null with no unit open; else { unit, kind, waiting, busy, approved } where kind is what it would park as
//   ("publish", "decision", "human-task", "aside"), busy means a task is running in it (never interrupted), and approved
//   means its own G:publish is answered, so it publishes first.
// entries: the parked units, oldest first, each { id, unit, kind, waiting, approved, needsWork, parent }: parent is the
//   parked unit it stacks on locally (null when it stacks on nothing parked).
// planNext: the plan's next task past the parked units and the active one, as { unit, chain } (chain: the units it depends
//   on, nearest first), or null when the plan has none to start.
//
// Returns { do: "park" }, { do: "switch", id }, { do: "plan-next" }, { do: "wait", waiting: [ids] }, or null when the
// normal next action stands.

// A parent that is parked, or open, is not published yet: its child waits.
const parentUnpublished = (entries, entry, active) => entry.parent !== null && entry.parent !== undefined && (entries.some((other) => other.unit === entry.parent) || active?.unit === entry.parent);

// The parked unit to take up next: an approved one whose parent is out (parents first, as they are older), then one that
// needs work, then a set-aside unit or an answered decision.
const approvedReady = (entries, active) => entries.find((entry) => entry.kind === "publish" && entry.approved && !entry.needsWork && !parentUnpublished(entries, entry, active));

// A unit set aside for pb's own failure (retryLater) is tried again only once no other work is left: other work first.
function actionable(entries) {
  const approved = approvedReady(entries, null);
  const work = entries.find((entry) => entry.needsWork);
  const ready = entries.find((entry) => entry.kind !== "publish" && !entry.waiting && entry.retryLater !== true);
  return approved ?? work ?? ready ?? null;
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

export function parkingStep({ active, entries, planNext }) {
  if (active?.busy) return null;
  const take = actionable(entries);
  if (active?.waiting) {
    const blockers = unfinished(entries);
    if (active.kind !== "publish" && active.green !== true) blockers.add(active.unit);
    // With units already parked, the open one joins them, so everything waiting on the human is in one queue.
    return take !== null || startable(planNext, blockers) || entries.length > 0 ? { do: "park" } : null;
  }
  if (active) {
    // An open unit whose own approval is in publishes first; else an approved parked unit goes out at this task boundary.
    const approved = active.approved ? undefined : approvedReady(entries, active);
    return approved ? { do: "switch", id: approved.id } : null;
  }
  if (take !== null) return { do: "switch", id: take.id };
  if (startable(planNext, unfinished(entries))) return { do: "plan-next" };
  const retry = entries.find((entry) => entry.retryLater === true);
  if (retry !== undefined) return { do: "switch", id: retry.id };
  return entries.length > 0 ? { do: "wait", waiting: entries.filter((entry) => entry.waiting).map((entry) => entry.id) } : null;
}
