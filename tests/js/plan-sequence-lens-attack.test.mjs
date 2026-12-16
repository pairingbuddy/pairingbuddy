// Scenario: plan-sequence-lens-caps-and-models. The plan-sequence stage attacks the plan with the D8 caps and fixes with sequence-tasks at sonnet and the course checker at opus.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { runScript } from "./harness.mjs";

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

test("plan-sequence-fix-runs-at-sonnet", () => {
  assert.fail("not implemented: the sequence-tasks fix call for a confirmed finding carries model sonnet and the plan-sequence fix key");
});

test("plan-sequence-course-checker-runs-at-opus", () => {
  assert.fail("not implemented: the course checker on a plan-sequence fix runs at model opus, even on the first fix attempt with no rollback yet");
});
