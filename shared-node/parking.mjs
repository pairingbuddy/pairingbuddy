// The pure rule behind parking. A unit that waits on the human (its G:publish approval, a decision at a gate or a stop, a
// [HUMAN] task) never stops the work while other work exists: pb parks it, with its branch and run state kept, and goes
// on. Guarantee 1 is untouched: nothing parked is pushed or posted until the human approves it. No I/O.
//
// active: null with no unit open; else { unit, kind, waiting, busy, approved } where kind is what it would park as
//   ("publish", "decision", "human-task", "aside"), busy means a task is running in it (never interrupted), and approved
//   means its own G:publish is answered, so it publishes first.
// entries: the parked units, oldest first, each { id, unit, kind, waiting, approved, needsWork, parent }: parent is the
//   parked unit it stacks on locally (null when it stacks on nothing parked). settles: in auto mode pb settles it itself.
//   An entry may also carry work ("mend" or "rework": what its needed work is), dependents (how many later plan units depend
//   on it), and queued (true for a unit only queued for its first [HUMAN] task, never opened).
// planNext: the plan's next task past the parked units and the active one, as { unit, chain } (chain: the units it depends
//   on, nearest first), or null when the plan has none to start.
//
// No parked unit blocks the plan (principle 4): a unit that cannot get fully green keeps its green part, and the units that
// depend on it go on, stacked on its last green commit with a doubt saying what they lack (pb unit open).
//
// Returns { do: "park" }, { do: "switch", id }, { do: "plan-next" }, { do: "wait", waiting: [ids] }, or null when the
// normal next action stands.

// A parent that is parked, or open, is not published yet: its child waits.
const parentUnpublished = (entries, entry, active) => entry.parent !== null && entry.parent !== undefined && (entries.some((other) => other.unit === entry.parent) || active?.unit === entry.parent);

// Dependencies first: of entries equally close to merge, the one more later units depend on, then the older (a stable sort).
const firstOf = (entries, test) => [...entries].sort((a, b) => (b.dependents ?? 0) - (a.dependents ?? 0)).find(test);

// The parked unit to take up next, closest to merge first: an approved one whose parent is out (parents first, as they are
// older), then one that needs a mend, then a rework, then other work, then a set-aside unit or an answered decision.
const approvedReady = (entries, active) => firstOf(entries, (entry) => entry.kind === "publish" && entry.approved && !entry.needsWork && !parentUnpublished(entries, entry, active));
const NAMED_WORK = ["mend", "rework"];

// A unit set aside for pb's own failure (retryLater) is tried again only once no other work is left: other work first.
// Under auto a stuck unit pb settles (settles, progress rule 4) goes right after an approved one, its parent out first: it
// publishes its green work as a draft, so the units stacked on it can publish on top of it, and nothing waits behind it.
function actionable(entries) {
  const approved = approvedReady(entries, null);
  const settle = firstOf(entries, (entry) => entry.settles === true && !parentUnpublished(entries, entry, null));
  const work = (kind) => firstOf(entries, (entry) => entry.needsWork && (kind === null ? !NAMED_WORK.includes(entry.work) : entry.work === kind));
  // A [HUMAN] task that comes after unfinished units (later) waits on nobody now, and is not taken up either.
  const ready = firstOf(entries, (entry) => entry.kind !== "publish" && !entry.waiting && entry.retryLater !== true && entry.later !== true && entry.settles !== true);
  return approved ?? settle ?? work("mend") ?? work("rework") ?? work(null) ?? ready ?? null;
}

// The root of units held because the unit under them is not published: a parked unit other parked units stack on, itself
// stacked on nothing parked. pb can move it (a retry or a rebuild), and nothing on it can go out before it does, so it goes
// first (live: four units waited on one early unit nothing routed back to). Under auto a stuck root settles first anyway.
const isParent = (entries, entry) => entries.some((other) => other.parent === entry.unit);
const rootReady = (entries) => firstOf(entries, (entry) => (entry.parent ?? null) === null && isParent(entries, entry) && !entry.waiting && entry.later !== true);

export function parkingStep({ active, entries, planNext }) {
  if (active?.busy) return null;
  const take = approvedReady(entries, null) ?? rootReady(entries) ?? actionable(entries);
  const canStart = planNext !== null && planNext !== undefined;
  if (active?.waiting) {
    // With units already parked, the open one joins them, so everything waiting on the human is in one queue. Under auto a
    // stuck one with green work (settles) is set aside to settle even when nothing else is left.
    return take !== null || canStart || entries.length > 0 || active.settles === true ? { do: "park" } : null;
  }
  if (active) {
    // An open unit whose own approval is in publishes first; else an approved parked unit goes out at this task boundary.
    const approved = active.approved ? undefined : approvedReady(entries, active);
    return approved ? { do: "switch", id: approved.id } : null;
  }
  if (take !== null) return { do: "switch", id: take.id };
  if (canStart) return { do: "plan-next" };
  const retry = firstOf(entries, (entry) => entry.retryLater === true);
  if (retry !== undefined) return { do: "switch", id: retry.id };
  if (entries.length === 0) return null;
  return { do: "wait", waiting: entries.filter((entry) => entry.waiting).map((entry) => entry.id) };
}
