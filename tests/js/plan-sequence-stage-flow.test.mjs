// Scenario: plan-sequence-stage-flow. The plan-sequence stage runs sequence-tasks, checks the result with the CLI parse, then goes on to the lenses.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

import { runScript } from "./harness.mjs";

const STAGE = fileURLToPath(new URL("../../workflows/plan-sequence.js", import.meta.url));
const ARGS = { attempt: 1, pluginRoot: "/plugins/pairingbuddy", task: { description: "plan a feature" } };
const relayed = { cli_exit_code: 0, cli_output: JSON.stringify({ ok: true, paths: ["CLAUDE.md"] }) };
const standIn = async (_prompt, { agentType }) => {
  if (agentType === "pairingbuddy:lens") return { findings: [] };
  if (agentType === "pairingbuddy:runner") return relayed;
  return {};
};

test("plan-sequence-starts-sequence-tasks", async () => {
  const pbKey = "plan-sequence.sequence-tasks.-.r1.a1";

  const { calls, result } = await runScript(STAGE, { args: ARGS, agent: standIn });

  const sequencerCalls = calls.filter(({ opts }) => opts.agentType === "pairingbuddy:sequence-tasks");
  assert.equal(sequencerCalls.length, 1, "sequence-tasks is started once");
  const [{ prompt }] = sequencerCalls;
  const sent = JSON.parse(/<paths>\n(.+)\n<\/paths>/.exec(prompt)[1]);
  assert.deepEqual(sent, {
    tracer_bullets: ".pairingbuddy/plan/plan-tracer-bullets.json",
    requirements: ".pairingbuddy/plan/plan-requirements.json",
    architecture: ".pairingbuddy/plan/plan-architecture.json",
    plan_config: ".pairingbuddy/plan/plan-config.json",
  }, "sequence-tasks gets the tracer bullets, requirements, architecture and plan-config paths");
  assert.ok(prompt.includes(`Return pb_key exactly as: ${pbKey}`), "the prompt carries the pb key");
  assert.equal(result.pbKey, pbKey, "the stage returns the pb key of sequence-tasks");
});

test("plan-sequence-parses-before-lenses", () => {
  assert.fail("not implemented: plan-sequence-parses-before-lenses");
});

test("plan-sequence-good-parse-runs-lenses", () => {
  assert.fail("not implemented: plan-sequence-good-parse-runs-lenses");
});

test("plan-sequence-has-built-workflow", () => {
  assert.fail("not implemented: plan-sequence-has-built-workflow");
});
