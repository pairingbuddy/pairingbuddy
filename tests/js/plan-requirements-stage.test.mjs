// Scenario: requirements-lens-map, fix-loop-models, attempt-cap-set-aside, rollback-without-commit, misalignment-corpus (plan-requirements). The tests that call notImplemented are placeholders, RED until built.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

import { blockOf, runScript } from "./harness.mjs";
import { fixAttemptRound } from "../../shared-node/keys.mjs";
import { buildLabel } from "../../shared-node/labels.mjs";

const STAGE = fileURLToPath(new URL("../../workflows/plan-requirements.js", import.meta.url));
const ARGS = { attempt: 1, pluginRoot: "/plugins/pairingbuddy", task: { description: "plan a feature" } };
const CORPUS = ["CLAUDE.md"];

// The lens call answers a valid lens result with no findings, the runner relays a snapshot, every other call answers {}.
const REPLIES = {
  "pairingbuddy:lens": { findings: [] },
  "pairingbuddy:runner": { cli_exit_code: 0, cli_output: JSON.stringify({ ok: true, paths: CORPUS }) },
};
const standIn = async (_prompt, { agentType }) => REPLIES[agentType] ?? {};
const spawnedLenses = (calls) => calls.filter(({ opts }) => opts.agentType === "pairingbuddy:lens").map(({ prompt, opts }) => `${JSON.parse(blockOf(prompt, "lens"))}:${opts.model}`);
const BIAS_LABEL = buildLabel({ stage: "plan-requirements", phase: null, role: "bias", item: null, round: 1 });
const modelsOfLabel = (calls, label) => calls.filter(({ opts }) => opts.label === label).map(({ opts }) => opts.model);
const modelsOfAgent = (calls, agentType) => calls.filter(({ opts }) => opts.agentType === agentType).map(({ opts }) => opts.model);

const notImplemented = (name) => assert.fail(`not implemented: ${name}`);

test("requirements-lenses-match-map", async () => {
  const { calls } = await runScript(STAGE, { args: ARGS, agent: standIn });

  assert.deepEqual(spawnedLenses(calls),["ambiguity:sonnet", "testability:sonnet", "scope:sonnet", "conflict:sonnet", "unknowns:sonnet", "corpus-misalignment:sonnet"]);
});

test("requirements-bias-and-synth-at-opus", async () => {
  const { calls } = await runScript(STAGE, { args: ARGS, agent: standIn });

  assert.deepEqual(modelsOfLabel(calls, BIAS_LABEL), ["opus"], "one bias check, at opus");
  assert.deepEqual(modelsOfAgent(calls, "pairingbuddy:synthesizer"), ["opus"], "one synthesizer, at opus");
});

test("requirements-stage-uses-lens-attack", async () => {
  const said = (lens, n) => ({ rule: `${lens}-rule-${n}`, severity: "medium", kind: "risk", title: `${lens} issue ${n}`, claim: `${lens} claim number ${n} differs`, where: `requirements.json:${lens}.${n}` });
  const findingsOf = (lens, count) => Array.from({ length: count }, (_, i) => said(lens, i + 1));
  const LENS_FINDINGS = { ambiguity: findingsOf("ambiguity", 12), testability: findingsOf("testability", 5) };
  const manyFindings = async (prompt, opts) => {
    if (opts.agentType === "pairingbuddy:lens") return { findings: LENS_FINDINGS[JSON.parse(blockOf(prompt, "lens"))] ?? [] };
    return standIn(prompt, opts);
  };

  const { calls, logs } = await runScript(STAGE, { args: ARGS, agent: manyFindings });

  const refuters = calls.filter(({ opts }) => opts.agentType === "pairingbuddy:refuter" && opts.label !== BIAS_LABEL);
  assert.equal(refuters.length, 10, "refute level one sends a refuter per finding, capped at 10 of the 15 kept");
  assert.ok(logs.includes("lens ambiguity trimmed 2 finding(s) past its cap"), "a lens keeps at most 10 findings");
});

test("requirements-fix-producer-sonnet", async () => {
  const FIX_LABEL = buildLabel({ stage: "plan-requirements", phase: null, role: "fix", item: "g1", round: fixAttemptRound(1) });
  const finding = { rule: "ambiguity-rule-1", severity: "medium", kind: "fix-here", title: "ambiguity issue", claim: "the requirement can be read two ways", where: "requirements.json:ambiguity.1" };
  const lensOf = (prompt) => JSON.parse(blockOf(prompt, "lens"));
  const findingIdOf = (prompt) => /^Finding id: (.+)$/m.exec(prompt)[1];
  const survivingFinding = async (prompt, opts) => {
    if (opts.agentType === "pairingbuddy:lens") {
      const findings = lensOf(prompt) === "ambiguity" ? [finding] : [];
      return { findings };
    }
    if (opts.agentType === "pairingbuddy:refuter" && opts.label !== BIAS_LABEL) {
      return { finding_id: findingIdOf(prompt), verdict: "survives", reason: "the attack failed", ambiguity: null, not_checked: null };
    }
    return standIn(prompt, opts);
  };

  const { calls } = await runScript(STAGE, { args: ARGS, agent: survivingFinding });

  assert.deepEqual(modelsOfLabel(calls, FIX_LABEL), ["sonnet"], "one fix pass for the surviving finding, the producer at sonnet");
});

test("requirements-course-checker-opus", async () => {
  const CHECKER_LABEL = buildLabel({ stage: "plan-requirements", phase: null, role: "course-checker", item: "g1", round: fixAttemptRound(1) });
  const finding = { rule: "ambiguity-rule-1", severity: "medium", kind: "fix-here", title: "ambiguity issue", claim: "the requirement can be read two ways", where: "requirements.json:ambiguity.1" };
  const lensOf = (prompt) => JSON.parse(blockOf(prompt, "lens"));
  const findingIdOf = (prompt) => /^Finding id: (.+)$/m.exec(prompt)[1];
  const survivingFinding = async (prompt, opts) => {
    if (opts.agentType === "pairingbuddy:lens") {
      const findings = lensOf(prompt) === "ambiguity" ? [finding] : [];
      return { findings };
    }
    if (opts.agentType === "pairingbuddy:refuter" && opts.label !== BIAS_LABEL) {
      return { finding_id: findingIdOf(prompt), verdict: "survives", reason: "the attack failed", ambiguity: null, not_checked: null };
    }
    return standIn(prompt, opts);
  };

  const { calls } = await runScript(STAGE, { args: ARGS, agent: survivingFinding });

  assert.deepEqual(modelsOfLabel(calls, CHECKER_LABEL), ["opus"], "one course check for the fix group, the checker at opus");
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
