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
  const originals = new Map(taskBlocks(planText).filter((b) => b.checked).map((b) => [taskKey(b), b]));
  let plan = String(replannedText);
  for (const block of taskBlocks(replannedText).filter((b) => b.checked)) {
    const original = originals.get(taskKey(block));
    if (original) plan = plan.replace(block.lines.join("\n"), () => original.lines.join("\n"));
  }
  return { plan: restorePrHeadings(planText, plan) };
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
