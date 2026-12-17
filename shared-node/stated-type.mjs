// The task type a task states for itself: a plan task's "Type: <type>" line, which the planner wrote and the human approved
// with the plan, the line the human's typed answer at G:type added (withStatedType), or the line pb writes into a task it
// makes itself and whose type it knows (pbTypeLine: a Mend of a red suite). Only a type among `types` counts; anything
// else, or no such line, gives null. The last line that names a type counts, so the human's answer, added last, stands
// over any line before it. A stated type settles the classification: intake runs no classifier and no lens on it, and
// G:type passes on it.
const TYPE_LINES = /^[\s>*-]*\**Type\**\s*:\s*\**\s*`?([a-z_]+)`?(.*)$/gim;

const namedLines = (task, types) => [...String(task ?? "").matchAll(TYPE_LINES)].filter((match) => types.includes(match[1]));

export function statedType(task, types) {
  return namedLines(task, types).at(-1)?.[1] ?? null;
}

// The line the human's typed answer at G:type adds, and the task with it: an earlier such line goes, so the newest answer
// is the one the task states.
const HUMAN_TYPE = "(your answer at G:type)";
const humanTypeLine = (type) => `Type: ${type} ${HUMAN_TYPE}`;

export function withStatedType(task, type) {
  const own = String(task ?? "").split("\n").filter((line) => !line.endsWith(HUMAN_TYPE)).join("\n").trimEnd();
  return `${own}\n\n${humanTypeLine(type)}`;
}

// The line pb writes into a task it makes itself, whose type it knows: "Type: bug_fix (pb's own: <why>)".
const PB_TYPE = "(pb's own:";
export const pbTypeLine = (type, why) => `Type: ${type} ${PB_TYPE} ${why})`;

// Who stated the task's type: "human" (the answer at G:type), "pb" (a task pb wrote), "plan" (the approved plan's line, in a
// run with a plan), "task" (the task's own line, in a run with no plan: a single task the human wrote), or null when the
// task states none. G:type records it with the type it passed on.
export function statedTypeSource(task, types, plan) {
  const rest = namedLines(task, types).at(-1)?.[2];
  if (rest === undefined) return null;
  if (rest.trim().endsWith(HUMAN_TYPE)) return "human";
  if (rest.trim().startsWith(PB_TYPE)) return "pb";
  return typeof plan?.path === "string" && plan.path !== "" ? "plan" : "task";
}

// The type a run's task states and who stated it, { type, by }, or null: the evidence G:type passes on in place of a
// classification, and the reason intake ran none (skipped-steps.mjs).
export function statedOf({ task, plan }, types) {
  const type = statedType(task, types);
  return type === null ? null : { type, by: statedTypeSource(task, types, plan) };
}
