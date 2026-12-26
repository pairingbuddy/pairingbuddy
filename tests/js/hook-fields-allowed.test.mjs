import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

import { keyInPrompt, runScript } from "./harness.mjs";
import { OPENING, judgingCommands, runnerReturn } from "../../shared-node/call-results.mjs";

// pb's runner-return hook (hooks/runner-return.mjs) edits a return before its schema judges it: a runner's return gets
// pb's record of its commands (runnerReturn), and any other agent whose key a rule names gets pb_call. A schema that
// forbids a field the hook adds turns every StructuredOutput of that step into a refusal, and the step dies with no
// return (live safety net: the docs update was refused four times over pb_call). So for every agent call of every
// stage, the schema it is given must allow each field the hook can add to its return.
const RUNNER = "pairingbuddy:runner";
const TASK_TYPE = "new_feature";
const STAGES = ["intake", "code-scenarios", "code-tdd", "code-safety-net", "pr-draft", "code-config"];
const stagePath = (stage) => fileURLToPath(new URL(`../../workflows/${stage}.js`, import.meta.url));
const ARGS = { attempt: 1, pluginRoot: "/plugins/pairingbuddy", task: { description: "add a total to the cart" }, taskType: TASK_TYPE };
const ids = ["t1", "t2"];
const row = (test_id) => ({ test_id, test_case_id: test_id, scenario_id: "s1", runner_id: "pytest", test_file: "tests/test_cart.py", test_function: `test_${test_id}` });
const SNAPSHOT = { ok: true, paths: ["src/cart.py"], taskType: TASK_TYPE, rolledBack: 0, suiteRun: true };

function pbDocFor(words, stage) {
  if (words === "stage args") return { ok: true, args: ARGS, opening: OPENING[stage] ?? [] };
  if (words === "tdd state") return { ok: true, scenarios: "s.json", tests: null, red: [], green: [], covered: [] };
  if (words.startsWith("snapshot")) return SNAPSHOT;
  if (words === "stage finish") return { ok: true, finished: true, stage, attempt: 1 };
  return { ok: true };
}
const recordsOf = (stage, commands) => commands.map((words) => {
  const doc = pbDocFor(words, stage);
  return { words: words.split(" "), exitCode: 0, output: `${JSON.stringify(doc)}\n`, doc };
});
const commandsOf = (prompt) => (/<commands>\n([\s\S]*?)\n<\/commands>/.exec(prompt)?.[1] ?? "").split("\n").filter(Boolean).map((line) => line.replace(/^node \S+ /, "").replace(/ --call \S+$/, ""));

const finding = (severity, n) => ({ rule: "r", severity, kind: "fix-here", title: `t${n}`, claim: `c${n}`, where: "src/cart.py" });
function workerReturn(role, pbKey, prompt) {
  const base = { pb_key: pbKey, ambiguity: "", not_checked: "", commit_subject: "x", files_changed: ["src/cart.py"], notes: "" };
  if (role === "classify-task") return { ...base, task_type: TASK_TYPE, confidence: "high" };
  if (role === "enumerate-scenarios-and-test-cases") return { ...base, scenarios: [{ scenario_id: "s1", test_cases: ids.map((id) => ({ test_case_id: id })) }] };
  if (role === "create-test-placeholders") return { ...base, tests: ids.map(row) };
  if (role === "verify-test-coverage") return { ...base, gaps: [] };
  if (role === "lens") return { ...base, focus_changes: [], findings: [finding("high", 1)] };
  if (role === "refuter") return { ...base, finding_id: /Finding id: (\S+)/.exec(prompt)?.[1], verdict: "stands", reason: "r" };
  if (role === "course-checker") return { ...base, finding_id: /"id":\s*"([^"]+)"/.exec(prompt)?.[1], verdict: "better", mistake: "none", what_went_wrong: "" };
  if (role === "draft-pull-request") return { ...base, title: "Add a cart total", body: "b" };
  return base;
}

// Every return a role can give that a rule reads: a rule that rides only on some returns (a coverage check with no gap, a
// course check that found the fix worse) still adds pb_call on those.
const RULE_RETURNS = [{ gaps: [] }, { verdict: "worse", mistake: "none" }];
const hookCanAdd = (pbKey, returned) => [returned, ...RULE_RETURNS].some((r) => judgingCommands(pbKey, r).length > 0);

const allows = (schema, field) => schema.additionalProperties !== false || Object.hasOwn(schema.properties ?? {}, field);

async function callsOf(stage) {
  const calls = [];
  const agent = async (prompt, opts) => {
    const pbKey = keyInPrompt(prompt) ?? /pb_key[^\n]*?(\S+\.r\d+\.a\d+)/.exec(prompt)?.[1];
    if (opts.agentType === RUNNER) {
      const commands = pbKey.split(".")[2] === "args" ? ["stage args", ...(OPENING[stage] ?? [])] : commandsOf(prompt);
      const returned = runnerReturn({ pb_key: pbKey }, recordsOf(stage, commands));
      calls.push({ agentType: opts.agentType, pbKey, schema: opts.schema, added: Object.keys(returned).filter((k) => k !== "pb_key") });
      return returned;
    }
    const returned = workerReturn(opts.agentType.replace("pairingbuddy:", ""), pbKey, prompt);
    calls.push({ agentType: opts.agentType, pbKey, schema: opts.schema, added: hookCanAdd(pbKey, returned) ? ["pb_call"] : [] });
    const judging = judgingCommands(pbKey, returned);
    if (judging.length === 0) return returned;
    return { ...returned, pb_call: { commands: judging, ...runnerReturn({}, recordsOf(stage, judging)) } };
  };
  const { result } = await runScript(stagePath(stage), { args: ARGS, agent, pbArgs: null });
  assert.equal(result.stopReason ?? null, null, `${stage} ends on the plain path: ${JSON.stringify(result.stopReason)}`);
  return calls;
}

test("every-schema-a-stage-passes-allows-the-fields-pbs-hook-adds-to-that-return", async () => {
  const refused = [];
  let judged = 0;
  for (const stage of STAGES) {
    for (const { agentType, pbKey, schema, added } of await callsOf(stage)) {
      if (schema === undefined) continue;
      judged += added.length;
      for (const field of added) if (!allows(schema, field)) refused.push(`${stage}: ${agentType} (${pbKey}) refuses ${field}`);
    }
  }
  assert.ok(judged > 0, "the stages make calls the hook edits");
  assert.deepEqual([...new Set(refused)], []);
});
