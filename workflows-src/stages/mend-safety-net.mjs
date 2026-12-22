export const meta = { name: 'mend-safety-net', description: 'Internal stage, started by the coding skill inside a run. Do not call it directly: use /pairingbuddy:code' };

// pb-inline-module shared-node/step-recovery.mjs
// pb-inline-module shared-node/keys.mjs
// pb-inline-module shared-node/limits.mjs
// pb-inline-module shared-node/labels.mjs
// pb-inline-module shared-node/shell-word.mjs
// pb-inline-module shared-node/spent-line.mjs
// pb-inline RUNNER_SCHEMA contracts/schemas/runner-result.schema.json

// The light route's one stage (contracts/stages.json conflict_mend): a Mend whose conflict was prose only, already resolved
// inside the run and committed by pb before this stage could start. What is left is the final check every task ends on:
// the full suite with lint, which pb refuses to run while a marker is left, then the finish. A red suite goes to pb stage
// back, which hands the task to the full route (intake first), since this route has no build to fix it.
const stage = 'mend-safety-net';
const unstarted = await pbStart(stage);
if (unstarted !== null) return unstarted;
const end = await endStage(stage, ['test --full', 'stage finish']);

return { started: true, ...endOutcome(end) };
