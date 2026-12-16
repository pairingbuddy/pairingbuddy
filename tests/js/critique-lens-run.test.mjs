import { test } from "node:test";
import assert from "node:assert/strict";

import { fileURLToPath } from "node:url";

import { runScript } from "./harness.mjs";
import { parseKey } from "../../shared-node/keys.mjs";

// The design-build critique run through the lens primitive.

const designPath = fileURLToPath(new URL("../../workflows/design-ux.js", import.meta.url));
const PLUGIN_ROOT = "/plugins/pairingbuddy";
const RUNNER = "pairingbuddy:runner";
const LENS = "pairingbuddy:lens";
const VISUAL_BUILDER = "pairingbuddy:design-ux-visual-builder";
const CRITIQUE_LENSES = ["mental-model-alignment", "information-architecture", "affordances", "cognitive-load", "state-design", "flow-integrity"];
const pbKeyOf = (opts) => opts.schema.properties.pb_key.enum[0];
const FINISH_REPLY = JSON.stringify({ ok: true, finished: true, stage: "design-ux", attempt: 1 });

// The runner answers every command with a finished reply, a lens returns no findings, any other agent returns its own key.
const standIn = () => async (prompt, opts) => {
  const pb_key = pbKeyOf(opts);
  if (opts.agentType === RUNNER) {
    const count = Math.max(1, (/<commands>\n([\s\S]*?)\n<\/commands>/.exec(prompt)?.[1] ?? "").split("\n").filter(Boolean).length);
    return { pb_key, cli_exit_code: 0, cli_output: FINISH_REPLY, pb_ran: count, pb_docs: Array(count).fill(JSON.parse(FINISH_REPLY)) };
  }
  if (opts.agentType === LENS) return { pb_key, findings: [], limits: [] };
  return { pb_key, ambiguity: "", notes: "", commit_subject: "design", files_changed: [] };
};

const runDesign = (explorations) =>
  runScript(designPath, { args: { attempt: 1, pluginRoot: PLUGIN_ROOT, task: { description: "one look for the dashboard" }, explorations }, agent: standIn() });

test("build-stage-spawns-six-lens-agents", async () => {
  const { calls } = await runDesign([{ name: "calm" }]);

  const builderIndex = calls.findIndex(({ opts }) => opts.agentType === VISUAL_BUILDER);
  const lensCalls = calls.filter(({ opts }) => opts.agentType === LENS);
  assert.equal(lensCalls.length, 6, "six lens agents start for one exploration");
  for (const { opts } of lensCalls) {
    assert.equal(opts.model, "sonnet", "each critique lens runs on sonnet");
    assert.equal(parseKey(pbKeyOf(opts)).stage, "design-build", "each lens key names the design-build stage");
    assert.ok(pbKeyOf(opts).includes("calm") || opts.label.includes("calm"), "each lens key or label names the exploration");
  }
  for (const name of CRITIQUE_LENSES) {
    assert.equal(lensCalls.filter(({ opts }) => pbKeyOf(opts).includes(name)).length, 1, `one lens agent reads the ${name} pass`);
  }
  assert.ok(
    calls.findIndex(({ opts }) => opts.agentType === LENS) > builderIndex && builderIndex >= 0,
    "the lenses start after the visual builder returns",
  );
});

test("build-stage-spawns-no-refuter", () => {
  assert.fail("not implemented: build-stage-spawns-no-refuter");
});

test("critique-findings-in-stage-result", () => {
  assert.fail("not implemented: critique-findings-in-stage-result");
});

test("critique-per-exploration", () => {
  assert.fail("not implemented: critique-per-exploration");
});
