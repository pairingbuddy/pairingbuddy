// Scenario: plan-sequence-stage-flow. The plan-sequence stage runs sequence-tasks, checks the result with the CLI parse, then goes on to the lenses.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { runScript } from "./harness.mjs";
import { lensSlug } from "../../shared-node/keys.mjs";

const STAGE = fileURLToPath(new URL("../../workflows/plan-sequence.js", import.meta.url));
const ARGS = { attempt: 1, pluginRoot: "/plugins/pairingbuddy", task: { description: "plan a feature" } };
const GOOD_REPORT = { ok: true, plan: "docs/plan.md", units: [] };
const goodParse = { cli_exit_code: 0, cli_output: JSON.stringify(GOOD_REPORT), pb_ran: 1, pb_docs: [GOOD_REPORT] };
const FINISH_DOC = { ok: true, finished: true, stage: "plan-sequence" };
const finished = { cli_exit_code: 0, cli_output: JSON.stringify(FINISH_DOC), pb_ran: 1, pb_docs: [FINISH_DOC] };
// The parse check passes; every other runner call (the stage finish) is answered well.
const runnerAnswer = (prompt) => (prompt.includes("plan check") ? goodParse : finished);
const standIn = async (prompt, { agentType }) => (agentType === "pairingbuddy:runner" ? runnerAnswer(prompt) : {});
const LENSES = JSON.parse(readFileSync(new URL("../../contracts/lenses.json", import.meta.url), "utf8"));
const ROW = LENSES.rows.find(({ row }) => row === "plan-sequence");
// A label reads "pb1 <stage> <phase> <role> <item> r<round>"; the item is the lens name.
const slugOfCall = ({ opts }) => opts.label.split(" ")[4];

function pathsIn(prompt) {
  const match = /<paths>\n(.+)\n<\/paths>/.exec(prompt);
  assert.ok(match, "the prompt carries a <paths> block");
  return JSON.parse(match[1]);
}

test("plan-sequence-starts-sequence-tasks", async () => {
  const pbKey = "plan-sequence.sequence-tasks.-.r1.a1";

  const { calls, result } = await runScript(STAGE, { args: ARGS, agent: standIn });

  const sequencerCalls = calls.filter(({ opts }) => opts.agentType === "pairingbuddy:sequence-tasks");
  assert.equal(sequencerCalls.length, 1, "sequence-tasks is started once");
  const [{ prompt }] = sequencerCalls;
  assert.deepEqual(pathsIn(prompt), {
    tracer_bullets: ".pairingbuddy/plan/plan-tracer-bullets.json",
    requirements: ".pairingbuddy/plan/plan-requirements.json",
    architecture: ".pairingbuddy/plan/plan-architecture.json",
    plan_config: ".pairingbuddy/plan/plan-config.json",
  }, "sequence-tasks gets the tracer bullets, requirements, architecture and plan-config paths");
  assert.ok(prompt.includes(`Return pb_key exactly as: ${pbKey}`), "the prompt carries the pb key");
  assert.equal(result.pbKey, pbKey, "the stage returns the pb key of sequence-tasks");
});

test("plan-sequence-parses-before-lenses", async () => {
  const answering = async (prompt, { agentType }) => (agentType === "pairingbuddy:runner" ? runnerAnswer(prompt) : {});

  const { calls } = await runScript(STAGE, { args: ARGS, agent: answering });

  const types = calls.map(({ opts }) => opts.agentType);
  const sequencerIndex = types.indexOf("pairingbuddy:sequence-tasks");
  const parseIndex = calls.findIndex(({ opts, prompt }) => opts.agentType === "pairingbuddy:runner" && /plan check/.test(prompt));
  assert.notEqual(parseIndex, -1, "the CLI parse check runs through the runner");
  assert.ok(parseIndex > sequencerIndex, "the parse check runs after sequence-tasks returns");
  assert.ok(!types.slice(0, parseIndex).includes("pairingbuddy:lens"), "no lens agent starts before the parse check");
});

test("plan-sequence-good-parse-runs-lenses", async () => {
  const answering = async (prompt, { agentType }) => {
    if (agentType === "pairingbuddy:lens") return { findings: [] };
    if (agentType === "pairingbuddy:runner") return runnerAnswer(prompt);
    return {};
  };

  const { calls } = await runScript(STAGE, { args: ARGS, agent: answering });

  const lensSlugs = calls.filter(({ opts }) => opts.agentType === "pairingbuddy:lens").map(slugOfCall);
  assert.deepEqual(lensSlugs, ROW.lenses.map(({ name }) => lensSlug(name)), "the lenses of the plan-sequence row run once the parse passes");
  const last = calls.at(-1);
  assert.equal(last.opts.agentType, "pairingbuddy:runner", "the last agent is a runner");
  assert.ok(last.prompt.includes("pb.mjs stage finish"), "the stage ends through stage finish, after the lenses");
});

test("plan-sequence-has-built-workflow", () => {
  const stages = JSON.parse(readFileSync(new URL("../../contracts/stages.json", import.meta.url), "utf8"));

  const names = stages.taskTypes.plan.nodes.map(({ name }) => name);

  assert.ok(existsSync(STAGE), "workflows/plan-sequence.js is built");
  assert.ok(names.includes("plan-sequence"), "plan-sequence is registered in the plan task type");
  assert.ok(names.indexOf("plan-sequence") > names.indexOf("plan-tracers"), "plan-sequence comes after plan-tracers");
});

test("stage-fix-instruction-names-reported-plan-path", async () => {
  const reportedPlan = "planning/out/my-plan.md";
  const report = { ok: true, plan: reportedPlan, units: [] };
  const parsed = { cli_exit_code: 0, cli_output: JSON.stringify(report), pb_ran: 1, pb_docs: [report] };
  const finding = { rule: "a rule", severity: "medium", kind: "fix-here", claim: "task 3 depends on task 5", where: "task 3" };
  const promptKey = (prompt) => /^Return pb_key exactly as: (.+)$/m.exec(prompt)?.[1] ?? "k";
  // Only the ordering lens finds something; the refuter lets it stand, so the fixer runs after the first sequence-tasks call.
  const answering = async (prompt, { agentType }) => {
    if (agentType === "pairingbuddy:lens") {
      const lens = JSON.parse(/<lens>\n(.*)\n<\/lens>/.exec(prompt)[1]);
      return { pb_key: promptKey(prompt), ambiguity: null, findings: lens === "ordering" ? [finding] : [] };
    }
    if (agentType === "pairingbuddy:refuter") return { pb_key: promptKey(prompt), finding_id: /^Finding id: (.+)$/m.exec(prompt)[1], verdict: "survives", reason: "it stands", ambiguity: null, not_checked: null };
    if (agentType === "pairingbuddy:course-checker") return { pb_key: promptKey(prompt), finding_id: "ordering-1", verdict: "better", mistake: "none", what_went_wrong: "" };
    if (agentType === "pairingbuddy:runner") return prompt.includes("plan check") ? parsed : finished;
    return {};
  };

  const { calls } = await runScript(STAGE, { args: ARGS, agent: answering });

  const sequencerCalls = calls.filter(({ opts }) => opts.agentType === "pairingbuddy:sequence-tasks");
  assert.ok(sequencerCalls.length >= 2, "sequence-tasks runs again as the fixer after the first plan");
  const fixInstruction = sequencerCalls[1].prompt;
  assert.ok(fixInstruction.includes(`Revise the plan at ${reportedPlan}`), "the fixer is told to revise the plan at the reported path");
  assert.ok(!fixInstruction.includes("docs/plan.md"), "the fixer is not pointed at docs/plan.md");
});

test("stage-rerun-with-parse-errors-avoids-default-plan-path", async () => {
  const reportedPlan = "planning/out/my-plan.md";
  const badReport = { ok: false, plan: reportedPlan, problems: ["the plan has no tasks"] };
  const badParse = { cli_exit_code: 1, cli_output: JSON.stringify(badReport), pb_ran: 1, pb_docs: [badReport] };
  const goodReport = { ok: true, plan: reportedPlan, units: [] };
  const goodParsed = { cli_exit_code: 0, cli_output: JSON.stringify(goodReport), pb_ran: 1, pb_docs: [goodReport] };
  let parses = 0;
  const answering = async (prompt, { agentType }) => {
    if (agentType === "pairingbuddy:lens") return { findings: [] };
    if (agentType !== "pairingbuddy:runner") return {};
    if (!prompt.includes("plan check")) return finished;
    parses += 1;
    return parses === 1 ? badParse : goodParsed;
  };

  const { calls } = await runScript(STAGE, { args: ARGS, agent: answering });

  const sequencerCalls = calls.filter(({ opts }) => opts.agentType === "pairingbuddy:sequence-tasks");
  assert.equal(sequencerCalls.length, 2, "sequence-tasks runs again after the failed parse");
  const rerun = sequencerCalls[1].prompt;
  assert.ok(rerun.includes("the plan has no tasks"), "the rerun carries the parse errors");
  assert.ok(rerun.includes(reportedPlan), "the rerun names the reported plan path");
  assert.ok(!rerun.includes("docs/plan.md"), "the rerun is not pointed at docs/plan.md");
});
