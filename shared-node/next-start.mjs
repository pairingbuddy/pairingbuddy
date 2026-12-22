// Which stage may start now, the one reading of it: pb status names that start and the gate lets only it through. A
// human's answer that halted the run, all stages done, a gate due, a moved base to take in first, or a stage out of tries
// holds it; else the next stage starts at its next attempt. Node built-ins only.
import { triesSpentAt } from "./auto-route.mjs";
import { answeredGate, blockingGate } from "./gates.mjs";
import { nextAttempt, nextStage } from "./stages.mjs";
import { baseFirstRoute } from "./unit-end.mjs";

// { next, attempt } with no held to start next at attempt, or { held, next, ... }: "answered" (gate), "gate" (gate, a
// gate due, the one after the last stage included), "done" (no stage left), "take-in" (route) or "spent". next is the
// stage the graph names next, or undefined. graph: the task type's graph, with its gates and the run's root.
export function nextStart(ledger, graph) {
  const { gates, root } = graph;
  const next = nextStage(graph, ledger);
  const answered = answeredGate(gates, ledger);
  if (answered !== undefined) return { held: "answered", next, gate: answered };
  const gate = blockingGate(gates, ledger);
  if (gate !== undefined) return { held: "gate", next, gate };
  if (next === undefined) return { held: "done", next };
  const attempt = nextAttempt(ledger, next);
  // Base first: a moved base comes in before the task's first commit, so no stage builds on old code.
  const route = baseFirstRoute(root, ledger);
  if (route !== null) return { held: "take-in", next, route };
  // A stage that failed on each of its tries starts no attempt past them (auto-route.mjs STALL_AFTER).
  if (triesSpentAt(ledger, next)) return { held: "spent", next, attempt };
  return { next, attempt };
}
