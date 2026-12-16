// Scenario: plan-sequence-attempt-cap-set-aside. Past the attempt cap the auto route sets the work aside with a note and never stops the run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { runScript } from "./harness.mjs";

const STAGE = fileURLToPath(new URL("../../workflows/plan-sequence.js", import.meta.url));
const ARGS = { attempt: 1, pluginRoot: "/plugins/pairingbuddy", task: { description: "plan a feature" } };
const MAX_ATTEMPTS = JSON.parse(readFileSync(fileURLToPath(new URL("../../contracts/lenses.json", import.meta.url)), "utf8")).maxAttempts;
const GOOD_REPORT = { ok: true, plan: "docs/plan.md", units: [] };
const PARSED = { cli_exit_code: 0, cli_output: JSON.stringify(GOOD_REPORT), pb_ran: 1, pb_docs: [GOOD_REPORT] };
const FINDING = { rule: "a rule", severity: "medium", kind: "fix-here", claim: "task 3 depends on task 5", where: "task 3" };

const promptKey = (prompt) => /^Return pb_key exactly as: (.+)$/m.exec(prompt)?.[1] ?? "k";

// The rollback relay: each rollback prints a note and counts the failed attempts, as pb does.
const rollbackDoc = (n) => ({ ok: true, key: "k", note: `rollback note ${n}`, failedAttempts: n, maxAttempts: MAX_ATTEMPTS, capped: n >= MAX_ATTEMPTS, stopped: false });

// Only the ordering lens finds something; the refuter lets it stand and the course checker rejects every fix.
const everyFixRejected = () => {
  let rollbacks = 0;
  return async (prompt, { agentType }) => {
    const pbKey = promptKey(prompt);
    if (agentType === "pairingbuddy:lens") {
      const lens = JSON.parse(/<lens>\n(.*)\n<\/lens>/.exec(prompt)[1]);
      return { pb_key: pbKey, ambiguity: null, findings: lens === "ordering" ? [FINDING] : [] };
    }
    if (agentType === "pairingbuddy:refuter") return { pb_key: pbKey, finding_id: /^Finding id: (.+)$/m.exec(prompt)[1], verdict: "survives", reason: "it stands", ambiguity: null, not_checked: null };
    if (agentType === "pairingbuddy:course-checker") return { pb_key: pbKey, finding_id: "ordering-1", verdict: "wrong-direction", mistake: "wrong-direction", what_went_wrong: "it reorders the wrong tasks" };
    if (agentType === "pairingbuddy:runner") {
      if (prompt.includes("rollback --artifact")) {
        rollbacks += 1;
        const doc = rollbackDoc(rollbacks);
        return { cli_exit_code: 0, cli_output: JSON.stringify(doc), pb_ran: 1, pb_docs: [doc] };
      }
      return prompt.includes("plan check") ? PARSED : { cli_exit_code: 0, cli_output: JSON.stringify({ ok: true }) };
    }
    return {};
  };
};

test("cap-reached-sets-findings-aside-with-note", async () => {
  const { calls, result } = await runScript(STAGE, { args: ARGS, agent: everyFixRejected() });

  const fixCalls = calls.filter(({ prompt, opts }) => opts.agentType === "pairingbuddy:sequence-tasks" && promptKey(prompt).includes(".fix."));
  const rollbacks = calls.filter(({ prompt, opts }) => opts.agentType === "pairingbuddy:runner" && prompt.includes("rollback --artifact"));
  assert.equal(result.lensAttack.capped, true, "the loop ends capped once every fix up to the cap is rejected");
  assert.equal(rollbacks.length, MAX_ATTEMPTS, "one rollback per attempt up to the cap");
  assert.equal(fixCalls.length, MAX_ATTEMPTS, "no sixth fix attempt");
  assert.deepEqual(
    result.lensAttack.lessons,
    Array.from({ length: MAX_ATTEMPTS }, (_, i) => i + 1).map((n) => `rollback note ${n}`),
    "the stage carries the rollback note of every attempt"
  );
  assert.deepEqual(result.review.findings.map(({ outcome }) => outcome), ["left as is"], "the finding is left as is, set aside");
});

test("cap-reached-never-stops-run", async () => {
  const FINISH_DOC = { ok: true, finished: true, stage: "plan-sequence" };
  const finished = { cli_exit_code: 0, cli_output: JSON.stringify(FINISH_DOC), pb_ran: 1, pb_docs: [FINISH_DOC] };
  const rejecting = everyFixRejected();
  const agent = async (prompt, opts) => (opts.agentType === "pairingbuddy:runner" && prompt.includes("stage finish") ? finished : rejecting(prompt, opts));

  const { calls, result } = await runScript(STAGE, { args: ARGS, agent });

  const runnerPrompts = calls.filter(({ opts }) => opts.agentType === "pairingbuddy:runner").map(({ prompt }) => prompt);
  assert.equal(result.lensAttack.capped, true, "the cap was reached");
  assert.ok(runnerPrompts.some((prompt) => prompt.includes("stage finish")), "the stage still runs stage finish after the cap");
  assert.ok(runnerPrompts.every((prompt) => !prompt.includes("stage stop")), "no runner runs stage stop");
  assert.equal(result.stopReason, undefined, "the return carries no stop");
});

test("cap-counts-parse-breaks", async () => {
  const BAD_REPORT = { ok: false, plan: "docs/plan.md", problems: ["task 3 has no acceptance criteria"] };
  const BAD_PARSE = { cli_exit_code: 1, cli_output: JSON.stringify(BAD_REPORT), pb_ran: 1, pb_docs: [BAD_REPORT] };
  const rejecting = everyFixRejected();
  // The plan parses before any fix; once a fix has run, every parse fails, so no fix ever reaches the checker.
  let fixRan = false;
  const agent = async (prompt, opts) => {
    if (opts.agentType === "pairingbuddy:sequence-tasks" && promptKey(prompt).includes(".fix.")) fixRan = true;
    if (opts.agentType === "pairingbuddy:runner" && prompt.includes("plan check")) return fixRan ? BAD_PARSE : PARSED;
    return rejecting(prompt, opts);
  };

  const { calls, result } = await runScript(STAGE, { args: ARGS, agent });

  const fixCalls = calls.filter(({ prompt, opts }) => opts.agentType === "pairingbuddy:sequence-tasks" && promptKey(prompt).includes(".fix."));
  const checkerCalls = calls.filter(({ opts }) => opts.agentType === "pairingbuddy:course-checker");
  const runnerPrompts = calls.filter(({ opts }) => opts.agentType === "pairingbuddy:runner").map(({ prompt }) => prompt);
  assert.equal(checkerCalls.length, 0, "every fix broke the parse, so no course checker is spawned");
  assert.equal(fixCalls.length, MAX_ATTEMPTS, "the parse breaks count toward the cap: five fixes, no sixth");
  assert.equal(result.lensAttack.capped, true, "the loop ends capped after five parse breaks");
  assert.ok(runnerPrompts.every((prompt) => !prompt.includes("stage stop")), "the run goes on: no stage stop");
  assert.equal(result.stopReason, undefined, "the return carries no stop");
});

test("cap-reached-plan-restored-to-last-kept", async () => {
  const { calls } = await runScript(STAGE, { args: ARGS, agent: everyFixRejected() });

  const isFix = ({ prompt, opts }) => opts.agentType === "pairingbuddy:sequence-tasks" && promptKey(prompt).includes(".fix.");
  const isRollback = ({ prompt, opts }) => opts.agentType === "pairingbuddy:runner" && prompt.includes("rollback --artifact");
  const lastFixIndex = calls.map(isFix).lastIndexOf(true);
  const lastFixKey = promptKey(calls[lastFixIndex].prompt);
  const afterLastFix = calls.slice(lastFixIndex + 1);
  assert.ok(lastFixIndex >= 0, "fix attempts ran");
  assert.ok(
    afterLastFix.some((call) => isRollback(call) && call.prompt.includes(`--from ${lastFixKey}`)),
    "the last fix attempt, the one that reaches the cap, is rolled back so the plan file returns to the bytes saved before it"
  );
  assert.equal(afterLastFix.filter(isFix).length, 0, "no further fix rewrites the plan after the cap");
});
