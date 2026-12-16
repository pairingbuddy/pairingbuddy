// Scenario: plan-sequence-lens-caps-and-models. The plan-sequence stage attacks the plan with the D8 caps and fixes with sequence-tasks at sonnet and the course checker at opus.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { runScript } from "./harness.mjs";
import { buildKey, fixAttemptRound } from "../../shared-node/keys.mjs";

const STAGE = fileURLToPath(new URL("../../workflows/plan-sequence.js", import.meta.url));
const LENSES = JSON.parse(readFileSync(new URL("../../contracts/lenses.json", import.meta.url), "utf8"));
const ROW = LENSES.rows.find(({ row }) => row === "plan-sequence");
const ARGS = { attempt: 1, pluginRoot: "/plugins/pairingbuddy", task: { description: "plan a feature" } };
const GOOD_REPORT = { ok: true, plan: "docs/plan.md", units: [] };
const PARSED = { cli_exit_code: 0, cli_output: JSON.stringify(GOOD_REPORT), pb_ran: 1, pb_docs: [GOOD_REPORT] };
const OTHER_OK = { cli_exit_code: 0, cli_output: JSON.stringify({ ok: true }) };
const FINDINGS_PER_LENS = ROW.maxFindingsPerLens + 2;

const refuterCallsOf = (calls) => calls.filter(({ opts }) => opts.agentType === "pairingbuddy:refuter");
const sentIdOf = (prompt) => /^Finding id: (.+)$/m.exec(prompt)[1];
const manyFindings = (n) => Array.from({ length: n }, (_, i) => ({ rule: "a rule", severity: "medium", kind: "fix-here", claim: `claim ${i + 1}`, where: "task 1" }));
// Every lens returns more findings than its cap; every refuter lets its finding stand.
const attackedBy = (findings) => async (prompt, { agentType }) => {
  if (agentType === "pairingbuddy:lens") return { pb_key: "k", ambiguity: null, findings };
  if (agentType === "pairingbuddy:refuter") return { pb_key: "k", finding_id: sentIdOf(prompt), verdict: "survives", reason: "it stands", ambiguity: null, not_checked: null };
  if (agentType === "pairingbuddy:runner") return prompt.includes("plan check") ? PARSED : OTHER_OK;
  return {};
};

test("plan-sequence-caps-refute-one-max-refuters-6", async () => {
  const { calls, logs } = await runScript(STAGE, { args: ARGS, agent: attackedBy(manyFindings(FINDINGS_PER_LENS)) });

  assert.equal(ROW.refute, "one", "the map names refute level one");
  assert.equal(ROW.maxRefuters, 6, "the map caps refuters at 6");
  assert.equal(refuterCallsOf(calls).length, 6, "exactly 6 refuters are spawned, though many more findings were returned");
  assert.ok(logs.some((message) => message.includes("trimmed 2 finding(s)")), "the findings past the per-lens cap are trimmed and logged");
});

test("plan-sequence-fix-runs-at-sonnet", async () => {
  const fixKey = buildKey({ stage: "plan-sequence", role: "fix", item: "g1", round: fixAttemptRound(1), attempt: 1 });
  const finding = { rule: "a rule", severity: "medium", kind: "fix-here", claim: "task 3 depends on task 5", where: "task 3" };
  const keyOf = (prompt) => /^Return pb_key exactly as: (.+)$/m.exec(prompt)[1];
  const withOneConfirmedFinding = async (prompt, { agentType }) => {
    if (agentType === "pairingbuddy:lens") {
      const lens = JSON.parse(/<lens>\n(.*)\n<\/lens>/.exec(prompt)[1]);
      return { pb_key: keyOf(prompt), ambiguity: null, findings: lens === "ordering" ? [finding] : [] };
    }
    if (agentType === "pairingbuddy:refuter") return { pb_key: keyOf(prompt), finding_id: sentIdOf(prompt), verdict: "survives", reason: "it stands", ambiguity: null, not_checked: null };
    if (agentType === "pairingbuddy:course-checker") return { pb_key: keyOf(prompt), finding_id: "ordering-1", verdict: "better", mistake: "none", what_went_wrong: "" };
    if (agentType === "pairingbuddy:runner") return prompt.includes("plan check") ? PARSED : OTHER_OK;
    return {};
  };

  const { calls } = await runScript(STAGE, { args: ARGS, agent: withOneConfirmedFinding });

  const sequencerCalls = calls.filter(({ opts }) => opts.agentType === "pairingbuddy:sequence-tasks");
  assert.equal(sequencerCalls.length, 2, "sequence-tasks runs once to write the plan and once to fix the finding");
  const fix = sequencerCalls[1];
  assert.ok(fix.prompt.includes(`Return pb_key exactly as: ${fixKey}`), "the fix call carries the plan-sequence fix key");
  assert.ok(!sequencerCalls[0].prompt.includes(fixKey), "the first sequence-tasks call is not the fix");
  assert.equal(fix.opts.model, "sonnet", "the fix runs at sonnet");
  assert.ok(fix.prompt.includes(finding.claim), "the fix is given the finding to resolve");
  const fixIndex = calls.indexOf(fix);
  const checkerIndex = calls.findIndex(({ opts }) => opts.agentType === "pairingbuddy:course-checker");
  const parseAfterFix = calls.findIndex(({ prompt, opts }, i) => i > fixIndex && opts.agentType === "pairingbuddy:runner" && prompt.includes("plan check"));
  assert.ok(parseAfterFix > fixIndex, "the sonnet fix is followed by a parse of the plan it wrote");
  assert.ok(parseAfterFix < checkerIndex, "the parse of the fixed plan runs before the course checker judges the fix");
});

test("plan-sequence-course-checker-runs-at-opus", () => {
  assert.fail("not implemented: the course checker on a plan-sequence fix runs at model opus, even on the first fix attempt with no rollback yet");
});
