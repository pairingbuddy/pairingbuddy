export const meta = { name: 'design-domain', description: 'Internal stage, started by the designing-ux skill inside a run. Do not call it directly: use /pairingbuddy:design-ux' };

// pb-inline-module shared-node/step-recovery.mjs
// pb-inline-module shared-node/keys.mjs
// pb-inline-module shared-node/labels.mjs
// pb-inline-module shared-node/limits.mjs
// pb-inline-module shared-node/shell-word.mjs
// pb-inline-module shared-node/spent-line.mjs
// pb-inline RESULT_SCHEMA contracts/schemas/design-stage-result.schema.json
// pb-inline RUNNER_SCHEMA contracts/schemas/runner-result.schema.json

return runDesignStage({ stage: 'design-domain', role: 'design-ux-explorer', verb: 'Explore the product domain', boundary: 'the domain exploration' });
