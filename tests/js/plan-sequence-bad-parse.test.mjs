// Scenario: plan-sequence-bad-plan-back-to-sequence-tasks. A plan that fails the parse goes back to sequence-tasks and is set aside with a note after the reruns, never stopping the run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

import { blockOf, runScript } from "./harness.mjs";

const STAGE = fileURLToPath(new URL("../../workflows/plan-sequence.js", import.meta.url));
const ARGS = { attempt: 1, pluginRoot: "/plugins/pairingbuddy", task: { description: "plan a feature" } };
const BAD_REPORT = { ok: false, plan: "docs/plan.md", problems: ["the plan has no tasks"] };
const BAD_PARSE = { cli_exit_code: 1, cli_output: JSON.stringify(BAD_REPORT), pb_ran: 1, pb_docs: [BAD_REPORT] };
const FINISH_DOC = { ok: true, finished: true, stage: "plan-sequence" };
const FINISHED = { cli_exit_code: 0, cli_output: JSON.stringify(FINISH_DOC), pb_ran: 1, pb_docs: [FINISH_DOC] };
// The parse check fails; every other runner call (the stage finish) is answered well.
const failingParse = (prompt) => (prompt.includes("plan check") ? BAD_PARSE : FINISHED);
const ANALYST_TYPES = ["pairingbuddy:lens", "pairingbuddy:refuter", "pairingbuddy:synthesizer"];
const analystAgentTypes = (calls) => calls.map(({ opts }) => opts.agentType).filter((type) => ANALYST_TYPES.includes(type));

test("bad-parse-no-lens-runs", async () => {
  const answering = async (prompt, { agentType }) => {
    if (agentType === "pairingbuddy:runner") return failingParse(prompt);
    if (agentType === "pairingbuddy:lens") return { findings: [] };
    return {};
  };

  const { calls } = await runScript(STAGE, { args: ARGS, agent: answering });

  const parseRan = calls.some(({ opts, prompt }) => opts.agentType === "pairingbuddy:runner" && prompt.includes("plan check"));
  assert.ok(parseRan, "the parse check ran and failed");
  assert.deepEqual(analystAgentTypes(calls), [], "no lens, refuter or synthesizer agent is started while the parse fails");
});

test("bad-parse-sent-back-with-errors", async () => {
  const answering = async (prompt, { agentType }) => (agentType === "pairingbuddy:runner" ? failingParse(prompt) : {});
  const keyIn = (prompt) => /Return pb_key exactly as: (\S+)/.exec(prompt)?.[1];
  // A block is an opening tag, the text on its own lines, and the same closing tag.
  const blockHolding = (text) => new RegExp(`<(\\w+)>\\n[^<]*${text}[^<]*\\n</\\1>`);

  const { calls } = await runScript(STAGE, { args: ARGS, agent: answering });

  const [first, rerun] = calls.filter(({ opts }) => opts.agentType === "pairingbuddy:sequence-tasks");
  assert.ok(rerun, "a failed parse starts sequence-tasks again");
  assert.match(rerun.prompt, blockHolding("the plan has no tasks"), "the parse errors are carried as data in a block");
  const firstKey = keyIn(first.prompt);
  assert.ok(firstKey, "the first prompt carries a pb key");
  const rerunKey = keyIn(rerun.prompt);
  assert.ok(rerunKey, "the rerun prompt carries a pb key");
  assert.notEqual(rerunKey, firstKey, "the rerun has a new pb key");
});

test("bad-parse-rerun-fixed-goes-to-lenses", async () => {
  const GOOD_REPORT = { ok: true, plan: "docs/plan.md", units: [] };
  const GOOD_PARSE = { cli_exit_code: 0, cli_output: JSON.stringify(GOOD_REPORT), pb_ran: 1, pb_docs: [GOOD_REPORT] };
  let parses = 0;
  let sequenced = 0;
  const answering = async (prompt, { agentType }) => {
    if (agentType === "pairingbuddy:sequence-tasks") return { plan_marker: `plan-from-run-${++sequenced}` };
    if (agentType === "pairingbuddy:runner" && prompt.includes("plan check")) return ++parses === 1 ? BAD_PARSE : GOOD_PARSE;
    if (agentType === "pairingbuddy:runner") return GOOD_PARSE;
    if (agentType === "pairingbuddy:lens") return { findings: [] };
    return {};
  };

  const { calls } = await runScript(STAGE, { args: ARGS, agent: answering });

  const lensCalls = calls.filter(({ opts }) => opts.agentType === "pairingbuddy:lens");
  assert.ok(lensCalls.length > 0, "the lenses run once the rerun's plan passes the parse");
  for (const { prompt } of lensCalls) {
    assert.ok(prompt.includes("plan-from-run-2"), "the lens subject is the rerun's result");
    assert.ok(!prompt.includes("plan-from-run-1"), "the first, failed result is not the subject");
  }
  const sequenceRuns = calls.filter(({ opts }) => opts.agentType === "pairingbuddy:sequence-tasks");
  assert.equal(sequenceRuns.length, 1 + 1, "sequence-tasks ran once, then once more for the rerun");
});

test("bad-parse-reruns-are-bounded", async () => {
  const RUNAWAY = 25;
  let sequenced = 0;
  const answering = async (prompt, { agentType }) => {
    if (agentType === "pairingbuddy:sequence-tasks" && ++sequenced > RUNAWAY) throw new Error("sequence-tasks was rerun without a bound");
    return agentType === "pairingbuddy:runner" ? failingParse(prompt) : {};
  };

  const { calls } = await runScript(STAGE, { args: ARGS, agent: answering });

  const sequenceRuns = calls.filter(({ opts }) => opts.agentType === "pairingbuddy:sequence-tasks");
  assert.ok(sequenceRuns.length >= 2, "a plan that fails the parse is rerun at least once");
  assert.ok(sequenceRuns.length <= RUNAWAY, "the reruns stop at a fixed number");
  const lastParse = calls.findLastIndex(({ opts, prompt }) => opts.agentType === "pairingbuddy:runner" && prompt.includes("plan check"));
  const lastSequence = calls.findLastIndex(({ opts }) => opts.agentType === "pairingbuddy:sequence-tasks");
  assert.ok(lastParse > lastSequence, "the last sequence-tasks run is parsed and no further sequence-tasks call follows");
});

test("bad-parse-exhausted-set-aside-with-note", async () => {
  const LAST_ERROR = "the plan has no tasks";
  const answering = async (prompt, { agentType }) => (agentType === "pairingbuddy:runner" ? failingParse(prompt) : {});

  const { result, calls } = await runScript(STAGE, { args: ARGS, agent: answering });

  assert.equal(result.setAside, true, "the plan is set aside once the reruns still fail");
  assert.ok(result.note.includes(LAST_ERROR), "the note holds the last parse errors");
  assert.deepEqual(analystAgentTypes(calls), [], "no lens is started for a plan that is set aside");
});

test("bad-parse-exhausted-never-stops-run", async () => {
  const answering = async (prompt, { agentType }) => (agentType === "pairingbuddy:runner" ? failingParse(prompt) : {});

  const { result, calls } = await runScript(STAGE, { args: ARGS, agent: answering });

  const runnerCommands = calls
    .filter(({ opts }) => opts.agentType === "pairingbuddy:runner")
    .map(({ prompt }) => blockOf(prompt, "commands"));
  assert.ok(runnerCommands.length > 0, "the runner ran the parse check");
  assert.ok(runnerCommands.every((commands) => !commands.includes("stage stop")), "no runner runs stage stop");
  assert.ok(runnerCommands.every((commands) => !commands.includes("stage fail")), "no runner runs stage fail");
  assert.equal(result.setAside, true, "the stage returned normally, setting the plan aside");
  assert.ok(runnerCommands.some((commands) => commands.includes("stage finish")), "the stage is finished, never left active");
});
