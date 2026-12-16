// Scenario: plan-sequence-lens-map. The plan-sequence stage attacks the plan with the lenses, models and caps the D8 map names.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { runScript } from "./harness.mjs";
import { lensSlug } from "../../shared-node/keys.mjs";

const STAGE = fileURLToPath(new URL("../../workflows/plan-sequence.js", import.meta.url));
const LENSES = JSON.parse(readFileSync(new URL("../../contracts/lenses.json", import.meta.url), "utf8"));
const ROW = LENSES.rows.find(({ row }) => row === "plan-sequence");
const ARGS = { attempt: 1, pluginRoot: "/plugins/pairingbuddy", task: { description: "plan a feature" } };
const D8_LENSES = ["ordering", "task-size", "testable-acceptance-criteria", "corpus-misalignment"];
const GOOD_PARSE = { cli_exit_code: 0, cli_output: JSON.stringify({ ok: true, units: 1, tasks: 2, human: [] }) };
// A label reads "pb1 <stage> <phase> <role> <item> r<round>"; the item is the lens name.
const slugOfCall = ({ opts }) => opts.label.split(" ")[4];

test("plan-sequence-four-d8-lenses", async () => {
  const answering = async (_prompt, { agentType }) => {
    if (agentType === "pairingbuddy:lens") return { findings: [] };
    if (agentType === "pairingbuddy:runner") return GOOD_PARSE;
    return {};
  };

  const { calls } = await runScript(STAGE, { args: ARGS, agent: answering });

  assert.deepEqual(ROW.lenses.map(({ name }) => name), D8_LENSES, "the map lists the four D8 lenses, in order");
  const lensCalls = calls.filter(({ opts }) => opts.agentType === "pairingbuddy:lens");
  assert.deepEqual(lensCalls.map(slugOfCall), D8_LENSES.map(lensSlug), "the stage runs exactly the four lenses, in order");
  assert.deepEqual(lensCalls.map(({ opts }) => opts.model), D8_LENSES.map(() => "sonnet"), "every lens runs at sonnet");
});

test("plan-sequence-fix-via-course-checker", () => {
  assert.fail("not implemented: plan-sequence-fix-via-course-checker");
});
