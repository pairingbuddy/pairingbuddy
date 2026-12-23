import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

import { keyInPrompt, runScript } from "./harness.mjs";
import { OPENING, judgingCommands } from "../../shared-node/call-results.mjs";

// How many agents one new_feature task of N tests spawns, stage by stage, on its plain path: every pb command answered,
// every review finding a fix. Each stage runs on a synthetic pb, and pb's runner-return hook is played as it runs live:
// a return whose key judgingCommands names gets pb's record of those commands, and a stage's first call runs its opening
// commands (OPENING), so no runner wraps them. The counts are
// the speed budget: each agent is a cold start and a re-read of the task (a runner took 16-28 s to wrap a 1-5 s pb step).
const N = 10;
const TASK_TYPE = "new_feature";
const RUNNER = "pairingbuddy:runner";
const STAGES = ["intake", "code-scenarios", "code-tdd", "code-safety-net", "pr-draft"];
const stagePath = (stage) => fileURLToPath(new URL(`../../workflows/${stage}.js`, import.meta.url));
const ARGS = { attempt: 1, pluginRoot: "/plugins/pairingbuddy", task: { description: "add a total to the cart" }, taskType: TASK_TYPE };

const ids = Array.from({ length: N }, (_, i) => `t${i + 1}`);
const row = (test_id) => ({ test_id, test_case_id: test_id, scenario_id: "s1", runner_id: "pytest", test_file: "tests/test_cart.py", test_function: `test_${test_id}` });
const SNAPSHOT = { ok: true, paths: ["src/cart.py"], taskType: TASK_TYPE, rolledBack: 0, suiteRun: true };

// What pb prints for each command of a call, on the plain path.
function pbDocFor(words, stage) {
  if (words === "stage args") return { ok: true, args: ARGS, opening: OPENING[stage] ?? [] };
  if (words === "tdd state") return { ok: true, scenarios: "s.json", tests: null, red: [], green: [], covered: [] };
  if (words.startsWith("snapshot")) return SNAPSHOT;
  if (words === "stage finish") return { ok: true, finished: true, stage, attempt: 1 };
  if (words === "pr lint") return { ok: true };
  return { ok: true };
}

const record = (pbKey, commands) => {
  const stage = pbKey.split(".")[0];
  const docs = commands.map((words) => pbDocFor(words, stage));
  return { pb_key: pbKey, cli_exit_code: 0, cli_output: docs.map((doc) => JSON.stringify(doc)).join("\n"), pb_ran: docs.length, pb_docs: docs };
};

const commandsOf = (prompt) => (/<commands>\n([\s\S]*?)\n<\/commands>/.exec(prompt)?.[1] ?? "").split("\n").filter(Boolean).map((line) => line.replace(/^node \S+ /, "").replace(/ --call \S+$/, ""));

// Every review lens finds one high and one medium finding, which nobody refutes, and every fix is judged better.
const finding = (severity, n) => ({ rule: "r", severity, kind: "fix-here", title: `t${n}`, claim: `c${n}`, where: "src/cart.py" });
function workerReturn(agentType, pbKey, prompt) {
  const role = agentType.replace("pairingbuddy:", "");
  const base = { pb_key: pbKey, ambiguity: "", not_checked: "", commit_subject: "x", files_changed: ["src/cart.py", "tests/test_cart.py"], notes: "" };
  if (role === "classify-task") return { ...base, task_type: TASK_TYPE, confidence: "high" };
  if (role === "enumerate-scenarios-and-test-cases") return { ...base, scenarios: [{ scenario_id: "s1", test_cases: ids.map((id) => ({ test_case_id: id })) }] };
  if (role === "create-test-placeholders") return { ...base, tests: ids.map(row) };
  if (role === "verify-test-coverage") return { ...base, gaps: [] };
  if (role === "lens") return { ...base, focus_changes: [], findings: [finding("high", 1), finding("medium", 2)] };
  if (role === "refuter") return { ...base, finding_id: /Finding id: (\S+)/.exec(prompt)?.[1], verdict: "stands", reason: "r" };
  if (role === "course-checker") return { ...base, finding_id: /"id":\s*"([^"]+)"/.exec(prompt)?.[1], verdict: "better", mistake: "none", what_went_wrong: "" };
  if (role === "draft-pull-request") return { ...base, title: "Add a cart total", body: "b" };
  return base;
}

async function agentsOf(stage) {
  const counts = {};
  const agent = async (prompt, opts) => {
    const pbKey = keyInPrompt(prompt) ?? /pb_key[^\n]*?(\S+\.r\d+\.a\d+)/.exec(prompt)?.[1];
    const type = opts.agentType === RUNNER ? "runner" : opts.agentType.replace("pairingbuddy:", "");
    counts[type] = (counts[type] ?? 0) + 1;
    if (opts.agentType === RUNNER) return record(pbKey, pbKey.split(".")[2] === "args" ? ["stage args", ...(OPENING[stage] ?? [])] : commandsOf(prompt));
    const returned = workerReturn(opts.agentType, pbKey, prompt);
    const judging = judgingCommands(pbKey, returned);
    return judging.length === 0 ? returned : { ...returned, pb_call: { commands: judging, ...record(pbKey, judging) } };
  };
  const { result } = await runScript(stagePath(stage), { args: ARGS, agent, pbArgs: null });
  return { counts, result };
}

const total = (counts) => Object.values(counts).reduce((sum, n) => sum + n, 0);

test("agents-per-task-of-ten-tests-stay-within-the-speed-budget", async () => {
  const byStage = {};
  for (const stage of STAGES) {
    const { counts, result } = await agentsOf(stage);
    assert.equal(result.stopReason ?? null, null, `${stage} ends on the plain path: ${JSON.stringify(result.stopReason)}`);
    byStage[stage] = counts;
  }
  const all = Object.values(byStage).reduce((sum, counts) => sum + total(counts), 0);
  const runners = Object.values(byStage).reduce((sum, counts) => sum + (counts.runner ?? 0), 0);
  console.log(JSON.stringify({ N, all, runners, byStage }, null, 1));
  // Before the speed cuts: 94 agents, 23 of them runners.
  assert.ok(all <= 57, `one task of ${N} tests spawns ${all} agents`);
  assert.ok(runners <= 8, `one task of ${N} tests spawns ${runners} runner agents`);
});
