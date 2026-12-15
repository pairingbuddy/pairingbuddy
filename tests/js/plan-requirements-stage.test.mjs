// Scenario: requirements-lens-map, fix-loop-models, attempt-cap-set-aside, rollback-without-commit, misalignment-corpus (plan-requirements). Placeholders, RED until the stage is built.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

import { blockOf, runScript } from "./harness.mjs";

const STAGE = fileURLToPath(new URL("../../workflows/plan-requirements.js", import.meta.url));
const ARGS = { attempt: 1, pluginRoot: "/plugins/pairingbuddy", task: { description: "plan a feature" } };
const CORPUS = ["CLAUDE.md"];

// The lens call answers a valid lens result with no findings, the runner relays a snapshot, every other call answers {}.
const standIn = async (_prompt, { agentType }) => (agentType === "pairingbuddy:lens" ? { findings: [] } : agentType === "pairingbuddy:runner" ? { cli_exit_code: 0, cli_output: JSON.stringify({ ok: true, paths: CORPUS }) } : {});
const spawnedLenses = (calls) => calls.filter(({ opts }) => opts.agentType === "pairingbuddy:lens").map(({ prompt, opts }) => `${JSON.parse(blockOf(prompt, "lens"))}:${opts.model}`);

const notImplemented = (name) => assert.fail(`not implemented: ${name}`);

test("requirements-lenses-match-map", async () => {
  const { calls } = await runScript(STAGE, { args: ARGS, agent: standIn });

  const lenses = spawnedLenses(calls).filter((entry) => !/^(bias|synth)/.test(entry));
  assert.deepEqual(lenses, ["ambiguity:sonnet", "testability:sonnet", "scope:sonnet", "conflict:sonnet", "unknowns:sonnet", "corpus-misalignment:sonnet"]);
});

test("requirements-bias-and-synth-at-opus", () => {
  notImplemented("requirements-bias-and-synth-at-opus");
});

test("requirements-stage-uses-lens-attack", () => {
  notImplemented("requirements-stage-uses-lens-attack");
});

test("requirements-fix-producer-sonnet", () => {
  notImplemented("requirements-fix-producer-sonnet");
});

test("requirements-course-checker-opus", () => {
  notImplemented("requirements-course-checker-opus");
});

test("requirements-past-cap-sets-aside", () => {
  notImplemented("requirements-past-cap-sets-aside");
});

test("requirements-bad-verdict-rollback-artifact", () => {
  notImplemented("requirements-bad-verdict-rollback-artifact");
});

test("requirements-misalignment-gets-corpus", () => {
  notImplemented("requirements-misalignment-gets-corpus");
});
