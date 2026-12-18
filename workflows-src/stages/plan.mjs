export const meta = { name: 'plan', description: 'Internal stage, started by the planning skill inside a run. Do not call it directly: use /pairingbuddy:plan' };

// pb-inline-module shared-node/keys.mjs
// pb-inline-module shared-node/labels.mjs
// pb-inline-module shared-node/replan.mjs

const stage = 'plan';

// The nodes of the plan task type, in the contract's order. G:plan-done is the last: the final human round of planning.
// It is put to the human even in auto mode, and it is skipped only after the human's explicit answer below.
const NODES = ['plan-architecture', 'decompose-tracer-bullets', 'sequence-tasks', 'plan-check'];
const GATE = 'G:plan-done';
const GO_ANSWER = 'go plan and then execute';

// A re-plan reads the sections plus the unchecked tasks, runs from plan-architecture onward, and rewrites only unchecked tasks.
const replan = args.replan ? replanInput(args.planText) : null;
const roles = replan ? [...replanStages(), 'plan-check'] : NODES;
let replanned = null;

for (const [index, role] of roles.entries()) {
  phase(role);
  const pbKey = buildKey({ stage, role, item: null, round: index + 1, attempt: args.attempt });
  const label = buildLabel({ stage, phase: null, role, item: null, round: index + 1 });
  const input = replan ? ` Re-plan input: ${JSON.stringify(replan)}.` : '';
  replanned = await pbAgent(`Run the plan node ${role}.${input} Return pb_key exactly as: ${pbKey}`, { agentType: `pairingbuddy:${role}`, label });
}

// The ledger records planGo only from the human's explicit answer at the gate, never from anything else.
const planGo = args.answer === GO_ANSWER ? { source: 'human', answer: GO_ANSWER } : null;
const merged = replan ? mergeReplan(args.planText, typeof replanned === 'string' ? replanned : args.planText) : null;
return { stage, gate: GATE, planGo, ...(merged ? { plan: merged.plan, notes: merged.notes } : {}) };
