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
const unstarted = await pbStart(stage);
if (unstarted !== null) return unstarted;
// The task, attempt and plugin root are pb's. The plan's own choices (planId, replan, planText, answer) are the session's:
// pb records none of the re-plan ones, so they come from what the stage was started with, and pb's args win over them.
const asked = { ...args, ...pbArgs };

// Every node works in the plan's own folder, and a re-plan keeps the done tasks only from the old plan text. With either
// missing no agent runs: the stage stops and says what to pass.
const missing = !asked.planId ? 'planId: start it again with the args planId: <the plan id>'
  : asked.replan && !asked.planText ? 'planText: start the re-plan again with the args planText: <the old plan text>' : null;
if (missing !== null) {
  const stopReason = STEP_STOPS.stepFailed;
  const runner = await runCommands(stage, [`stage stop ${stopReason}`]);
  return { started: true, stage, stopReason, reason: `the plan stage was started with no ${missing}`, runner };
}

// The nodes of the plan task type, in the contract's order. G:plan-done is the last: the final human round of planning.
// It is put to the human even in auto mode, and it is skipped only after the human's explicit answer below.
const NODES = ['plan-architecture', 'decompose-tracer-bullets', 'sequence-tasks', 'plan-check'];
const GATE = 'G:plan-done';
const GO_ANSWER = 'go plan and then execute';
// The agent that runs each node: a node is a step of the task type, and an agent in the contract does its work.
const AGENT_OF = { 'plan-architecture': 'solidify-architecture', 'decompose-tracer-bullets': 'decompose-tracer-bullets', 'sequence-tasks': 'sequence-tasks', 'plan-check': 'course-checker' };

// A re-plan reads the sections plus the unchecked tasks, runs from plan-architecture onward, and rewrites only unchecked tasks.
const replan = asked.replan ? replanInput(asked.planText) : null;
const roles = replan ? [...replanStages(), 'plan-check'] : NODES;
const PLAN_TEXT_SCHEMA = { type: 'object', properties: { plan_text: { type: 'string' } }, required: ['plan_text'], additionalProperties: false };

for (const [index, role] of roles.entries()) {
  phase(role);
  const pbKey = buildKey({ stage, role, item: null, round: index + 1, attempt: pbArgs.attempt });
  const label = buildLabel({ stage, phase: null, role, item: null, round: index + 1 });
  const input = replan ? ` Re-plan input: ${JSON.stringify(replan)}.` : '';
  await pbAgent(`Run the plan node ${role}. plan_id: ${asked.planId}. Read the contract paths under contracts/ (agent-config.yaml, schemas/).${input} Return pb_key exactly as: ${pbKey}`, { agentType: `pairingbuddy:${AGENT_OF[role]}`, label });
}

async function readReplannedText() {
  const read = await pbAgent(`Read plan_config.output_path from .pairingbuddy/plans/${asked.planId}/plan-config.json, read the file at that path, and return its text exactly, unchanged, as plan_text. Change nothing.`, { label: buildLabel({ stage, phase: null, role: 'read-replanned-plan', item: null, round: roles.length + 1 }), schema: PLAN_TEXT_SCHEMA });
  return typeof read?.plan_text === 'string' ? read.plan_text : null;
}

// The ledger records planGo only from the human's explicit answer at the gate, never from anything else.
const planGo = asked.answer === GO_ANSWER ? { source: 'human', answer: GO_ANSWER } : null;
// sequence-tasks outputs plan_config and writes the plan markdown to its output_path, so the re-planned text is read from that file.
const replanned = replan ? await readReplannedText() : null;
const merged = replan ? mergeReplan(asked.planText, typeof replanned === 'string' ? replanned : asked.planText) : null;
// The stage ends with pb's finish, or a stop pb holds.
const end = await endStage(stage, ['stage finish'], { round: roles.length + 1 });
return { started: true, stage, gate: GATE, planGo, ...(merged ? { plan: merged.plan, notes: merged.notes } : {}), ...endOutcome(end) };
