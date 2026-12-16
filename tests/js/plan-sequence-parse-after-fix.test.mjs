// Scenario: plan-sequence-parse-after-fix. The parse re-runs after each fix; a fix that breaks it counts as broke-something with no model and is rolled back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

import { runScript } from "./harness.mjs";
import { buildKey, fixAttemptRound } from "../../shared-node/keys.mjs";

const STAGE = fileURLToPath(new URL("../../workflows/plan-sequence.js", import.meta.url));
const ARGS = { attempt: 1, pluginRoot: "/plugins/pairingbuddy", task: { description: "plan a feature" } };
const GOOD_REPORT = { ok: true, plan: "docs/plan.md", units: [] };
const PARSED = { cli_exit_code: 0, cli_output: JSON.stringify(GOOD_REPORT), pb_ran: 1, pb_docs: [GOOD_REPORT] };
const OTHER_OK = { cli_exit_code: 0, cli_output: JSON.stringify({ ok: true }) };
const FINDING = { rule: "a rule", severity: "medium", kind: "fix-here", claim: "task 3 depends on task 5", where: "task 3" };

// Only the ordering lens finds something; every refuter lets it stand, the course checker calls the fix better and every parse passes.
const oneKeptFix = async (prompt, { agentType }) => {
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

test("parse-reruns-after-each-kept-fix", async () => {
  const fixKey = buildKey({ stage: "plan-sequence", role: "fix", item: "g1", round: fixAttemptRound(1), attempt: 1 });

  const { calls } = await runScript(STAGE, { args: ARGS, agent: oneKeptFix });

  const fixIndex = calls.findIndex(({ prompt, opts }) => opts.agentType === "pairingbuddy:sequence-tasks" && prompt.includes(`Return pb_key exactly as: ${fixKey}`));
  assert.notEqual(fixIndex, -1, "the ordering finding is fixed by sequence-tasks");
  const parseIndexes = calls.flatMap(({ prompt, opts }, index) => (opts.agentType === "pairingbuddy:runner" && prompt.includes("plan check") ? [index] : []));
  assert.equal(parseIndexes.filter((index) => index < fixIndex).length, 1, "the plan is parsed once before the fix");
  assert.equal(parseIndexes.filter((index) => index > fixIndex).length, 1, "the kept fix is parsed again, one more plan check than before it");
});

test("fix-that-breaks-parse-is-broke-something-no-model", async () => {
  const BAD_REPORT = { ok: false, plan: "docs/plan.md", problems: ["task 3 has no acceptance criteria"] };
  const BAD_PARSE = { cli_exit_code: 1, cli_output: JSON.stringify(BAD_REPORT), pb_ran: 1, pb_docs: [BAD_REPORT] };
  const brokenAttemptCheckerKey = buildKey({ stage: "plan-sequence", role: "course-checker", item: "g1", round: fixAttemptRound(1), attempt: 1 });
  const retryCheckerKey = buildKey({ stage: "plan-sequence", role: "course-checker", item: "g1", round: fixAttemptRound(2), attempt: 1 });
  const brokenFixKey = buildKey({ stage: "plan-sequence", role: "fix", item: "g1", round: fixAttemptRound(1), attempt: 1 });
  let latestFixKey = null;
  // A parse reports ok false only while the latest fix run is the first attempt's; before any fix and after the retry it passes.
  const agent = async (prompt, opts) => {
    if (opts.agentType === "pairingbuddy:sequence-tasks") latestFixKey = /^Return pb_key exactly as: (.+)$/m.exec(prompt)?.[1] ?? null;
    if (opts.agentType === "pairingbuddy:runner" && prompt.includes("plan check")) return latestFixKey === brokenFixKey ? BAD_PARSE : PARSED;
    return oneKeptFix(prompt, opts);
  };

  const { calls } = await runScript(STAGE, { args: ARGS, agent });

  const checkerCalls = calls.filter(({ opts }) => opts.agentType === "pairingbuddy:course-checker");
  assert.equal(
    checkerCalls.some(({ prompt }) => prompt.includes(`Return pb_key exactly as: ${brokenAttemptCheckerKey}`)),
    false,
    "no course checker is spawned for the attempt whose fix broke the parse"
  );
  assert.equal(checkerCalls.length, 1, "only the retry attempt, whose parse passed, reaches a course checker");
  assert.ok(checkerCalls[0].prompt.includes(`Return pb_key exactly as: ${retryCheckerKey}`), "the one checker judges the retry fix");
});

test("fix-that-breaks-parse-is-rolled-back", async () => {
  const BAD_REPORT = { ok: false, plan: "docs/plan.md", problems: ["task 3 has no acceptance criteria"] };
  const BAD_PARSE = { cli_exit_code: 1, cli_output: JSON.stringify(BAD_REPORT), pb_ran: 1, pb_docs: [BAD_REPORT] };
  const brokenFixKey = buildKey({ stage: "plan-sequence", role: "fix", item: "g1", round: fixAttemptRound(1), attempt: 1 });
  let latestFixKey = null;
  const agent = async (prompt, opts) => {
    if (opts.agentType === "pairingbuddy:sequence-tasks") latestFixKey = /^Return pb_key exactly as: (.+)$/m.exec(prompt)?.[1] ?? null;
    if (opts.agentType === "pairingbuddy:runner" && prompt.includes("plan check")) return latestFixKey === brokenFixKey ? BAD_PARSE : PARSED;
    return oneKeptFix(prompt, opts);
  };

  const { calls } = await runScript(STAGE, { args: ARGS, agent });

  const fixIndex = calls.findIndex(({ prompt, opts }) => opts.agentType === "pairingbuddy:sequence-tasks" && prompt.includes(`Return pb_key exactly as: ${brokenFixKey}`));
  assert.notEqual(fixIndex, -1, "the ordering finding is fixed by sequence-tasks");
  const rollbackIndexes = calls.flatMap(({ prompt, opts }, index) => (opts.agentType === "pairingbuddy:runner" && prompt.includes(`rollback --artifact --from ${brokenFixKey}`) ? [index] : []));
  assert.equal(rollbackIndexes.length, 1, "the fix that broke the parse is rolled back once, from its own fix key");
  assert.ok(rollbackIndexes[0] > fixIndex, "the rollback runs after the broken fix");
});

test("broke-parse-error-reaches-next-fix", async () => {
  const BAD_REPORT = { ok: false, plan: "docs/plan.md", problems: ["task 3 has no acceptance criteria"] };
  const BAD_PARSE = { cli_exit_code: 1, cli_output: JSON.stringify(BAD_REPORT), pb_ran: 1, pb_docs: [BAD_REPORT] };
  const brokenFixKey = buildKey({ stage: "plan-sequence", role: "fix", item: "g1", round: fixAttemptRound(1), attempt: 1 });
  const retryFixKey = buildKey({ stage: "plan-sequence", role: "fix", item: "g1", round: fixAttemptRound(2), attempt: 1 });
  let latestFixKey = null;
  const agent = async (prompt, opts) => {
    if (opts.agentType === "pairingbuddy:sequence-tasks") latestFixKey = /^Return pb_key exactly as: (.+)$/m.exec(prompt)?.[1] ?? null;
    if (opts.agentType === "pairingbuddy:runner" && prompt.includes("plan check")) return latestFixKey === brokenFixKey ? BAD_PARSE : PARSED;
    return oneKeptFix(prompt, opts);
  };

  const { calls } = await runScript(STAGE, { args: ARGS, agent });

  const fixCalls = calls.filter(({ opts }) => opts.agentType === "pairingbuddy:sequence-tasks");
  const firstFix = fixCalls.find(({ prompt }) => prompt.includes(`Return pb_key exactly as: ${brokenFixKey}`));
  const retryFix = fixCalls.find(({ prompt }) => prompt.includes(`Return pb_key exactly as: ${retryFixKey}`));
  assert.ok(firstFix, "the first fix runs");
  assert.ok(retryFix, "a retry fix runs after the broken one is rolled back");
  assert.equal(firstFix.prompt.includes("<what_went_wrong>"), false, "the first fix has no notes");
  const notes = /<what_went_wrong>([\s\S]*?)<\/what_went_wrong>/.exec(retryFix.prompt)?.[1] ?? "";
  assert.ok(notes.includes("task 3 has no acceptance criteria"), "the retry fix's what_went_wrong carries the parse error of the broken fix");
});

test("parse-ok-fix-still-goes-to-checker", () => {
  assert.fail("not implemented: a fix whose parse passes goes on to the course checker, so a parsing but wrong fix is still judged");
});

test("parse-with-no-report-is-unjudged-not-passed", () => {
  assert.fail("not implemented: a parse run that prints no usable report after a fix does not pass the fix: it is set aside unjudged and the group is tried again");
});
