// What a re-plan reads: the plan's section headings plus only its unchecked tasks (each with its indented lines).
const TASK_LINE = /^- \[( |x|X)\] /;

export function replanInput(planText) {
  const sections = String(planText)
    .split("\n")
    .filter((line) => /^#{2,6} /.test(line));
  const unchecked = taskBlocks(planText)
    .filter((block) => !block.checked)
    .map((block) => block.lines.join("\n"));
  return { sections, unchecked };
}

const PLAN_STAGES = ["brainstorm-requirements", "plan-architecture", "decompose-tracer-bullets", "sequence-tasks"];

export function planStages() {
  return [...PLAN_STAGES];
}

// A re-plan skips the brainstorm and runs from plan-architecture onward.
export function replanStages() {
  return PLAN_STAGES.slice(PLAN_STAGES.indexOf("plan-architecture"));
}

// A task block is its task line plus the indented lines after it; a blank line inside it stays when an indented line follows.
function taskBlocks(planText) {
  const blocks = [];
  let open = null;
  let blanks = [];
  for (const line of String(planText).split("\n")) {
    if (TASK_LINE.test(line)) {
      open = { lines: [line], checked: !line.startsWith("- [ ] ") };
      blocks.push(open);
      blanks = [];
    } else if (open && /^\s+\S/.test(line)) {
      open.lines.push(...blanks, line);
      blanks = [];
    } else if (open && line.trim() === "") {
      blanks.push(line);
    } else {
      open = null;
      blanks = [];
    }
  }
  return blocks;
}

const numberedKey = (block) => /\*\*Task (\d+)/.exec(block.lines[0])?.[1];
const taskKey = numberedKey;

// A key for every block: its task number, else its task line; a repeated key gets an occurrence suffix.
function keyedBlocks(blocks, matchedLines = new Set()) {
  const counts = new Map();
  let ordinal = 0;
  return blocks.map((block) => {
    const unnumbered = numberedKey(block) === undefined;
    const byLine = unnumbered && block.checked && matchedLines.has(block.lines[0]);
    // The ordinal counts every unnumbered task not matched by its line text, checked or not, so checking or dropping an open one does not shift it.
    const position = unnumbered && !byLine ? ++ordinal : 0;
    const base = byLine ? `line ${block.lines[0]}` : (numberedKey(block) ?? (block.checked ? `unnumbered ${position}` : block.lines[0]));
    const n = (counts.get(base) ?? 0) + 1;
    counts.set(base, n);
    return { key: n === 1 ? base : `${base}#${n}`, block };
  });
}

// First lines of unnumbered checked tasks present in both the original and the re-plan.
function commonCheckedLines(originalBlocks, replannedBlocks) {
  const lines = (blocks) => new Set(blocks.filter((b) => b.checked && numberedKey(b) === undefined).map((b) => b.lines[0]));
  const replanned = lines(replannedBlocks);
  return new Set([...lines(originalBlocks)].filter((l) => replanned.has(l)));
}

// Merge a re-planned plan into the original: checked tasks come back from the original byte for byte.
export function mergeReplan(planText, replannedText) {
  const tasks = taskBlocks(planText);
  if (tasks.length > 0 && tasks.every((b) => b.checked)) return { plan: String(planText), notes: [] };
  const replannedTasks = taskBlocks(replannedText);
  const matchedLines = commonCheckedLines(tasks, replannedTasks);
  const entries = keyedBlocks(tasks, matchedLines);
  const originals = new Map(entries.filter((e) => e.block.checked).map((e) => [e.key, e.block]));
  const previous = new Map(entries.map((e, i) => [e.key, entries[i - 1]?.block]));
  const notes = [];
  let plan = String(replannedText);
  const seen = new Set();
  const replanned = keyedBlocks(replannedTasks, matchedLines);
  if (replanned.length === 0 && !/^#{1,6} /m.test(plan)) notes.push("The re-plan return is not plan text");
  for (const { key, block } of replanned) {
    const original = originals.get(key);
    if (!original) continue;
    seen.add(key);
    const text = block.lines.join("\n");
    const originalText = original.lines.join("\n");
    if (text !== originalText) notes.push(`Task ${key}: an edit to a checked task was discarded`);
    plan = plan.replace(text, () => originalText);
  }
  for (const [key, original] of originals) {
    if (seen.has(key)) continue;
    notes.push(`Task ${key}: a checked task dropped by the re-plan was kept`);
    plan = insertDropped(plan, key, original.lines, previous.get(key));
  }
  return { plan: restorePrHeadings(planText, plan), notes };
}

// Put a dropped checked task back before the first task with a higher number, or at the end.
function insertDropped(planText, key, blockLines, previousBlock) {
  const lines = planText.split("\n");
  const after = previousBlock && !/^\d+$/.test(key) ? lines.indexOf(previousBlock.lines[0]) : -1;
  if (after >= 0) {
    let end = after + 1;
    while (end < lines.length && /^\s+\S/.test(lines[end])) end++;
    lines.splice(end, 0, "", ...blockLines);
    return lines.join("\n");
  }
  let at = lines.findIndex((l) => TASK_LINE.test(l) && Number(taskKey({ lines: [l] })) > Number(key));
  if (at < 0) {
    at = lines.length;
    while (at > 0 && lines[at - 1] === "") at--;
    lines.splice(at, 0, "", ...blockLines);
  } else {
    lines.splice(at, 0, ...blockLines, "");
  }
  return lines.join("\n");
}

// PR heading lines of the original, by the key of the task each one stands before.
function prHeadingsByTask(planText) {
  const byKey = new Map();
  let pending = [];
  for (const line of String(planText).split("\n")) {
    if (/^#{1,6} PR: /.test(line)) pending.push(line);
    else if (TASK_LINE.test(line)) {
      const key = taskKey({ lines: [line] });
      if (pending.length && key) byKey.set(key, pending);
      pending = [];
    }
  }
  return byKey;
}

function restorePrHeadings(planText, mergedText) {
  const byKey = prHeadingsByTask(planText);
  const out = [];
  for (const line of String(mergedText).split("\n")) {
    const key = TASK_LINE.test(line) ? taskKey({ lines: [line] }) : undefined;
    const missing = (byKey.get(key) ?? []).filter((h) => !String(mergedText).split("\n").includes(h));
    for (const heading of missing) out.push(heading, "");
    out.push(line);
  }
  return out.join("\n");
}
