// The numbers of the tasks pb writes into a plan, "<Kind> N in <unit>: ..." (Rework from a settled answer, questions.mjs
// reworkTask; Mend for a red full suite or a merge's marked conflicts, unit-end.mjs mendTask and conflictMendTask). A task
// title identifies its task (D12), so each such task takes the number after the highest one of its kind the unit has
// anywhere pb keeps titles: the plan, ticked or not, the unit's done tasks, its settled reworks and the rework ledger. A
// count of any one of them can fall behind the plan (a unit's record starts again when it is opened again), and then the
// new title repeats a ticked one (live, 2026-12-24). A plan an older pb left holding such a repeat is renumbered here.
import { chainOf, ledgerKeyOf, readReworkLedger } from "./rework-ledger.mjs";
import { boxesTitled, boxLabel } from "./plan-text.mjs";
import { parsePlan } from "./plan.mjs";

const PB_TITLE = /^(Rework|Mend) (\d+) in /;
const titleOf = (text) => String(text ?? "").split("\n\n")[0];

// One past the highest N of the titles "<kind> N in ...", or 1 when none is of that kind.
export function nextTaskNumber(kind, titles) {
  return 1 + (titles ?? []).reduce((highest, title) => {
    const found = PB_TITLE.exec(String(title ?? ""));
    return found !== null && found[1] === kind ? Math.max(highest, Number(found[2])) : highest;
  }, 0);
}

// Every task title pb knows of for the unit: planTitles (its tasks in the plan), its done tasks, the tasks its settled
// reworks run as, and the tasks its rework ledger chain recorded.
export function knownTaskTitles(root, unit, planTitles = []) {
  const done = (unit?.tasks ?? []).map(({ title }) => titleOf(title));
  const reworks = (unit?.questions ?? []).map(({ rework }) => rework).filter((title) => typeof title === "string");
  const ledger = chainOf(readReworkLedger(root), ledgerKeyOf(unit)).entries.map(({ task }) => task);
  return [...planTitles, ...done, ...reworks, ...ledger].filter((title) => typeof title === "string" && title !== "");
}

const UNTICKED_BOX = /^\s*[-*+]\s+\[ \]\s*(.*)$/;

// The text with the first unticked box titled `from` titled `to`.
function retitled(text, from, to) {
  const lines = text.split("\n");
  const at = lines.findIndex((line) => {
    const box = UNTICKED_BOX.exec(line);
    return box !== null && boxLabel(box[1].trim()) === from;
  });
  if (at === -1) return text;
  lines[at] = lines[at].replace(from, () => to);
  return lines.join("\n");
}

// A pb-made repeat renumbered: within a unit, a Rework or Mend title on one ticked box and on unticked ones, and on no box
// outside the unit. Each unticked one takes the next number of its kind in the unit. Any other repeat is a person's, left
// for the plan check to refuse. Returns the text and each { unit, from, to }.
export function renumberPbRepeats(text) {
  let current = text;
  const renamed = [];
  for (const unit of parsePlan(text).units) {
    const taken = unit.tasks.map(({ title }) => title);
    for (const title of new Set(taken)) {
      const found = PB_TITLE.exec(title);
      const same = unit.tasks.filter((task) => task.title === title);
      if (found === null || same.length < 2 || boxesTitled(text, title).length !== same.length) continue;
      if (same.filter(({ checked }) => checked).length !== 1) continue;
      for (let left = same.length - 1; left > 0; left -= 1) {
        const to = title.replace(PB_TITLE, `${found[1]} ${nextTaskNumber(found[1], taken)} in `);
        current = retitled(current, title, to);
        taken.push(to);
        renamed.push({ unit: unit.unit, from: title, to });
      }
    }
  }
  return { text: current, renamed };
}

// The unit's record with each renamed task followed: the latest settled rework that ran as `from` (the one that wrote the
// repeat) runs as `to`; an earlier one is the ticked task's and keeps its title. The same object when nothing changed.
// The rework ledger's entries and the done tasks are the ticked task's, so they keep theirs.
export function withRenamedTasks(unit, renamed) {
  const name = unit?.unit ?? unit?.branch;
  let questions = unit?.questions ?? [];
  for (const { unit: of, from, to } of renamed) {
    if (of !== name) continue;
    const at = questions.findLastIndex(({ settled, rework }) => settled === "rework" && rework === from);
    if (at !== -1) questions = questions.map((question, i) => (i === at ? { ...question, rework: to } : question));
  }
  return questions === (unit?.questions ?? []) ? unit : { ...unit, questions };
}
