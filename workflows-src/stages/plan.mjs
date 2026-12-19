export const meta = { name: 'plan', description: 'Internal stage, started by the planning skill inside a run. Do not call it directly: use /pairingbuddy:plan' };

// pb-inline-module shared-node/step-recovery.mjs
// pb-inline-module shared-node/keys.mjs
// pb-inline-module shared-node/labels.mjs
// pb-inline-module shared-node/replan.mjs
// pb-inline-module shared-node/limits.mjs
// pb-inline-module shared-node/shell-word.mjs
// pb-inline-module shared-node/spent-line.mjs
// pb-inline RUNNER_SCHEMA contracts/schemas/runner-result.schema.json

const stage = 'plan';

// The nodes of the plan task type, in the contract's order. G:plan-done is the last: the final human round of planning.
// It is put to the human even in auto mode, and it is skipped only after the human's explicit answer below.
const NODES = ['plan-architecture', 'decompose-tracer-bullets', 'sequence-tasks', 'plan-check'];
const GATE = 'G:plan-done';
const GO_ANSWER = 'go plan and then execute';
// The agent that runs each node: a node is a step of the task type, and an agent in the contract does its work.
const AGENT_OF = { 'plan-architecture': 'solidify-architecture', 'decompose-tracer-bullets': 'decompose-tracer-bullets', 'sequence-tasks': 'sequence-tasks', 'plan-check': 'course-checker' };

// A re-plan reads the sections plus the unchecked tasks, runs from plan-architecture onward, and rewrites only unchecked tasks.
const replan = args.replan ? replanInput(args.planText) : null;
const roles = replan ? [...replanStages(), 'plan-check'] : NODES;
let replanned = null;

for (const [index, role] of roles.entries()) {
  phase(role);
  const pbKey = buildKey({ stage, role, item: null, round: index + 1, attempt: args.attempt });
  const label = buildLabel({ stage, phase: null, role, item: null, round: index + 1 });
  const input = replan ? ` Re-plan input: ${JSON.stringify(replan)}.` : '';
  const result = await pbAgent(`Run the plan node ${role}. plan_id: ${args.planId}. Read the contract paths under contracts/ (agent-config.yaml, schemas/).${input} Return pb_key exactly as: ${pbKey}`, { agentType: `pairingbuddy:${AGENT_OF[role]}`, label });
  // The new plan is the sequence-tasks output; the later plan-check return is a verdict, not a plan.
  if (role === 'sequence-tasks') replanned = result;
}

// The ledger records planGo only from the human's explicit answer at the gate, never from anything else.
const planGo = args.answer === GO_ANSWER ? { source: 'human', answer: GO_ANSWER } : null;
const merged = replan ? mergeReplan(args.planText, typeof replanned === 'string' ? replanned : args.planText) : null;
// The stage ends with pb's finish, or a stop pb holds.
const end = await endStage(stage, ['stage finish'], { round: roles.length + 1 });
return { started: true, stage, gate: GATE, planGo, ...(merged ? { plan: merged.plan, notes: merged.notes } : {}), ...endOutcome(end) };
