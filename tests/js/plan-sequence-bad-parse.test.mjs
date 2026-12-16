// Scenario: plan-sequence-bad-plan-back-to-sequence-tasks. A plan that fails the parse goes back to sequence-tasks and is set aside with a note after the reruns, never stopping the run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

import { runScript } from "./harness.mjs";

const STAGE = fileURLToPath(new URL("../../workflows/plan-sequence.js", import.meta.url));
const ARGS = { attempt: 1, pluginRoot: "/plugins/pairingbuddy", task: { description: "plan a feature" } };
const BAD_PARSE = { cli_exit_code: 1, cli_output: JSON.stringify({ ok: false, problems: ["the plan has no tasks"] }) };

test("bad-parse-no-lens-runs", async () => {
  const answering = async (_prompt, { agentType }) => {
    if (agentType === "pairingbuddy:runner") return BAD_PARSE;
    if (agentType === "pairingbuddy:lens") return { findings: [] };
    return {};
  };

  const { calls } = await runScript(STAGE, { args: ARGS, agent: answering });

  const parseRan = calls.some(({ opts, prompt }) => opts.agentType === "pairingbuddy:runner" && prompt.includes("plan check"));
  assert.ok(parseRan, "the parse check ran and failed");
  const analystTypes = ["pairingbuddy:lens", "pairingbuddy:refuter", "pairingbuddy:synthesizer"];
  const analysts = calls.filter(({ opts }) => analystTypes.includes(opts.agentType));
  assert.deepEqual(analysts.map(({ opts }) => opts.agentType), [], "no lens, refuter or synthesizer agent is started while the parse fails");
});

test("bad-parse-sent-back-with-errors", async () => {
  const answering = async (_prompt, { agentType }) => (agentType === "pairingbuddy:runner" ? BAD_PARSE : {});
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

test("bad-parse-rerun-fixed-goes-to-lenses", () => {
  assert.fail("not implemented: bad-parse-rerun-fixed-goes-to-lenses");
});

test("bad-parse-reruns-are-bounded", () => {
  assert.fail("not implemented: bad-parse-reruns-are-bounded");
});

test("bad-parse-exhausted-set-aside-with-note", () => {
  assert.fail("not implemented: bad-parse-exhausted-set-aside-with-note");
});

test("bad-parse-exhausted-never-stops-run", () => {
  assert.fail("not implemented: bad-parse-exhausted-never-stops-run");
});
