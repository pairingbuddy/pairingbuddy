// Scenario: plan-sequence-lens-map. The plan-sequence stage attacks the plan with the lenses, models and caps the D8 map names.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { runScript } from "./harness.mjs";
import { buildKey, fixAttemptRound, lensSlug } from "../../shared-node/keys.mjs";

const STAGE = fileURLToPath(new URL("../../workflows/plan-sequence.js", import.meta.url));
const LENSES = JSON.parse(readFileSync(new URL("../../contracts/lenses.json", import.meta.url), "utf8"));
const ROW = LENSES.rows.find(({ row }) => row === "plan-sequence");
const ARGS = { attempt: 1, pluginRoot: "/plugins/pairingbuddy", task: { description: "plan a feature" } };
const D8_LENSES = ["ordering", "task-size", "testable-acceptance-criteria", "corpus-misalignment"];
const GOOD_REPORT = { ok: true, plan: "docs/plan.md", units: [] };
const PARSED = { cli_exit_code: 0, cli_output: JSON.stringify(GOOD_REPORT), pb_ran: 1, pb_docs: [GOOD_REPORT] };
const OTHER_OK = { cli_exit_code: 0, cli_output: JSON.stringify({ ok: true }) };
// The parse check reports the plan; every other runner call just exits 0.
const GOOD_PARSE = (prompt) => (prompt.includes("plan check") ? PARSED : OTHER_OK);
// A label reads "pb1 <stage> <phase> <role> <item> r<round>"; the item is the lens name.
const slugOfCall = ({ opts }) => opts.label.split(" ")[4];

test("plan-sequence-four-d8-lenses", async () => {
  const answering = async (prompt, { agentType }) => {
    if (agentType === "pairingbuddy:lens") return { findings: [] };
    if (agentType === "pairingbuddy:runner") return GOOD_PARSE(prompt);
    return {};
  };

  const { calls } = await runScript(STAGE, { args: ARGS, agent: answering });

  assert.deepEqual(ROW.lenses.map(({ name }) => name), D8_LENSES, "the map lists the four D8 lenses, in order");
  const lensCalls = calls.filter(({ opts }) => opts.agentType === "pairingbuddy:lens");
  assert.deepEqual(lensCalls.map(slugOfCall), D8_LENSES.map(lensSlug), "the stage runs exactly the four lenses, in order");
  assert.deepEqual(lensCalls.map(({ opts }) => opts.model), D8_LENSES.map(() => "sonnet"), "every lens runs at sonnet");
});

test("plan-sequence-fix-via-course-checker", async () => {
  const sequenceKey = "plan-sequence.sequence-tasks.-.r1.a1";
  const fixKey = buildKey({ stage: "plan-sequence", role: "fix", item: "g1", round: fixAttemptRound(1), attempt: 1 });
  const finding = { rule: "a rule", severity: "high", kind: "fix-here", claim: "task 3 depends on task 5", where: "task 3" };
  const keyOf = (prompt) => /^Return pb_key exactly as: (.+)$/m.exec(prompt)[1];
  const block = (prompt, tag) => JSON.parse(new RegExp(`<${tag}>\\n([\\s\\S]*?)\\n</${tag}>`).exec(prompt)[1]);
  const withConfirmedFinding = (verdicts) => async (prompt, { agentType }) => {
    if (agentType === "pairingbuddy:lens") {
      const lens = JSON.parse(/<lens>\n(.*)\n<\/lens>/.exec(prompt)[1]);
      return { pb_key: keyOf(prompt), ambiguity: null, findings: lens === "ordering" ? [finding] : [] };
    }
    if (agentType === "pairingbuddy:refuter") {
      return { pb_key: keyOf(prompt), finding_id: "ordering-1", verdict: "survives", reason: "the order does break the dependency", ambiguity: null, not_checked: null };
    }
    if (agentType === "pairingbuddy:course-checker") {
      return { pb_key: keyOf(prompt), finding_id: block(prompt, "findings")[0].id, verdict: verdicts.shift(), mistake: "none", what_went_wrong: "the fix moved the wrong task" };
    }
    if (agentType === "pairingbuddy:runner") return GOOD_PARSE(prompt);
    return {};
  };
  const isRollback = ({ opts, prompt }) => opts.agentType === "pairingbuddy:runner" && prompt.includes(" rollback ");

  const kept = await runScript(STAGE, { args: ARGS, agent: withConfirmedFinding(["better"]) });
  const rejected = await runScript(STAGE, { args: ARGS, agent: withConfirmedFinding(["wrong-direction", "better"]) });

  const sequencerCalls = kept.calls.filter(({ opts }) => opts.agentType === "pairingbuddy:sequence-tasks");
  const checkerCalls = kept.calls.filter(({ opts }) => opts.agentType === "pairingbuddy:course-checker");
  assert.equal(sequencerCalls.length, 2, "sequence-tasks is started again to fix the finding");
  const fix = sequencerCalls[1];
  assert.ok(fix.prompt.includes(`Return pb_key exactly as: ${fixKey}`), "the fix carries the fix key");
  assert.deepEqual(block(fix.prompt, "findings").map(({ claim }) => claim), [finding.claim], "the fix is given the confirmed finding");
  assert.equal(checkerCalls.length, 1, "the course checker runs once, on the fix");
  assert.deepEqual(block(checkerCalls[0].prompt, "diff"), {
    before: `.pairingbuddy/run/task/artifacts/${sequenceKey}.json`,
    after: `.pairingbuddy/run/task/artifacts/${fixKey}.json`,
  }, "the checker judges the fix against the plan result it started from");
  assert.ok(kept.calls.indexOf(checkerCalls[0]) > kept.calls.indexOf(fix), "the checker runs after the fix");
  assert.equal(kept.calls.filter(isRollback).length, 0, "a fix the checker finds better is kept, not rolled back");

  const rollbacks = rejected.calls.filter(isRollback);
  assert.equal(rollbacks.length, 1, "the rejected fix is rolled back once");
  assert.ok(rollbacks[0].prompt.includes(`/plugins/pairingbuddy/cli/pb.mjs rollback --artifact --from ${fixKey}`), "the rollback runs from the rejected fix key");
  const rejectedTypes = rejected.calls.map(({ opts }) => opts.agentType);
  assert.ok(rejected.calls.indexOf(rollbacks[0]) > rejectedTypes.indexOf("pairingbuddy:course-checker"), "the rollback runs after the checker rejects the fix");
});
