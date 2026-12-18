import { test } from "node:test";
import assert from "node:assert/strict";

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { keyInPrompt, runScript } from "./harness.mjs";
import { parseKey } from "../../shared-node/keys.mjs";

// The design-build critique run through the lens primitive.

const designPath = fileURLToPath(new URL("../../workflows/design-ux.js", import.meta.url));
const MAX_ROUNDS = JSON.parse(readFileSync(fileURLToPath(new URL("../../contracts/lenses.json", import.meta.url)), "utf8")).maxAttempts;
const PLUGIN_ROOT = "/plugins/pairingbuddy";
const RUNNER = "pairingbuddy:runner";
const LENS = "pairingbuddy:lens";
const VISUAL_BUILDER = "pairingbuddy:design-ux-visual-builder";
const CRITIQUE_LENSES = ["mental-model-alignment", "information-architecture", "affordances", "cognitive-load", "state-design", "flow-integrity"];
const FINISH_REPLY = JSON.stringify({ ok: true, finished: true, stage: "design-ux", attempt: 1 });

// The runner answers every command with a finished reply, a lens returns no findings, any other agent returns its own key.
const standIn = () => async (prompt, opts) => {
  const pb_key = keyInPrompt(prompt);
  if (opts.agentType === RUNNER) {
    return { pb_key, cli_exit_code: 0, cli_output: FINISH_REPLY, pb_ran: 1, pb_docs: [JSON.parse(FINISH_REPLY)] };
  }
  if (opts.agentType === LENS) return { pb_key, findings: [], limits: [] };
  return { pb_key, ambiguity: "", notes: "", commit_subject: "design", files_changed: [] };
};

const runDesign = (explorations) =>
  runScript(designPath, { args: { attempt: 1, pluginRoot: PLUGIN_ROOT, task: { description: "one look for the dashboard" }, explorations }, agent: standIn() });

test("build-stage-spawns-six-lens-agents", async () => {
  const { calls } = await runDesign([{ name: "calm" }]);

  const builderIndex = calls.findIndex(({ opts }) => opts.agentType === VISUAL_BUILDER);
  const lensIndexes = calls.flatMap(({ opts }, index) => (opts.agentType === LENS ? [index] : []));
  const lensCalls = lensIndexes.map((index) => calls[index]);
  assert.equal(lensCalls.length, 6, "six lens agents start for one exploration");
  for (const { prompt, opts } of lensCalls) {
    assert.equal(opts.model, "sonnet", "each critique lens runs on sonnet");
    assert.equal(parseKey(keyInPrompt(prompt)).stage, "design-build", "each lens key names the design-build stage");
  }
  assert.deepEqual(
    lensCalls.map(({ prompt }) => parseKey(keyInPrompt(prompt)).item).sort(),
    CRITIQUE_LENSES.map((name) => `calm-${name}`).sort(),
    "each lens key item is the exploration name and one critique pass",
  );
  assert.ok(builderIndex >= 0 && lensIndexes[0] > builderIndex, "the lenses start after the visual builder returns");
});

test("build-stage-spawns-no-refuter", async () => {
  const finding = { rule: "R1", severity: "high", kind: "fix-here", claim: "the empty state hides the next step", where: "preview.html:1" };
  const lensesWithFindings = async (prompt, opts) => (opts.agentType === LENS ? { pb_key: keyInPrompt(prompt), findings: [finding], limits: [] } : standIn()(prompt, opts));

  const { calls } = await runScript(designPath, {
    args: { attempt: 1, pluginRoot: PLUGIN_ROOT, task: { description: "one look for the dashboard" }, explorations: [{ name: "calm" }] },
    agent: lensesWithFindings,
  });

  const lensCalls = calls.filter(({ opts }) => opts.agentType === LENS);
  const refuterCalls = calls.filter(({ opts }) => opts.agentType === "pairingbuddy:refuter");
  assert.equal(lensCalls.length, MAX_ROUNDS * CRITIQUE_LENSES.length, "the six lenses ran once per round and returned findings every round");
  assert.equal(refuterCalls.length, 0, "no refuter agent starts for the critique findings");
});

test("critique-findings-in-stage-result", async () => {
  const finding = { rule: "R1", severity: "high", kind: "fix-here", claim: "the empty state hides the next step", where: "preview.html:1" };
  const oneLensFinds = async (prompt, opts) =>
    opts.agentType === LENS && keyInPrompt(prompt).includes("affordances")
      ? { pb_key: keyInPrompt(prompt), findings: [finding], limits: [] }
      : standIn()(prompt, opts);

  const { result } = await runScript(designPath, {
    args: { attempt: 1, pluginRoot: PLUGIN_ROOT, task: { description: "one look for the dashboard" }, explorations: [{ name: "calm" }] },
    agent: oneLensFinds,
  });

  const [exploration] = result.explorations;
  assert.ok(exploration.critique, "the exploration result carries its critique");
  assert.ok(
    exploration.critique.survivors.some((kept) => kept.claim === finding.claim),
    "the finding a lens returned is in the critique of that exploration",
  );
  assert.ok(
    exploration.critique.review.findings.some((outcome) => JSON.stringify(outcome).includes(finding.claim)),
    "the review lists the finding for the human at G:iterate",
  );
});

test("critique-per-exploration", async () => {
  const { calls } = await runDesign([{ name: "calm" }, { name: "bold" }]);

  const lensCalls = calls.filter(({ opts }) => opts.agentType === LENS);
  assert.equal(lensCalls.length, 12, "two explorations start six lenses each");
  for (const name of ["calm", "bold"]) {
    const other = name === "calm" ? "bold" : "calm";
    const own = lensCalls.filter(({ prompt }) => parseKey(keyInPrompt(prompt)).item.startsWith(`${name}-`));
    assert.deepEqual(
      own.map(({ prompt }) => parseKey(keyInPrompt(prompt)).item).sort(),
      CRITIQUE_LENSES.map((pass) => `${name}-${pass}`).sort(),
      `${name} has its own six lenses told apart by its name in the key`,
    );
    for (const { prompt } of own) {
      assert.ok(!prompt.includes(`${other}-`), `the ${name} critique does not read the ${other} exploration`);
    }
  }
});
