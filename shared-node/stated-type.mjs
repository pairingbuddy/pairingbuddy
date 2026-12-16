// The task type a task states for itself: a plan task's "Type: <type>" line, which the planner wrote and the human approved
// with the plan, or the line the human's typed answer at G:type added (withStatedType). Only a type among `types` counts;
// anything else, or no such line, gives null. The last line that names a type counts, so the human's answer, added last,
// stands over any line before it.
const TYPE_LINES = /^[\s>*-]*\**Type\**\s*:\s*\**\s*`?([a-z_]+)`?/gim;

export function statedType(task, types) {
  const named = [...String(task ?? "").matchAll(TYPE_LINES)].map((match) => match[1]).filter((type) => types.includes(type));
  return named.at(-1) ?? null;
}

// The line the human's typed answer at G:type adds, and the task with it: an earlier such line goes, so the newest answer
// is the one the task states.
const HUMAN_TYPE = "(your answer at G:type)";
const humanTypeLine = (type) => `Type: ${type} ${HUMAN_TYPE}`;

export function withStatedType(task, type) {
  const own = String(task ?? "").split("\n").filter((line) => !line.endsWith(HUMAN_TYPE)).join("\n").trimEnd();
  return `${own}\n\n${humanTypeLine(type)}`;
}
