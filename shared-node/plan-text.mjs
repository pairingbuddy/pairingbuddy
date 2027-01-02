// Plan text rules: how a plan's checkboxes, headings and PR: lines read. Pure, with no imports, so the mod can load them
// (plan-boxes.mjs adds the file writer on top and re-exports these).
const CHECKBOX = /^\s*[-*+]\s+\[([ xX])\](.*)$/gm;
const BOLD = /^\*\*(.*)\*\*$/;

export const checkboxes = (text) =>
  [...text.matchAll(CHECKBOX)].map(({ 0: line, 1: mark, 2: label, index }) => ({ ticked: mark !== " ", label: label.trim(), markAt: index + line.indexOf("[") + 1 }));

// A box's label as a task title: the bold a plan puts around it is not part of the title.
export const boxLabel = (label) => label.replace(BOLD, "$1");

export const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const PR_PREFIX = /^PR:\s*/;
export const isPrHeading = (text) => PR_PREFIX.test(text);
export const headingName = (text) => text.replace(PR_PREFIX, "").trim();

// The "PR: <url> branch: <branch>" line pb publish writes under a unit's heading; capture 1 is the url, 2 the branch.
export const PR_LINE = /^PR:\s+(\S*)(?:\s+branch:\s+(\S+))?/;

// Every box in the whole text titled "title": what pb task end looks for, and what the plan parser counts.
export const boxesTitled = (text, title) => checkboxes(text).filter(({ label }) => boxLabel(label) === title);

// The index of the line holding the unit's heading, or -1. A "PR:" prefix on the heading is not part of its name.
export const unitHeadingIndex = (lines, unit) =>
  lines.findIndex((line) => {
    const heading = HEADING.exec(line);
    return heading !== null && headingName(heading[2]) === headingName(unit);
  });

// The boxes ({ label, ticked }) under the heading of a unit, up to the next heading of the same or a higher level. Null
// when the plan has no such heading.
export function boxesUnder(text, unit) {
  const lines = text.split("\n");
  const start = unitHeadingIndex(lines, unit);
  if (start === -1) return null;
  const level = HEADING.exec(lines[start])[1].length;
  const end = lines.findIndex((line, i) => i > start && (HEADING.exec(line)?.[1].length ?? Infinity) <= level);
  return checkboxes(lines.slice(start + 1, end === -1 ? undefined : end).join("\n")).map(({ label, ticked }) => ({ label: boxLabel(label), ticked }));
}

const HUMAN_TITLE = /^(?:Task\s+[^:\s]+:\s*)?\[HUMAN\]/; // [HUMAN] opens a title, or follows a leading "Task <id>:"
export const isHumanTitle = (title) => HUMAN_TITLE.test(title);

// The unit's [HUMAN] tasks still unticked: only a person does one and ticks its box, and pb publish refuses while any is left.
export const humanTasksLeft = (boxes) => (boxes ?? []).filter(({ label, ticked }) => !ticked && isHumanTitle(label)).map(({ label }) => label);

const UNTICKED_BOX = /^[-*+]\s+\[ \]/;

// The plan text with a task's markdown put into a unit: before the unit's first unticked task, so it runs next, or after
// its last task when every one is ticked. Throws when the plan has no such unit.
export function insertTaskInUnit(text, unit, taskText) {
  const lines = text.split("\n");
  const start = unitHeadingIndex(lines, unit);
  if (start === -1) throw new Error(`the plan has no unit ${unit}`);
  const level = HEADING.exec(lines[start])[1].length;
  const found = lines.findIndex((line, i) => i > start && (HEADING.exec(line)?.[1].length ?? Infinity) <= level);
  const end = found === -1 ? lines.length : found;
  const unticked = lines.findIndex((line, i) => i > start && i < end && UNTICKED_BOX.test(line));
  const added = taskText.replace(/\n+$/, "").split("\n");
  if (unticked !== -1) return [...lines.slice(0, unticked), ...added, "", ...lines.slice(unticked)].join("\n");
  let last = end - 1;
  while (last > start && lines[last].trim() === "") last -= 1;
  return [...lines.slice(0, last + 1), "", ...added, ...lines.slice(last + 1)].join("\n");
}

// The plan text with a new unit put in after the unit named: right after its section ("after": before the units that come
// later, its dependants among them), as a heading of the same kind (a PR: group stays in its tracer), or at the end of the
// plan's task area ("end") as a tracer of its own. unitText(heading) gives the new unit's markdown under heading's marks
// ("### " or "#### PR: "). Throws when the plan has no such unit.
export function insertUnit(text, unit, place, unitText) {
  const lines = text.split("\n");
  const start = unitHeadingIndex(lines, unit);
  if (start === -1) throw new Error(`the plan has no unit ${unit}`);
  const [, marks, name] = HEADING.exec(lines[start]);
  const after = place === "after";
  const level = after ? marks.length : 2;
  const from = after ? start : Math.max(0, lines.findLastIndex((line, i) => i < start && (HEADING.exec(line)?.[1].length ?? Infinity) <= 2));
  const found = lines.findIndex((line, i) => i > from && (HEADING.exec(line)?.[1].length ?? Infinity) <= level);
  let end = found === -1 ? lines.length : found;
  while (end > start + 1 && lines[end - 1].trim() === "") end -= 1;
  const heading = after && isPrHeading(name) ? `${marks} PR:` : "###";
  return [...lines.slice(0, end), "", ...unitText(heading).replace(/\n+$/, "").split("\n"), ...(end < lines.length ? [""] : []), ...lines.slice(end)].join("\n");
}

const BOX_LINE = /^(\s*)[-*+]\s+\[[ xX]\]\s*(.*)$/;

// The task whose box is titled `title`: its box line and the body under it, up to the next box at the same indent or less,
// or the next heading (the blank lines after it are not its). Null when no box has that title.
function taskBlock(lines, title) {
  const start = lines.findIndex((line) => {
    const box = BOX_LINE.exec(line);
    return box !== null && boxLabel(box[2].trim()) === title;
  });
  if (start === -1) return null;
  const indent = BOX_LINE.exec(lines[start])[1];
  let end = start + 1;
  while (end < lines.length && !HEADING.test(lines[end]) && !((BOX_LINE.exec(lines[end])?.[1].length ?? Infinity) <= indent.length)) end += 1;
  while (end > start + 1 && lines[end - 1].trim() === "") end -= 1;
  return { start, end, indent, ticked: !UNTICKED_BOX.test(lines[start].trimStart()) };
}

// The plan text with the task titled `title` replaced by taskText. Unchanged when no box has that title.
export function replaceTask(text, title, taskText) {
  const lines = text.split("\n");
  const block = taskBlock(lines, title);
  if (block === null) return text;
  return [...lines.slice(0, block.start), ...taskText.replace(/\n+$/, "").split("\n"), ...lines.slice(block.end)].join("\n");
}

// The plan text with the task titled `title` taken out, with the blank lines after it (pb retires a Mend whose markers
// are gone, unit-end.mjs mendTaskEdits). Unchanged when no box has that title.
export function removeTask(text, title) {
  const lines = text.split("\n");
  const block = taskBlock(lines, title);
  if (block === null) return text;
  let end = block.end;
  while (end < lines.length - 1 && lines[end].trim() === "") end += 1;
  return [...lines.slice(0, block.start), ...lines.slice(end)].join("\n");
}

// The plan text with the tasks titled `titles` taken out, and their markdown, for the unit that takes them on.
export function takeTasksOut(text, titles) {
  const lines = text.split("\n");
  return { text: titles.reduce(removeTask, text), tasks: titles.map((title) => taskBlock(lines, title)).map(({ start, end }) => lines.slice(start, end).join("\n")).join("\n\n") };
}

// The plan text with line added as the last paragraph of the unticked task titled `title`, so the task reads it whenever
// it opens. Null when no unticked box has that title.
export function withTaskLine(text, title, line) {
  const lines = text.split("\n");
  const block = taskBlock(lines, title);
  if (block === null || block.ticked) return null;
  return [...lines.slice(0, block.end), "", `${block.indent}  ${line}`, ...lines.slice(block.end)].join("\n");
}

// The name of the plan unit whose PR: line names branch: the heading nearest above that line. Null when no PR: line
// names it. A unit opened from its pull request (pb unit fix) knows only its branch; this is its name in the plan.
export function unitOfBranch(text, branch) {
  if (typeof branch !== "string" || branch === "") return null;
  let heading = null;
  for (const line of String(text ?? "").split("\n")) {
    const found = HEADING.exec(line);
    if (found) heading = headingName(found[2]);
    else if (PR_LINE.exec(line.trim())?.[2] === branch && heading) return heading;
  }
  return null;
}
