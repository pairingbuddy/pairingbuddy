// What each row of the plan says about where the work is: the one rule the pane's PLAN block and the /pb-plan page both
// read, so the two never disagree. Pure; no I/O, no node: imports.
// Live, 2026-12-16: the open unit's task (a Mend from a review of an earlier tracer's PR) was in no plan unit's tasks, so the
// block anchored on the plan's first unticked task, in a parked unit, and nothing said what ran; parked units waiting on the
// human read as work queued.
import { cutAtWord } from "./lens-round.mjs";
import { taskDone } from "./plan.mjs";
import { firstUnticked, holdsBuilding, humanWords, STATE_SEPARATOR, unitWords, WAITING_ON_PERSON } from "./plan-window.mjs";
import { capHolds, capLine } from "./unfinished-cap.mjs";

// Each row's state, one fixed-width mark each: running now, waiting for the human (the FOR YOU row's ◆), queued (parked,
// to do, or not reached yet) and done.
export const ROW_MARKS = { now: "▸", waits: "◆", queued: "○", done: "✓" };
export const NOW_WORDS = "now";
export const NOTHING_RUNNING = "nothing running";
export const WAITS_WORDS = "waits for you";
const PUBLISHING_WORDS = "writing the pull request";

// A unit whose work is in: its PR is open or merged, or it was accepted as it is.
const DONE_STATES = new Set(["published", "accepted", "legacy"]);

// A task title's id ("Mend 2 in feat/x" of "Mend 2 in feat/x: resolve …", "Task 32" of "Task 32: Fetch …"); the whole
// title when it has none.
const TASK_ID = /^([^:]{1,60}):\s/;
export const taskId = (title) => TASK_ID.exec(String(title))?.[1] ?? String(title);

// The plan unit the open unit's record is: by its name, else the first under its tracer, else the one whose PR: line names
// its pull request (a unit opened from a review of that PR names only its branch). -1 when none is.
export function openUnitIndex(units, open, pr) {
  if (!open) return -1;
  const byName = units.findIndex((planned) => open.unit && planned.unit === open.unit);
  if (byName !== -1) return byName;
  const byTracer = units.findIndex((planned) => open.tracer && planned.tracer === open.tracer);
  if (byTracer !== -1) return byTracer;
  return units.findIndex((planned) => pr && planned.pr === pr);
}

const sameFile = (a, b) => typeof a === "string" && typeof b === "string" && a.replace(/^\.\//, "") === b.replace(/^\.\//, "");

// units, states: the plan's units and each one's state (plan.mjs unitStates); open: the open unit's record; openPr: its pull
// request; building: the title of the task the live code run builds; publishing: a live publish run writes the open unit's
// pull request; planPath: the plan shown; waiting: the names of the parked units that wait on the human.
// Returns the units to draw, each unit and task with its row state and words; now: { unit, task } of the task running now
// (task null for a unit whose pull request is being written); next: the task to come when nothing runs; running; open: the
// open unit's record resolved to its plan unit.
// The run's task is now: the plan's unticked task of that title, else, for an open unit whose tasks are not this plan's (one
// opened from a review), a row of its own after its plan unit's tasks, or under a heading of its own, first, when no plan
// unit is it. A run whose task is in no plan and with no open unit marks nothing.
// cap: { count, cap } of the cap on unfinished units (unfinished-cap.mjs). While it holds, a task in a unit not open is not
// next, since no new unit opens: capped is that { count, cap } then, for the first line to say.
export function planNow({ units = [], states = [], open, openPr, building, publishing = false, planPath, waiting = [], cap } = {}) {
  const at = openUnitIndex(units, open, openPr);
  const resolved = open && at !== -1 ? { ...open, unit: units[at].unit } : open;
  const shaped = units.map((unit, index) => ({ ...unit, state: states[index], tasks: [...unit.tasks] }));
  let now = null;
  const planned = building ? shaped.findIndex((unit) => unit.tasks.some((task) => !taskDone(task) && task.title === building)) : -1;
  if (planned !== -1) now = { unit: planned, task: shaped[planned].tasks.findIndex((task) => !taskDone(task) && task.title === building) };
  else if (building && open && !sameFile(open.plan, planPath)) {
    const own = { title: building, checked: false, human: false, body: "", added: true };
    if (at !== -1) now = { unit: at, task: shaped[at].tasks.push(own) - 1 };
    else {
      shaped.unshift({ unit: open.unit || open.branch || "the open unit", tracer: null, pr: openPr ?? null, tasks: [own], added: true });
      now = { unit: 0, task: 0 };
    }
  } else if (publishing && at !== -1) now = { unit: at, task: null };
  const reached = firstUnticked(units);
  const waits = new Set(waiting);
  // A heading of the run's own is added only when no plan unit is the open one, so `at` still points at it otherwise.
  const drawn = shaped.map((unit, index) => {
    const tasks = unit.tasks.map((task, t) => ({ ...task, ...taskRow(task, now !== null && now.unit === index && now.task === t, reached) }));
    const holdsNow = now !== null && now.unit === index;
    const words = unitWords(unit.state, (at !== -1 && index === at) || holdsBuilding(unit, building), publishing);
    if (holdsNow) return { ...unit, tasks, row: "now", words: now.task === null ? PUBLISHING_WORDS : NOW_WORDS };
    if (waits.has(unit.unit)) return { ...unit, tasks, row: "waits", words: WAITS_WORDS };
    const done = DONE_STATES.has(unit.state) || (unit.state === undefined && unit.tasks.length > 0 && unit.tasks.every(taskDone));
    return { ...unit, tasks, row: done ? "done" : "queued", words };
  });
  const running = Boolean(building) || publishing;
  const next = running ? null : nextTask(drawn);
  // Finish before starting: the next task is in a new unit, and the cap holds new work.
  const heldByCap = next !== null && capHolds(cap ?? {}) && !(resolved && at !== -1 && next.unit === at);
  return { units: drawn, now, running, next: heldByCap ? null : next, open: resolved, ...(heldByCap ? { capped: { count: cap.count, cap: cap.cap } } : {}) };
}

// A task's row: done when ticked, now for the run's task, waits for you for the [HUMAN] task the plan stands on, else
// queued, a later [HUMAN] task still saying it needs a person, a skipped one that it was skipped.
function taskRow(task, isNow, reached) {
  if (task.checked) return { row: "done", words: "" };
  if (isNow) return { row: "now", words: NOW_WORDS };
  const human = humanWords(task, reached);
  if (human === WAITING_ON_PERSON) return { row: "waits", words: WAITS_WORDS };
  return { row: "queued", words: human };
}

// The task pb takes up next when nothing runs: the first unticked, unskipped task of a unit not done and not waiting on the
// human. A unit whose first such task is a [HUMAN] one is the human's until it is done, so pb passes it over.
function nextTask(units) {
  for (const [u, unit] of units.entries()) {
    if (unit.row === "waits" || unit.row === "done" || unit.state === "parked") continue;
    const t = unit.tasks.findIndex((task) => !taskDone(task));
    if (t !== -1 && !unit.tasks[t].human) return { unit: u, task: t };
  }
  return null;
}

// The PLAN block's first line when nothing runs: "nothing running · next: <task id>", or, while the cap on unfinished units
// holds new work, "nothing running · no new unit: 3 unfinished, cap 3"; cut at a word to `width` with an ellipsis, never
// ending on its separator; null while a task runs.
export function nothingRunningLine(plan, width) {
  if (plan.running) return null;
  const next = plan.next && plan.units[plan.next.unit].tasks[plan.next.task];
  const said = next ? `next: ${taskId(next.title)}` : plan.capped ? capLine(plan.capped) : null;
  const whole = said ? `${NOTHING_RUNNING}${STATE_SEPARATOR}${said}` : NOTHING_RUNNING;
  if (!(width > 0) || [...whole].length <= width) return whole;
  if (width <= 1) return "…";
  const cut = cutAtWord(whole, width - 1).replace(/\s*·$/, "").trimEnd();
  return `${cut}…`;
}
