// How the band and the pane name the run, each fact once: the task, then the tracer as a short tail; a stop's detail past its bar.

// The tracer heading of the plan unit that holds a task with this title; null when no unit holds it or the unit has none.
export function tracerOf(plan, title) {
  const unit = (plan?.units ?? []).find(({ tasks }) => tasks.some((task) => task.title === title));
  return unit?.tracer ?? null;
}

// A tracer heading's id ("TB12", "T4b"); a heading with no id is named whole.
const TRACER_ID = /^([A-Za-z]+\s?\d+[a-z]?)\s*:\s*(.+)$/;
const TASK_TO_TRACER = " · ";

const width = (text) => [...text].length;

// The goal line: the task leads, the tracer bullet after it as a short tail, "<task> · TB12". The task is never cut here
// (the surface wraps or cuts it); short of room the tail is the first thing dropped. A tracer heading with no id is its
// own tail. No tracer: the task alone. The tracer's full name is one /pb-plan away.
export function tracerGoal(tracer, goal, room) {
  if (!tracer) return goal;
  const match = TRACER_ID.exec(tracer.trim());
  const full = `${goal.replace(/\.\s*$/, "")}${TASK_TO_TRACER}${match ? match[1] : tracer.trim()}`;
  return !(room > 0) || width(full) <= room ? full : goal;
}

const sentences = (text) => text.trim().split(/(?<=[.!?])\s+/);
const plain = (text) => text.toLowerCase().replace(/[.,;:!?]+$/, "").trim();

// A stop's detail past what its bar already says: the first sentence goes when it restates the bar's why (with or without
// the stage's "<name>: " lead), so WHY opens on what is new; empty when the detail says nothing more.
export function causeBeyond(why, detail) {
  if (typeof detail !== "string") return "";
  if (typeof why !== "string" || why.trim() === "") return detail;
  const cores = [why, why.replace(/^[^:]+:\s*/, "")].map(plain).filter((core) => core.length > 0);
  const [first, ...rest] = sentences(detail);
  return cores.some((core) => plain(first).startsWith(core)) ? rest.join(" ") : detail;
}
