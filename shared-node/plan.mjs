// Plan parser: turns plan markdown into units (one per PR: group, or per tracer that has no PR group) with their tasks.
// It does no I/O itself: it imports only the plan-text heading, title and unit name
// rules, so the titles and names it reports are the ones pb task end and pb publish look for.
import { boxesTitled, boxLabel, checkboxes, HEADING, headingName, isPrHeading, PR_LINE } from "./plan-text.mjs";

// A plan path as posix normalise reads it, for the cases a plan path takes: "." segments and repeated slashes drop, "a/.." folds.
function normalised(path) {
  const absolute = path.startsWith("/");
  const parts = [];
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    const foldsPrevious = part === ".." && parts.length > 0 && parts.at(-1) !== "..";
    if (foldsPrevious) parts.pop();
    else if (part !== ".." || !absolute) parts.push(part); // a ".." above an absolute root drops
  }
  const joined = parts.join("/");
  return absolute ? `/${joined}` : joined || ".";
}

const FENCE = /^\s*(```|~~~)/;
const LEGACY_LINE = /^Legacy: accepted\s*$/;
const DEPENDS_LINE = /^Depends on:\s*(.+?)\s*$/;
// A unit that merges to main, lands the plan or releases says so under its heading (Promotes: main, Promotes: release v2):
// its human step then waits for every other unit (human-step.mjs). Declared, never guessed from words.
const PROMOTES_LINE = /^Promotes:\s*\S/;
const TRACER_LEVEL = 3;
const TRACER_INTRO_LINE = /^\*\*(Goal|Verification):\*\*\s*(.+?)\s*$/;
const SECTION_LEVEL = 2;
const TASKS_SECTION = "Tasks";
const NON_TASK_SECTIONS = ["Requirements", "Architecture"];
import { isHumanTitle } from "./plan-text.mjs";

// The line pb human task done writes under a task's box (plan-boxes.mjs HAND_DONE_LINE), alone on its body line.
const HAND_DONE = /^Done by hand: accepted$/m;
// The line a skip writes there (plan-boxes.mjs withSkipped): the human's, or pb's own park (liftedParks lifts it).
const SKIPPED = /^Skipped by (the human|pb):/m;
// The line pb unit merge writes under a merge task's box once the merge is recorded and the suite green (plan-boxes.mjs
// MERGED_BY_PB_LINE): the task is pb's own, so it needs no task record.
const MERGED_BY_PB = /^Merged by pb:/m;

export { isHumanTitle };

// A level-1/2 heading opens a section; the task area is ## Tasks, or without it everything but Requirements and Architecture.
function inTaskArea(section, hasTasks) {
  return hasTasks ? section === TASKS_SECTION : !NON_TASK_SECTIONS.includes(section);
}

function isTasksHeading(heading) {
  return heading?.level === SECTION_LEVEL && heading.text === TASKS_SECTION;
}

// A heading line as { level, text }, or null for any other line.
function headingOf(line) {
  const match = HEADING.exec(line);
  return match && { level: match[1].length, text: match[2] };
}

// Every line with whether it is a fence line or inside a fenced code block (``` or ~~~); fenced lines hide headings and boxes.
function linesWithFences(text) {
  let fence = null;
  return text.split("\n").map((line) => {
    const marker = FENCE.exec(line)?.[1];
    if (!marker) return { line, fenced: fence !== null };
    if (fence === null) fence = marker[0];
    else if (marker[0] === fence) fence = null;
    return { line, fenced: true };
  });
}

// The task body: lines with the common indentation removed and blank ends trimmed.
function bodyText(bodyLines) {
  const first = bodyLines.findIndex((line) => line.trim());
  if (first === -1) return "";
  const last = bodyLines.findLastIndex((line) => line.trim());
  const kept = bodyLines.slice(first, last + 1);
  const common = Math.min(...kept.filter((line) => line.trim()).map((line) => /^\s*/.exec(line)[0].length));
  return kept.map((line) => line.slice(common)).join("\n");
}

const isIndented = (line) => /^\s/.test(line);

// A unit waiting for its first box: its name and the PR: (with its branch) / Legacy / Depends on / Promotes / Adds lines seen under its heading.
// When a unit has more than one Depends on line the first wins: dependsOn keeps it, and the other checks judge it;
// repeatedDepends only records that a later line was seen, so the repeat is reported as a problem.
const opening = (name, direct, headingLine) => ({ name, direct, headingLine, pr: null, legacy: false, dependsOn: null, repeatedDepends: false, promotes: false });

// What a heading opens: { direct, name } for a PR: group (direct false) or a level-3 tracer (direct true), or null when it
// opens neither. The name may be empty.
function unitHeading({ level, text }) {
  if (isPrHeading(text)) return { direct: false, name: headingName(text) };
  return level === TRACER_LEVEL ? { direct: true, name: headingName(text) } : null;
}

// Records the PR: / Legacy / Promotes / Depends on lines seen under a pending unit's heading.
function notePendingLine(pending, line) {
  const [, pr, branch] = PR_LINE.exec(line) ?? [];
  if (pr) Object.assign(pending, { pr, branch });
  if (LEGACY_LINE.test(line)) pending.legacy = true;
  if (PROMOTES_LINE.test(line)) pending.promotes = true;
  const dependsOn = DEPENDS_LINE.exec(line)?.[1];
  if (!dependsOn) return;
  if (pending.dependsOn) pending.repeatedDepends = true;
  else pending.dependsOn = dependsOn;
}

// Records a tracer's Goal or Verification line, as written, while its intro is open.
function noteIntroLine(intro, line) {
  const [, label, words] = TRACER_INTRO_LINE.exec(line) ?? [];
  if (label) intro[label.toLowerCase()] = words;
}

// A task body runs through blank and indented lines; a non-indented line, including a top-level fence, ends it.
function continuesBody(line) {
  return !line.trim() || isIndented(line);
}

// A task as the plan reports it: with its unit and tracer.
const taskInUnit = ({ unit, tracer }, { title, body }) => ({ unit, tracer, title, body });

// Whether a plan task is done with, the one reader of it: its box is ticked (by pb at the task's end, or by the human for a
// [HUMAN] task or with pb human task done), or the human skipped it. Every plan view, verb and the mod reads it here.
export const taskDone = ({ checked, skipped }) => checked === true || skipped === true;

// The titles of the tasks the human recorded with pb human task done, which pb never reviewed: the one reader of the mark.
export const handDoneTitles = (tasks) => (tasks ?? []).filter((task) => task.handDone).map(({ title }) => title);

// Whether the human's own record of a task stands: pb human task done's mark, or a [HUMAN] task's ticked box.
export const humanRecorded = (task) => task.handDone === true || (task.mergedByPb === true && task.checked === true) || (task.human && task.checked === true);

// A task still to do: unticked, and not one the human held or dropped.
const isPending = (task) => !taskDone(task);
export const pendingTasks = (unit) => (unit?.tasks ?? []).filter(isPending);
const firstUncheckedTask = (unit) => unit.tasks.find(isPending);

// The first unchecked task in document order with its unit and tracer, or null when every task is checked.
function firstUnchecked(units) {
  for (const unit of units) {
    const task = firstUncheckedTask(unit);
    if (task) return taskInUnit(unit, task);
  }
  return null;
}

// The values that occur more than once, each with its count.
function repeats(values) {
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].filter(([, count]) => count > 1);
}

// One problem per task title that more than one box in the plan carries, counted the way pb task end counts them.
function duplicateTitleProblems(units, text) {
  const titles = new Set(units.flatMap(({ tasks }) => tasks.map(({ title }) => title)));
  return [...titles]
    .map((title) => [title, boxesTitled(text, title).length])
    .filter(([, count]) => count > 1)
    .map(([title, count]) => `${count} tasks are titled "${title}"; task titles identify tasks, so each must be unique`);
}

// One problem per unit name used more than once, naming the unit once with its count.
function duplicateUnitProblems(units) {
  return repeats(units.map(({ unit }) => unit)).map(([name, count]) => `${count} units are named "${name}"; unit names identify units, so each must be unique`);
}

// One problem per unit whose Depends on names no unit of the plan, naming the unit and the missing dependency.
function unknownDependencyProblems(units, position) {
  return units
    .filter(({ dependsOn }) => dependsOn && !position.has(dependsOn))
    .map(({ unit, dependsOn }) => `the unit "${unit}" depends on "${dependsOn}", which is not a unit of the plan`);
}

// One problem per unit with more than one Depends on line, naming the unit.
function repeatedDependencyProblems(units, repeatedDepends) {
  return units
    .filter((unit) => repeatedDepends.has(unit))
    .map(({ unit }) => `the unit "${unit}" has more than one Depends on line; a unit depends on at most one unit`);
}

// One problem per unit whose Depends on names the unit itself.
function selfDependencyProblems(units) {
  return units
    .filter(({ unit, dependsOn }) => dependsOn === unit)
    .map(({ unit }) => `the unit "${unit}" depends on itself`);
}

// One problem per unit whose Depends on names a unit that comes later in the plan.
// Unknown names fall out because their position is undefined, and undefined > n is false.
function laterDependencyProblems(units, position) {
  return units
    .filter(({ unit, dependsOn }) => position.get(dependsOn) > position.get(unit))
    .map(({ unit, dependsOn }) => `the unit "${unit}" depends on "${dependsOn}", which comes later in the plan; a dependency must come first`);
}

// The names of the units a unit's Depends on lines lead to, nearest first; a loop or an unknown name ends the walk.
function dependencyNames(units, unit) {
  const names = [];
  for (let at = unit; at?.dependsOn && !names.includes(at.dependsOn); at = units.find((u) => u.unit === at.dependsOn)) names.push(at.dependsOn);
  return names;
}

// A tracer's number and letter (T8a, TB8a, Tracer 8a: "8", "a"), or null when its name carries no letter after the number.
const LETTERED_TRACER = /^(?:Tracer\s+|TB|T)(\d+)([a-z])(?![a-z0-9])/;
const letteredTracer = (unit) => {
  const [label, number, letter] = LETTERED_TRACER.exec(unit.tracer ?? unit.unit ?? "") ?? [];
  return label ? { label, number, letter } : null;
};

// The notices for a unit opening after a parked, unpublished unit of the same tracer number with an earlier letter (T8a
// before T8b) that no Depends on line leads it to: it opens on the base without that work. A notice, never a stop: the
// letters may be only names. parked: the names of the parked units.
export function letterChainNotices(units, unitName, parked) {
  const unit = units.find((u) => u.unit === unitName);
  const own = unit && letteredTracer(unit);
  if (!own) return [];
  const chain = dependencyNames(units, unit);
  return units
    .filter((earlier) => parked.includes(earlier.unit) && !earlier.pr && !chain.includes(earlier.unit))
    .map((earlier) => ({ earlier, tracer: letteredTracer(earlier) }))
    .filter(({ tracer }) => tracer?.number === own.number && tracer.letter < own.letter)
    .map(({ earlier, tracer }) => `unit "${unitName}" (${own.label}) follows "${earlier.unit}" (${tracer.label}), which is parked and not published, but no Depends on line leads it there: it opens on the base without that work. If it builds on "${earlier.unit}", add "Depends on: ${earlier.unit}" under its heading and open it again, or the two pull requests duplicate work and conflict at merge`);
}

// A plan is written so pb runs it start to end with no human: the one [HUMAN] task it may hold is its last, the final
// human verification. One problem per [HUMAN] task before the plan's last task. A writing check for the plan check (pb plan
// next --dry-run), never a stop: a plan already running keeps its [HUMAN] tasks.
export function humanTaskProblems(units) {
  const tasks = units.flatMap((unit) => unit.tasks);
  return tasks
    .slice(0, -1)
    .filter((task) => task.human)
    .map(({ title }) => `the task "${title}" needs a person before the plan's end; give its work to pb, or move what truly needs a person into the plan's one final [HUMAN] task`);
}

// Format problems, by group: placement (a box outside any tracer, or directly under a tracer that also has PR: groups),
// duplicates (task titles, unit names), dependencies (unknown, self, later, repeated Depends on line, missing) and an empty plan.
function formatProblems(strays, misplacedUnits, units, repeatedDepends, text) {
  const problems = strays.map((title) => `the task "${title}" is not under a tracer`);
  for (const { tracer, tasks } of misplacedUnits) {
    for (const { title } of tasks) problems.push(`the task "${title}" is under the tracer "${tracer}" but outside its PR: groups`);
  }
  const found = strays.length + [...misplacedUnits, ...units].reduce((sum, { tasks }) => sum + tasks.length, 0);
  if (found === 0) problems.push("the plan has no tasks");
  const position = new Map(units.map(({ unit }, index) => [unit, index]));
  return [
    ...problems,
    ...duplicateUnitProblems(units),
    ...unknownDependencyProblems(units, position),
    ...repeatedDependencyProblems(units, repeatedDepends),
    ...selfDependencyProblems(units),
    ...laterDependencyProblems(units, position),
    ...duplicateTitleProblems(units, text),
  ];
}

export function parsePlan(text) {
  const units = [];
  const strays = [];
  const directUnits = []; // { opened, owner } for each unit a tracer heading opened
  const repeatedDepends = new Set(); // opened units that had a second Depends on line
  const groupedTracers = new Set(); // tracer occurrences (not names) that own PR: groups
  const tracers = []; // each tracer's name with its Goal and Verification lines, for the plan page
  let intro = null; // the tracer whose heading is the last one seen, until any other heading
  let tracer = null;
  let unit = null;
  let pending = null;
  let section = null;
  let openBody = null;
  const lines = linesWithFences(text);
  const hasTasks = lines.some(({ line, fenced }) => !fenced && isTasksHeading(headingOf(line)));
  const openUnit = (waiting, owner) => {
    const opened = { unit: waiting.name, tracer: owner?.name ?? null, pr: waiting.pr, legacy: waiting.legacy, dependsOn: waiting.dependsOn, headingLine: waiting.headingLine, ...(waiting.branch ? { branch: waiting.branch } : {}), ...(waiting.promotes ? { promotes: true } : {}), tasks: [] };
    units.push(opened);
    if (waiting.repeatedDepends) repeatedDepends.add(opened);
    if (waiting.direct) directUnits.push({ opened, owner });
    else if (owner) groupedTracers.add(owner);
    return opened;
  };
  const closeBody = () => {
    if (openBody) openBody.task.body = bodyText(openBody.lines);
    openBody = null;
  };
  for (const [index, { line, fenced }] of lines.entries()) {
    const heading = fenced ? null : headingOf(line);
    const [box] = fenced || isIndented(line) ? [] : checkboxes(line);
    if (openBody && continuesBody(line)) {
      openBody.lines.push(line);
      continue;
    }
    closeBody();
    if (heading && heading.level <= SECTION_LEVEL) {
      section = heading.text;
      tracer = null;
      unit = null;
      pending = null;
    }
    if (heading) intro = null;
    if (!inTaskArea(section, hasTasks)) continue;
    const opens = heading && unitHeading(heading);
    if (opens) {
      const { direct, name } = opens;
      if (direct) {
        tracer = { name };
        intro = { name, goal: null, verification: null };
        tracers.push(intro);
      }
      pending = direct || tracer ? opening(name, direct, index) : null; // a PR: group with no tracer opens no unit; any unit heading ends the previous one
      unit = null;
    }
    if (pending && !fenced) notePendingLine(pending, line);
    if (intro && !fenced) noteIntroLine(intro, line);
    if (!box) continue;
    if (!unit && pending) unit = openUnit(pending, tracer);
    const title = boxLabel(box.label);
    if (!unit) {
      strays.push(title);
      continue;
    }
    const task = { title, checked: box.ticked, human: isHumanTitle(title), body: "" };
    unit.tasks.push(task);
    openBody = { task, lines: [] };
  }
  closeBody();
  for (const task of units.flatMap((u) => u.tasks)) {
    if (HAND_DONE.test(task.body)) task.handDone = true;
    if (MERGED_BY_PB.test(task.body)) task.mergedByPb = true;
    if (!task.checked && SKIPPED.test(task.body)) task.skipped = true;
  }
  const misplaced = directUnits.filter(({ owner }) => groupedTracers.has(owner)).map(({ opened }) => opened);
  const unitsOut = units.filter((u) => !misplaced.includes(u));
  return { units: unitsOut, tracers, next: firstUnchecked(unitsOut), problems: formatProblems(strays, misplaced, unitsOut, repeatedDepends, text) };
}

// Titles of the tasks recorded for a unit: the open unit's records count only for that unit, in the same plan (paths compare normalised).
function recordedTitles(unit, plan, openUnit) {
  const matches = openUnit?.unit === unit.unit && typeof openUnit.plan === "string" && normalised(openUnit.plan) === normalised(plan);
  return new Set((matches ? openUnit.tasks : []).map((task) => task.title));
}

// Titles of the checked non-human tasks of a unit that have no record: a box ticked by hand earns nothing, but a [HUMAN] task is the human's to tick.
// A task the human recorded with pb human task done needs no record either.
const handTicked = (unit, recorded) => unit.tasks.filter((task) => task.checked && !task.human && !humanRecorded(task) && !recorded.has(task.title)).map((task) => task.title);

// What a hand-ticked stop adds: the hand-ticked task titles, and the unchecked titles when every unchecked task is a human's.
function handTickedStop(unit, recorded) {
  const stop = { tasks: handTicked(unit, recorded) };
  const unchecked = unit.tasks.filter(isPending);
  if (unchecked.every(({ human }) => human)) stop.humanLeft = unchecked.map(({ title }) => title);
  return stop;
}

// The per-unit state:
//   published   - the unit has a PR: line, and no fix unit open on that pull request has a task of it left to do (open).
//   open        - it has unchecked, unskipped tasks and every checked non-human one has a record.
//   hand-ticked - it has a checked non-human task with no record, next to unchecked ones.
//   accepted    - it is fully checked and marked Legacy: accepted, or the human skipped every agent task in it.
//   unpublished - it is fully checked, has an agent task, and every agent task is recorded (human tasks need no record).
//   legacy      - it is fully checked and an agent task has no record, or it has no agent task.
//   parked      - (unitStates only) pb set it aside, with its records, while it waits on the human.
function unitState(unit, recorded, openUnit) {
  if (unit.pr) return openUnit?.fixOf === unit.pr && unit.tasks.some(isPending) ? "open" : "published";
  if (unit.tasks.some(isPending)) return handTicked(unit, recorded).length > 0 ? "hand-ticked" : "open";
  if (unit.legacy) return "accepted";
  const kept = unit.tasks.filter((task) => !task.skipped);
  // A unit whose every task the human skipped, or skipped all but ticked [HUMAN] ones, has nothing to publish.
  if (kept.length < unit.tasks.length && kept.every((task) => task.human)) return "accepted";
  const agentTasks = kept.filter((task) => !task.human);
  return agentTasks.length > 0 && agentTasks.every((task) => recorded.has(task.title) || humanRecorded(task)) ? "unpublished" : "legacy";
}

// The state of every unit, in order, under the same records planStep uses. A unit in parked (the names of the units pb
// set aside while they wait on the human, with their records) is "parked": the plan steps past it. A parked unit blocks
// none that depend on it (principle 4): they go on, stacked on its last green commit.
export function unitStates(units, { plan, openUnit, parked = [] }) {
  return units.map((unit) => (parked.includes(unit.unit) && openUnit?.unit !== unit.unit ? "parked" : unitState(unit, recordedTitles(unit, plan, openUnit), openUnit)));
}

// When the plan stops at a [HUMAN] task in a unit nobody opened yet, the plan's next task past it, in a later unit: what pb
// builds while those wait for the human. It steps past any
// number of such units in a row (audit, 2026-12-13: two [HUMAN] units in a row left nothing found). Null when there is none.
export const stepPastHuman = (units, context, stop) => stepPastHumans(units, context, stop).next;

// The same, with the [HUMAN] stops it stepped past ({ unit, title } each), so each can wait in the human's queue.
export function stepPastHumans(units, context, stop) {
  const humans = [];
  let current = stop;
  for (let tries = 0; tries <= units.length && current?.reason === "human" && context.openUnit?.unit !== current.unit; tries += 1) {
    humans.push({ unit: current.unit, title: current.title });
    const names = humans.map(({ unit }) => unit);
    const stepped = planStep(units, { ...context, parked: [...(context.parked ?? []), ...names] });
    if (stepped.next) return { next: stepped.next, humans };
    current = stepped.stop;
  }
  return { next: null, humans: [] };
}

// pb run open --plan's precondition (progress rule 3): the refusal it gives when the open unit cannot take a task of the
// plan's unit `unit`, or null. It is another unit, from another plan, or a unit opened with no plan that already holds a
// task. With no unit open there is nothing to take it: pb run open names pb unit open first.
export function unitTakesProblem(openUnit, unit, plan) {
  if (openUnit === null || openUnit === undefined) return null;
  if (openUnit.unit != null) {
    if (openUnit.unit !== unit) return `the open unit is "${openUnit.unit}", but the plan's next task is in "${unit}", so no run was opened. Publish or close the open unit first`;
    if (normalised(openUnit.plan ?? "") !== normalised(plan ?? "")) return `the open unit "${openUnit.unit}" is from ${openUnit.plan}, but the plan's next task is from ${plan}, so no run was opened. Publish or close the open unit first`;
    return null;
  }
  return (openUnit.tasks ?? []).length > 0 ? "the open unit already holds a task that is not from a plan, so no run was opened. Publish or close it first" : null;
}

// The pure rule behind pb plan next: which task is next and whether anything stops the plan. The step is the first unit
// with work left that the open unit can take (unitTakesProblem), so with a unit of this plan open pb plan next names its
// own work, never a task pb run open refuses. An open unit that takes none (one of another plan) has no say in the plan.
const withWork = (state) => state !== "published" && state !== "accepted" && state !== "parked";

export function planStep(units, context) {
  const states = unitStates(units, context);
  const candidates = units.filter((_, i) => withWork(states[i]));
  if (candidates.length === 0) return { next: null, stop: null };
  const taken = candidates.find((candidate) => unitTakesProblem(context.openUnit, candidate.unit, context.plan) === null) ?? candidates[0];
  const at = units.indexOf(taken);
  const [unit, state] = [units[at], states[at]];
  if (state === "open") {
    const task = firstUncheckedTask(unit);
    if (task.human) return { next: null, stop: { reason: "human", unit: unit.unit, title: task.title, body: task.body } };
    return { next: taskInUnit(unit, task), stop: null };
  }
  const stop = { reason: state, unit: unit.unit };
  if (state === "hand-ticked") Object.assign(stop, handTickedStop(unit, recordedTitles(unit, context.plan, context.openUnit)));
  return { next: null, stop };
}
