// Scenario: plan-tracers-stage-flow. The stage decomposes tracers, attacks them, fixes through the course-checked loop and ends ready for G:tracers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { runScript } from "./harness.mjs";
import { buildKey, fixAttemptRound } from "../../shared-node/keys.mjs";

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
    requirements: ".pairingbuddy/plan/plan-requirements.json",
    architecture: ".pairingbuddy/plan/plan-architecture.json",
    plan_config: ".pairingbuddy/plan/plan-config.json",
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

test("plan-tracers sends a confirmed finding back to decompose-tracer-bullets and runs the course checker on the fix before keeping it", async () => {
  const decomposeKey = "plan-tracers.decompose-tracer-bullets.-.r1.a1";
  const fixKey = buildKey({ stage: "plan-tracers", role: "fix", item: "g1", round: fixAttemptRound(1), attempt: 1 });
  const finding = { rule: "a rule", severity: "high", kind: "fix-here", claim: "tracer 2 is too thick", where: "tracer 2" };
  const keyOf = (prompt) => /^Return pb_key exactly as: (.+)$/m.exec(prompt)[1];
  const block = (prompt, tag) => JSON.parse(new RegExp(`<${tag}>\\n([\\s\\S]*?)\\n</${tag}>`).exec(prompt)[1]);
  const withConfirmedFinding = async (prompt, { agentType }) => {
    if (agentType === "pairingbuddy:lens") {
      const lens = JSON.parse(/<lens>\n(.*)\n<\/lens>/.exec(prompt)[1]);
      return { pb_key: keyOf(prompt), ambiguity: null, findings: lens === "slice-thinness" ? [finding] : [] };
    }
    if (agentType === "pairingbuddy:refuter") {
      return { pb_key: keyOf(prompt), finding_id: "slice-thinness-1", verdict: "survives", reason: "the tracer does span three layers", ambiguity: null, not_checked: null };
    }
    if (agentType === "pairingbuddy:course-checker") {
      return { pb_key: keyOf(prompt), finding_id: block(prompt, "findings")[0].id, verdict: "better", mistake: "none", what_went_wrong: "" };
    }
    if (agentType === "pairingbuddy:runner") return relayed;
    return {};
  };

  const { calls } = await runScript(STAGE, { args: ARGS, agent: withConfirmedFinding });

  const decomposerCalls = calls.filter(({ opts }) => opts.agentType === "pairingbuddy:decompose-tracer-bullets");
  const checkerCalls = calls.filter(({ opts }) => opts.agentType === "pairingbuddy:course-checker");
  assert.equal(decomposerCalls.length, 2, "the decomposer is started again to fix the finding");
  const fix = decomposerCalls[1];
  assert.ok(fix.prompt.includes(`Return pb_key exactly as: ${fixKey}`), "the fix carries the fix key");
  assert.deepEqual(block(fix.prompt, "findings").map(({ claim }) => claim), [finding.claim], "the fix is given the confirmed finding");
  assert.equal(block(fix.prompt, "paths").tracer_bullets, `.pairingbuddy/run/task/artifacts/${decomposeKey}.json`, "the fix reads the first tracer bullets");
  assert.equal(checkerCalls.length, 1, "the course checker runs once, on the fix");
  assert.deepEqual(block(checkerCalls[0].prompt, "diff"), {
    before: `.pairingbuddy/run/task/artifacts/${decomposeKey}.json`,
    after: `.pairingbuddy/run/task/artifacts/${fixKey}.json`,
  }, "the checker judges the fix against the tracer bullets it started from");
  const types = calls.map(({ opts }) => opts.agentType);
  assert.ok(types.indexOf("pairingbuddy:course-checker") > calls.indexOf(fix), "the checker runs after the fix");
  const rollbacks = calls.filter(({ opts, prompt }) => opts.agentType === "pairingbuddy:runner" && prompt.includes(" rollback "));
  assert.equal(rollbacks.length, 0, "a fix the checker finds better is kept, not rolled back");
});

test("plan-tracers rolls back a fix the course checker rejects and still ends with a result", async () => {
  const decomposeKey = "plan-tracers.decompose-tracer-bullets.-.r1.a1";
  const fixKey = buildKey({ stage: "plan-tracers", role: "fix", item: "g1", round: fixAttemptRound(1), attempt: 1 });
  const finding = { rule: "a rule", severity: "high", kind: "fix-here", claim: "tracer 2 is too thick", where: "tracer 2" };
  const keyOf = (prompt) => /^Return pb_key exactly as: (.+)$/m.exec(prompt)[1];
  const block = (prompt, tag) => JSON.parse(new RegExp(`<${tag}>\\n([\\s\\S]*?)\\n</${tag}>`).exec(prompt)[1]);
  const verdicts = ["wrong-direction", "better"];
  const withRejectedFix = async (prompt, { agentType }) => {
    if (agentType === "pairingbuddy:lens") {
      const lens = JSON.parse(/<lens>\n(.*)\n<\/lens>/.exec(prompt)[1]);
      return { pb_key: keyOf(prompt), ambiguity: null, findings: lens === "slice-thinness" ? [finding] : [] };
    }
    if (agentType === "pairingbuddy:refuter") {
      return { pb_key: keyOf(prompt), finding_id: "slice-thinness-1", verdict: "survives", reason: "the tracer does span three layers", ambiguity: null, not_checked: null };
    }
    if (agentType === "pairingbuddy:course-checker") {
      return { pb_key: keyOf(prompt), finding_id: block(prompt, "findings")[0].id, verdict: verdicts.shift(), mistake: "none", what_went_wrong: "the fix split the wrong tracer" };
    }
    if (agentType === "pairingbuddy:runner") return relayed;
    return {};
  };

  const { calls, result } = await runScript(STAGE, { args: ARGS, agent: withRejectedFix });

  const rollbacks = calls.filter(({ opts, prompt }) => opts.agentType === "pairingbuddy:runner" && prompt.includes(" rollback "));
  assert.equal(rollbacks.length, 1, "the rejected fix is rolled back once");
  assert.ok(rollbacks[0].prompt.includes(`/plugins/pairingbuddy/cli/pb.mjs rollback --artifact --from ${fixKey}`), "the rollback runs from the rejected fix key");
  const types = calls.map(({ opts }) => opts.agentType);
  assert.ok(calls.indexOf(rollbacks[0]) > types.indexOf("pairingbuddy:course-checker"), "the rollback runs after the checker rejects the fix");
  assert.ok(result, "the stage still ends with a result");
  assert.equal(result.pbKey, decomposeKey, "the stage result carries the decomposer pb key");
});

test("plan-tracers is a registered stage with a bounded agent cap in contracts/stages.json", () => {
  const stages = JSON.parse(readFileSync(fileURLToPath(new URL("../../contracts/stages.json", import.meta.url)), "utf8"));

  const cap = stages.stageMaxAgents["plan-tracers"];

  assert.ok(Number.isInteger(cap) && cap > 0, "contracts/stages.json gives plan-tracers its own agent cap");
  assert.ok(cap < stages.maxAgents, "the plan-tracers cap is bounded below the global cap");
});

test("plan-tracers has a built workflow file", () => {
  assert.ok(existsSync(STAGE), "the built workflow file workflows/plan-tracers.js exists");
});
