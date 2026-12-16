// Scenario: plan-tracers-lens-map. The plan-tracers stage attacks the tracers with the lenses, models and caps the D8 map names.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { runScript } from "./harness.mjs";
import { lensSlug } from "../../shared-node/keys.mjs";

const STAGE = fileURLToPath(new URL("../../workflows/plan-tracers.js", import.meta.url));
const LENSES = JSON.parse(readFileSync(new URL("../../contracts/lenses.json", import.meta.url), "utf8"));
const ROW = LENSES.rows.find(({ row }) => row === "plan-tracers");
const ARGS = { attempt: 1, pluginRoot: "/plugins/pairingbuddy", task: { description: "plan a feature" } };
const D8_LENSES = ["slice-thinness", "ordering", "pr-unit-fit", "dependency-truth", "corpus-misalignment"];

// The runner relays a corpus snapshot, the lens answers with no findings, every other call answers {}.
const relayed = { cli_exit_code: 0, cli_output: JSON.stringify({ ok: true, paths: ["CLAUDE.md", "docs/guide.md"] }) };
const standIn = async (_prompt, { agentType }) => {
  if (agentType === "pairingbuddy:lens") return { findings: [] };
  if (agentType === "pairingbuddy:runner") return relayed;
  return {};
};

const lensCallsOf = (calls) => calls.filter(({ opts }) => opts.agentType === "pairingbuddy:lens");
const synthCallsOf = (calls) => calls.filter(({ opts }) => opts.agentType === "pairingbuddy:synthesizer");
// A label reads "pb1 <stage> <phase> <role> <item> r<round>"; the item is the lens name.
const slugOfCall = ({ opts }) => opts.label.split(" ")[4];

test("plan-tracers lens list runs exactly the five lenses of the plan-tracers row", async () => {
  const { calls } = await runScript(STAGE, { args: ARGS, agent: standIn });

  const slugs = lensCallsOf(calls).map(slugOfCall);
  assert.deepEqual(slugs, D8_LENSES.map(lensSlug), "the stage runs the five D8 lenses, in order");
});

test("plan-tracers lens list is the five D8 lenses in contracts/lenses.json", () => {
  assert.deepEqual(ROW.lenses.map(({ name }) => name), D8_LENSES);
});

test("plan-tracers lens models run every lens at sonnet and the synthesizer at opus", async () => {
  const { calls } = await runScript(STAGE, { args: ARGS, agent: standIn });

  const lensModels = lensCallsOf(calls).map(({ opts }) => opts.model);
  assert.deepEqual(lensModels, D8_LENSES.map(() => "sonnet"), "every lens runs at sonnet");
  assert.deepEqual(synthCallsOf(calls).map(({ opts }) => opts.model), ["opus"], "one synthesizer runs at opus");
});

const refuterCallsOf = (calls) => calls.filter(({ opts }) => opts.agentType === "pairingbuddy:refuter");
const sentIdOf = (prompt) => /^Finding id: (.+)$/m.exec(prompt)[1];
const manyFindings = (n) => Array.from({ length: n }, (_, i) => ({ rule: "a rule", severity: "medium", claim: `claim ${i + 1}`, where: "tracer 1" }));
const attackedBy = (findings) => async (prompt, { agentType }) => {
  if (agentType === "pairingbuddy:lens") return { pb_key: "k", ambiguity: null, findings };
  if (agentType === "pairingbuddy:refuter") return { pb_key: "k", finding_id: sentIdOf(prompt), verdict: "survives", ambiguity: null };
  if (agentType === "pairingbuddy:runner") return relayed;
  return {};
};

test("plan-tracers caps use refute level one, maxRefuters 10 and maxFindingsPerLens 10", async () => {
  const total = 15;

  const { calls, result, logs } = await runScript(STAGE, { args: ARGS, agent: attackedBy(manyFindings(total)) });

  assert.equal(ROW.refute, "one", "the map names refute level one");
  assert.equal(ROW.maxRefuters, 10);
  assert.equal(ROW.maxFindingsPerLens, 10);
  assert.equal(refuterCallsOf(calls).length, 10, "one refuter per finding up to maxRefuters");
  assert.ok(logs.some((message) => message.includes(`trimmed ${total - 10} finding(s)`)), "the findings past maxFindingsPerLens are trimmed and logged");
  assert.equal(result.lensAttack.survivors.length, 10, "the findings that survive the refuters are kept");
});

test("plan-tracers corpus-misalignment lens with an empty corpus goes to uncovered and never reports clean", async () => {
  const emptyCorpus = { cli_exit_code: 0, cli_output: JSON.stringify({ ok: true, paths: [] }) };
  const withEmptyCorpus = async (_prompt, { agentType }) => {
    if (agentType === "pairingbuddy:lens") return { findings: [] };
    if (agentType === "pairingbuddy:runner") return emptyCorpus;
    return {};
  };

  const { result } = await runScript(STAGE, { args: ARGS, agent: withEmptyCorpus });

  assert.ok(ROW.lenses.find(({ name }) => name === "corpus-misalignment").needsCorpus, "the map marks the misalignment lens as needing a corpus");
  assert.deepEqual(result.lensAttack.uncovered, ["corpus-misalignment"], "only the misalignment lens is uncovered, though it returned no findings");
});
