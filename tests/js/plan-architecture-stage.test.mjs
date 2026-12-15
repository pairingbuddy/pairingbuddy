// Scenario: architecture-lens-map, fix-loop-models, attempt-cap-set-aside, rollback-without-commit, misalignment-corpus (plan-architecture). architecture-lenses-match-map is built and passing; the other four are still placeholders, RED until built.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

import { blockOf, runScript } from "./harness.mjs";
import { buildLabel } from "../../shared-node/labels.mjs";

const STAGE = fileURLToPath(new URL("../../workflows/plan-architecture.js", import.meta.url));
const ARGS = { attempt: 1, pluginRoot: "/plugins/pairingbuddy", task: { description: "plan a feature" } };
const CORPUS = ["CLAUDE.md"];

// The lens call answers a valid lens result with no findings, the runner relays a snapshot, every other call answers {}.
const REPLIES = {
  "pairingbuddy:lens": { findings: [] },
  "pairingbuddy:runner": { cli_exit_code: 0, cli_output: JSON.stringify({ ok: true, paths: CORPUS }) },
};
const standIn = async (_prompt, { agentType }) => REPLIES[agentType] ?? {};
const spawnedLenses = (calls) => calls.filter(({ opts }) => opts.agentType === "pairingbuddy:lens").map(({ prompt, opts }) => `${JSON.parse(blockOf(prompt, "lens"))}:${opts.model}`);

const BIAS_LABEL = buildLabel({ stage: "plan-architecture", phase: null, role: "bias", item: null, round: 1 });
const modelsOfLabel = (calls, label) => calls.filter(({ opts }) => opts.label === label).map(({ opts }) => opts.model);
const modelsOfAgent = (calls, agentType) => calls.filter(({ opts }) => opts.agentType === agentType).map(({ opts }) => opts.model);

const notImplemented = (name) => assert.fail(`not implemented: ${name}`);

test("architecture-lenses-match-map", async () => {
  const { calls } = await runScript(STAGE, { args: ARGS, agent: standIn });

  assert.deepEqual(spawnedLenses(calls), ["enforcement:opus", "simplicity:sonnet", "testability:sonnet", "migration:opus", "corpus-misalignment:sonnet"]);
});

test("architecture-bias-and-synth-at-opus", async () => {
  const { calls } = await runScript(STAGE, { args: ARGS, agent: standIn });

  assert.deepEqual(modelsOfLabel(calls, BIAS_LABEL), ["opus"], "one bias check, at opus");
  assert.deepEqual(modelsOfAgent(calls, "pairingbuddy:synthesizer"), ["opus"], "one synthesizer, at opus");
});

test("architecture-stage-uses-lens-attack", () => {
  notImplemented("architecture-stage-uses-lens-attack");
});

test("architecture-fix-producer-sonnet", () => {
  notImplemented("architecture-fix-producer-sonnet");
});

test("architecture-course-checker-opus", () => {
  notImplemented("architecture-course-checker-opus");
});

test("architecture-past-cap-sets-aside", () => {
  notImplemented("architecture-past-cap-sets-aside");
});

test("architecture-bad-verdict-rollback-artifact", () => {
  notImplemented("architecture-bad-verdict-rollback-artifact");
});

test("architecture-misalignment-gets-corpus", () => {
  notImplemented("architecture-misalignment-gets-corpus");
});
