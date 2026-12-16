// Scenario: plan-tracers-stage-flow. The stage decomposes tracers, attacks them, fixes through the course-checked loop and ends ready for G:tracers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

import { runScript } from "./harness.mjs";

const STAGE = fileURLToPath(new URL("../../workflows/plan-tracers.js", import.meta.url));
const ARGS = { attempt: 1, pluginRoot: "/plugins/pairingbuddy", task: { description: "plan a feature" } };
const relayed = { cli_exit_code: 0, cli_output: JSON.stringify({ ok: true, paths: ["CLAUDE.md"] }) };
const standIn = async (_prompt, { agentType }) => {
  if (agentType === "pairingbuddy:lens") return { findings: [] };
  if (agentType === "pairingbuddy:runner") return relayed;
  return {};
};

test("plan-tracers starts decompose-tracer-bullets with the requirements, architecture and plan-config paths and returns its result with the pb key", async () => {
  const pbKey = "plan-tracers.decompose-tracer-bullets.-.r1.a1";

  const { calls, result } = await runScript(STAGE, { args: ARGS, agent: standIn });

  const decomposerCalls = calls.filter(({ opts }) => opts.agentType === "pairingbuddy:decompose-tracer-bullets");
  assert.equal(decomposerCalls.length, 1, "the decomposer is started once");
  const [{ prompt }] = decomposerCalls;
  const sent = JSON.parse(/<paths>\n(.+)\n<\/paths>/.exec(prompt)[1]);
  assert.deepEqual(sent, {
    requirements: ".pairingbuddy/requirements.json",
    architecture: ".pairingbuddy/architecture.json",
    plan_config: ".pairingbuddy/plan-config.json",
  }, "the decomposer gets the requirements, architecture and plan-config paths");
  assert.ok(prompt.includes(`Return pb_key exactly as: ${pbKey}`), "the prompt carries the pb key");
  assert.equal(result.pbKey, pbKey, "the stage returns the pb key of the decomposer");
});

test("plan-tracers runs a synthesizer agent over the lens findings after the lenses return", async () => {
  const pbKey = "plan-tracers.synthesizer.-.r1.a1";
  const finding = { rule: "a rule", severity: "medium", claim: "tracer 2 is too thick", where: "tracer 2" };
  const withOneFinding = async (_prompt, { agentType }) => {
    if (agentType === "pairingbuddy:lens") return { pb_key: "k", ambiguity: null, findings: [finding] };
    if (agentType === "pairingbuddy:runner") return relayed;
    return {};
  };

  const { calls } = await runScript(STAGE, { args: ARGS, agent: withOneFinding });

  const types = calls.map(({ opts }) => opts.agentType);
  const synthIndexes = types.flatMap((type, i) => (type === "pairingbuddy:synthesizer" ? [i] : []));
  assert.equal(synthIndexes.length, 1, "the synthesizer is started once");
  assert.ok(synthIndexes[0] > types.lastIndexOf("pairingbuddy:lens"), "the synthesizer starts after the last lens returns");
  const { prompt } = calls[synthIndexes[0]];
  assert.ok(prompt.includes(finding.claim), "the synthesizer is given the lens findings");
  assert.ok(prompt.includes(`Return pb_key exactly as: ${pbKey}`), "the prompt carries the synthesizer pb key");
});

test("plan-tracers sends a confirmed finding back to decompose-tracer-bullets and runs the course checker on the fix before keeping it", () => {
  throw new Error("not implemented: plan-tracers fix loop course-checked");
});

test("plan-tracers rolls back a fix the course checker rejects and still ends with a result", () => {
  throw new Error("not implemented: plan-tracers fix loop rollback");
});

test("plan-tracers is a registered stage with a bounded agent cap in contracts/stages.json and a built workflow file", () => {
  throw new Error("not implemented: plan-tracers stage registered");
});
