export const meta = { name: 'plan-requirements', description: 'Internal stage, started by the planning skill inside a run. Do not call it directly: use /pairingbuddy:plan' };

// pb-inline-module shared-node/keys.mjs
// pb-inline-module shared-node/labels.mjs
// pb-inline-module shared-node/limits.mjs
// pb-inline-module shared-node/lens-merge.mjs
// pb-inline-module shared-node/step-recovery.mjs
// pb-inline-module shared-node/mistake-check.mjs
// pb-inline-module shared-node/shell-word.mjs
// pb-inline-module shared-node/spent-line.mjs
// pb-inline LENSES contracts/lenses.json
// pb-inline LENS_SCHEMA contracts/schemas/lens-result.schema.json
// pb-inline SYNTHESIS_SCHEMA contracts/schemas/synthesis-result.schema.json
// pb-inline REFUTER_SCHEMA contracts/schemas/refuter-verdict.schema.json
// pb-inline STAGES contracts/stages.json
// pb-inline COURSE_VERDICT_SCHEMA contracts/schemas/course-verdict.schema.json
// pb-inline RUNNER_SCHEMA contracts/schemas/runner-result.schema.json
// pb-inline PLAN_REQUIREMENTS_SCHEMA contracts/schemas/plan-requirements.schema.json

const missing = missingArgument();
if (missing !== null) return missing;

const stage = 'plan-requirements';

phase('lens');

const snapshotRound = 1;
const finishRound = snapshotRound + 1;
const nonLensSpawns = 2;

const requirementsPath = '.pairingbuddy/plan/plan-requirements.json';
const producerAgentType = 'pairingbuddy:brainstorm-requirements';

const read = await snapshotOrStop(stage, ['snapshot'], { round: snapshotRound });
if (read.stopped) return read.stopped;
const { run: snapshot, paths: corpus, rolledBack } = read;

// Spawns that are not lens agents: the snapshot runner (already spawned) and the finishing runner (still to come).
const maxAgents = STAGES.stageMaxAgents[stage] ?? STAGES.maxAgents;
const agentBudget = maxAgents - nonLensSpawns;

const lensResult = await lensAttack({
  stage, attempt: args.attempt, ...wiredLensConfig(LENSES, stage), agentBudget, corpus, subject: { requirements: requirementsPath }, schema: LENS_SCHEMA,
  refuterSchema: REFUTER_SCHEMA, synthSchema: SYNTHESIS_SCHEMA, checkSchema: COURSE_VERDICT_SCHEMA, priorRollbacks: rolledBack, maxAttempts: LENSES.maxAttempts,
  fix: {
    mode: 'artifact',
    beforeKey: 'requirements',
    agentType: producerAgentType,
    schemaByAgentType: { [producerAgentType]: PLAN_REQUIREMENTS_SCHEMA },
    instruction: 'Revise the requirements at the requirements path to resolve the findings below. Change only what the findings name.',
    paths: { requirements: requirementsPath },
    before: requirementsPath,
  },
});

const stopped = await fixStop(stage, lensResult, finishRound);
if (stopped !== null) return stopped;

const end = await endStage(stage, ['stage finish'], { round: finishRound });

return { started: true, review: lensResult.review, snapshot, lensAttack: lensResult, ...endOutcome(end) };
