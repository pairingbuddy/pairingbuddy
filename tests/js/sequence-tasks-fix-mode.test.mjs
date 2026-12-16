// Scenario: sequence-tasks-fix-mode. sequence-tasks can run as the fixer on a plan it wrote, within the plan-sequence contract.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { runScript } from "./harness.mjs";

const DOC = readFileSync(new URL("../../agents/sequence-tasks.md", import.meta.url), "utf8");

test("sequence-tasks-doc-describes-fix-inputs", () => {
  const start = DOC.search(/^#{2,3} .*\bfix/im);
  assert.notEqual(start, -1, "the doc has no section about running as the fixer");
  const body = DOC.slice(start);
  const afterHeading = body.indexOf("\n") + 1;
  const nextHeading = body.slice(afterHeading).search(/^#{1,3} /m);
  const fix = nextHeading === -1 ? body : body.slice(0, afterHeading + nextHeading);

  assert.match(
    fix,
    /read the findings/i,
    "the fix section does not say it reads the findings",
  );
  assert.match(
    fix,
    /(latest|last) kept[^.\n]*sequence[_ ]result/i,
    "the fix section does not say it reads the latest kept sequence result",
  );
  assert.match(
    fix,
    /only what the findings name/i,
    "the fix section does not say it changes only what the findings name",
  );
  assert.match(
    fix,
    /same[^.\n]*(plan-sequence|sequence)[^.\n]*(result|schema)/i,
    "the fix section does not say it returns the same plan-sequence result schema",
  );
});

const STAGE = fileURLToPath(new URL("../../workflows/plan-sequence.js", import.meta.url));
const ARGS = { attempt: 1, pluginRoot: "/plugins/pairingbuddy", task: { description: "plan a feature" } };
const PLAN_PATH = "docs/plan.md";
const GOOD_REPORT = { ok: true, plan: PLAN_PATH, units: [] };
const PARSED = { cli_exit_code: 0, cli_output: JSON.stringify(GOOD_REPORT), pb_ran: 1, pb_docs: [GOOD_REPORT] };
const OTHER_OK = { cli_exit_code: 0, cli_output: JSON.stringify({ ok: true }) };
const FINDING = { rule: "a rule", severity: "medium", kind: "fix-here", claim: "task 3 depends on task 5", where: "task 3" };

const fixingAgent = async (prompt, { agentType }) => {
  const pbKey = /^Return pb_key exactly as: (.+)$/m.exec(prompt)?.[1] ?? "k";
  if (agentType === "pairingbuddy:lens") {
    const lens = JSON.parse(/<lens>\n(.*)\n<\/lens>/.exec(prompt)[1]);
    return { pb_key: pbKey, ambiguity: null, findings: lens === "ordering" ? [FINDING] : [] };
  }
  if (agentType === "pairingbuddy:refuter") return { pb_key: pbKey, finding_id: /^Finding id: (.+)$/m.exec(prompt)[1], verdict: "survives", reason: "it stands", ambiguity: null, not_checked: null };
  if (agentType === "pairingbuddy:course-checker") return { pb_key: pbKey, finding_id: "ordering-1", verdict: "better", mistake: "none", what_went_wrong: "" };
  if (agentType === "pairingbuddy:runner") return prompt.includes("plan check") ? PARSED : OTHER_OK;
  return {};
};

test("plan-sequence-fix-given-plan-path-and-before-artifact", async () => {
  const { calls } = await runScript(STAGE, { args: ARGS, agent: fixingAgent });

  const sequencerCalls = calls.filter(({ opts }) => opts.agentType === "pairingbuddy:sequence-tasks");
  const first = sequencerCalls[0];
  const fix = sequencerCalls.find(({ prompt }) => prompt !== first.prompt);
  assert.ok(fix, "sequence-tasks is started a second time as the fixer");
  const paths = JSON.parse(/<paths>\n(.+)\n<\/paths>/.exec(fix.prompt)[1]);
  const firstKey = /^Return pb_key exactly as: (.+)$/m.exec(first.prompt)[1];
  assert.ok(fix.prompt.includes(`Revise the plan at ${PLAN_PATH}`), "the fix instruction names the plan path");
  assert.equal(paths.sequence_result, `.pairingbuddy/run/task/artifacts/${firstKey}.json`, "the inputs carry the latest kept sequence_result artifact path");
});
