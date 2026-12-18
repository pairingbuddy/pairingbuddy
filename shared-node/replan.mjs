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
