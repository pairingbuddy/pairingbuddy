// pb's own work still in flight in the background, read from the background_tasks Claude Code hands the Stop hook (hooks
// reference, Stop input). A turn that ends while one runs is a wait, not a stop: its completion starts the next turn, and
// claude -p stays open for it. Blocking there instead would only burn Claude Code's cap on Stop-hook blocks in a row.
// Only pb's own work counts: a pb stage workflow, or a shell running pb's CLI. Anything else in flight (a log tail, a
// monitor) may never end, so it never holds the run. Node built-ins only.
const ENDED = new Set(["completed", "failed", "killed", "stopped", "cancelled", "canceled", "error", "done"]);

const isPbTask = (task) =>
  (task.type === "workflow" && typeof task.name === "string" && task.name.startsWith("pairingbuddy:")) ||
  (task.type === "shell" && typeof task.command === "string" && /cli\/pb\.mjs\b/.test(task.command));

const inFlight = (backgroundTasks) => {
  if (!Array.isArray(backgroundTasks)) return [];
  return backgroundTasks.filter((task) => task !== null && typeof task === "object" && !ENDED.has(String(task.status ?? "").toLowerCase()));
};

// The in-flight pb tasks among them; an input that is not a list holds none.
export function pbWorkInFlight(backgroundTasks) {
  return inFlight(backgroundTasks).filter(isPbTask);
}

// Whether a background agent or workflow still runs: its session is not done yet, though its turn may end.
// A shell is not counted, finite or not: a build cannot be told apart from a log tail that never ends, and counting both
// would refuse every task routed to a session that left one running. The known limit: under a finite one the session reads
// as done, so a task routed then wakes it.
export function agentInFlight(backgroundTasks) {
  return inFlight(backgroundTasks).some((task) => task.type === "subagent" || task.type === "workflow");
}
