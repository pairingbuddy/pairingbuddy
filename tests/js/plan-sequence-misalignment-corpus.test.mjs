// Scenario: plan-sequence-misalignment-corpus. The misalignment lens is given a corpus when the stage runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

import { runScript } from "./harness.mjs";

const STAGE = fileURLToPath(new URL("../../workflows/plan-sequence.js", import.meta.url));
const ARGS = { attempt: 1, pluginRoot: "/plugins/pairingbuddy", task: { description: "plan a feature" } };
const REPORTED_PLAN = "planning/out/my-plan.md";
const GOOD_REPORT = { ok: true, plan: REPORTED_PLAN, units: [] };
const PARSED = { cli_exit_code: 0, cli_output: JSON.stringify(GOOD_REPORT), pb_ran: 1, pb_docs: [GOOD_REPORT] };
const OTHER_OK = { cli_exit_code: 0, cli_output: JSON.stringify({ ok: true }) };

const lensNameOf = (prompt) => JSON.parse(/<lens>\n(.*)\n<\/lens>/.exec(prompt)[1]);
const corpusOf = (prompt) => /<corpus>\n([\s\S]*)\n<\/corpus>/.exec(prompt)[1];

const cleanAgent = async (prompt, { agentType }) => {
  const pbKey = /^Return pb_key exactly as: (.+)$/m.exec(prompt)?.[1] ?? "k";
  if (agentType === "pairingbuddy:lens") return { pb_key: pbKey, ambiguity: null, findings: [] };
  if (agentType === "pairingbuddy:runner") return prompt.includes("plan check") ? PARSED : OTHER_OK;
  return {};
};

test("misalignment-lens-given-plan-and-planning-files", async () => {
  const { calls } = await runScript(STAGE, { args: ARGS, agent: cleanAgent });

  const misalignment = calls.filter(({ prompt, opts }) => opts.agentType === "pairingbuddy:lens" && lensNameOf(prompt) === "corpus-misalignment");
  assert.equal(misalignment.length, 1, "the corpus-misalignment lens runs once");
  const corpus = corpusOf(misalignment[0].prompt);
  for (const expected of [
    REPORTED_PLAN,
    ".pairingbuddy/plan/plan-requirements.json",
    ".pairingbuddy/plan/plan-architecture.json",
    ".pairingbuddy/plan/plan-tracer-bullets.json",
    ".pairingbuddy/plan/plan-config.json",
  ]) {
    assert.ok(corpus.includes(expected), `the corpus names ${expected}`);
  }
  assert.ok(!corpus.includes("docs/plan.md"), "the corpus does not name the default docs/plan.md");
});
