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
