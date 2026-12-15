export const meta = { name: 'plan-requirements', description: 'Internal stage, started by the planning skill inside a run. Do not call it directly: use /pairingbuddy:plan' };

// pb-inline-module shared-node/keys.mjs
// pb-inline-module shared-node/labels.mjs
// pb-inline-module shared-node/limits.mjs
// pb-inline-module shared-node/lens-merge.mjs
// pb-inline-module shared-node/mistake-check.mjs
// pb-inline-module shared-node/shell-word.mjs
// pb-inline-module shared-node/spent-line.mjs
// pb-inline LENSES contracts/lenses.json
// pb-inline LENS_SCHEMA contracts/schemas/lens-result.schema.json
// pb-inline REFUTER_SCHEMA contracts/schemas/refuter-verdict.schema.json
// pb-inline STAGES contracts/stages.json
// pb-inline COURSE_VERDICT_SCHEMA contracts/schemas/course-verdict.schema.json
// pb-inline RUNNER_SCHEMA contracts/schemas/runner-result.schema.json

const missing = missingArgument();
if (missing !== null) return missing;

const stage = 'plan-requirements';

phase('lens');

const read = await snapshotOrStop(stage, ['snapshot'], { round: 1 });
if (read.stopped) return read.stopped;
const { run: snapshot, paths: corpus, rolledBack } = read;

// Spawns that are not lens agents: the snapshot runner (already spawned) and the finishing runner (still to come).
const maxAgents = STAGES.stageMaxAgents[stage] ?? STAGES.maxAgents;
const agentBudget = maxAgents - 2;

const lensResult = await lensAttack({
  stage, attempt: args.attempt, ...wiredLensConfig(LENSES, stage), agentBudget, corpus, subject: { requirements: '.pairingbuddy/plan/requirements.json' }, schema: LENS_SCHEMA,
  refuterSchema: REFUTER_SCHEMA, checkSchema: COURSE_VERDICT_SCHEMA, priorRollbacks: rolledBack, maxAttempts: LENSES.maxAttempts,
});

const stopped = await fixStop(stage, lensResult, 2);
if (stopped !== null) return stopped;

const end = await endStage(stage, ['stage finish'], { round: 2 });

return { started: true, review: lensResult.review, snapshot, lensAttack: lensResult, ...endOutcome(end) };
