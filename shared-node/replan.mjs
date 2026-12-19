// What a re-plan reads: the plan's section headings plus only its unchecked tasks (each with its indented lines).
const TASK_LINE = /^- \[( |x|X)\] /;

export function replanInput(planText) {
  const sections = [];
  const unchecked = [];
  let open = null;
  for (const line of String(planText).split("\n")) {
    const task = TASK_LINE.exec(line);
    if (task) {
      open = task[1] === " " ? [line] : null;
      if (open) unchecked.push(open);
    } else if (/^#{1,6} /.test(line)) {
      open = null;
      if (/^#{2,6} /.test(line)) sections.push(line);
    } else if (open && /^\s+\S/.test(line)) {
      open.push(line);
    } else {
      open = null;
    }
  }
  return { sections, unchecked: unchecked.map((lines) => lines.join("\n")) };
}

const PLAN_STAGES = ["brainstorm-requirements", "plan-architecture", "decompose-tracer-bullets", "sequence-tasks"];

export function planStages() {
  return [...PLAN_STAGES];
}

// A re-plan skips the brainstorm and runs from plan-architecture onward.
export function replanStages() {
  return PLAN_STAGES.slice(PLAN_STAGES.indexOf("plan-architecture"));
}

function taskBlocks(planText) {
  const blocks = [];
  let open = null;
  for (const line of String(planText).split("\n")) {
    if (TASK_LINE.test(line)) {
      open = { lines: [line], checked: !line.startsWith("- [ ] ") };
      blocks.push(open);
    } else if (open && /^\s+\S/.test(line)) {
      open.lines.push(line);
    } else {
      open = null;
    }
  }
  return blocks;
}

const taskKey = (block) => /\*\*Task (\d+)/.exec(block.lines[0])?.[1];

// Merge a re-planned plan into the original: checked tasks come back from the original byte for byte.
export function mergeReplan(planText, replannedText) {
  const tasks = taskBlocks(planText);
  if (tasks.length > 0 && tasks.every((b) => b.checked)) return { plan: String(planText), notes: [] };
  const originals = new Map(taskBlocks(planText).filter((b) => b.checked).map((b) => [taskKey(b), b]));
  const notes = [];
  let plan = String(replannedText);
  const seen = new Set();
  const replanned = taskBlocks(replannedText);
  if (replanned.length === 0 && !/^#{1,6} /m.test(plan)) notes.push("The re-plan return is not plan text");
  for (const block of replanned) {
    const key = taskKey(block);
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
    plan = insertDropped(plan, key, original.lines);
  }
  return { plan: restorePrHeadings(planText, plan), notes };
}

// Put a dropped checked task back before the first task with a higher number, or at the end.
function insertDropped(planText, key, blockLines) {
  const lines = planText.split("\n");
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
