import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { runScript } from "./harness.mjs";

// The bounded build and critique iteration of design-build.

const designPath = fileURLToPath(new URL("../../workflows/design-ux.js", import.meta.url));
const lensesPath = fileURLToPath(new URL("../../contracts/lenses.json", import.meta.url));
const PLUGIN_ROOT = "/plugins/pairingbuddy";
const RUNNER = "pairingbuddy:runner";
const LENS = "pairingbuddy:lens";
const VISUAL_BUILDER = "pairingbuddy:design-ux-visual-builder";
const LENSES_PER_ROUND = JSON.parse(readFileSync(lensesPath, "utf8")).rows.find((row) => row.row === "design-build critique").lenses.length;
const FINISH_REPLY = JSON.stringify({ ok: true, finished: true, stage: "design-ux", attempt: 1 });
const pbKeyOf = (opts) => opts.schema.properties.pb_key.enum[0];

test("critique-stops-at-iteration-bound", async () => {
  const bound = JSON.parse(readFileSync(lensesPath, "utf8")).maxAttempts;
  const finding = { rule: "R1", severity: "high", kind: "fix-here", claim: "the empty state hides the next step", where: "preview.html:1" };
  const alwaysFinds = async (prompt, opts) => {
    const pb_key = pbKeyOf(opts);
    if (opts.agentType === RUNNER) return { pb_key, cli_exit_code: 0, cli_output: FINISH_REPLY, pb_ran: 1, pb_docs: [JSON.parse(FINISH_REPLY)] };
    if (opts.agentType === LENS) return { pb_key, findings: [finding], limits: [] };
    return { pb_key, ambiguity: "", notes: "", commit_subject: "design", files_changed: [] };
  };

  const { calls } = await runScript(designPath, {
    args: { attempt: 1, pluginRoot: PLUGIN_ROOT, task: { description: "one look for the dashboard" }, explorations: [{ name: "calm" }] },
    agent: alwaysFinds,
  });

  const builds = calls.filter(({ opts }) => opts.agentType === VISUAL_BUILDER).length;
  const lensCalls = calls.filter(({ opts }) => opts.agentType === LENS).length;
  assert.equal(builds, bound, "every round still has findings, so the build runs once per round up to the bound and no further");
  assert.equal(lensCalls, bound * LENSES_PER_ROUND, "the six critique lenses run once per round, up to the bound and no further");
});

test("critique-stops-early-when-clean", async () => {
  const cleanLenses = async (prompt, opts) => {
    const pb_key = pbKeyOf(opts);
    if (opts.agentType === RUNNER) return { pb_key, cli_exit_code: 0, cli_output: FINISH_REPLY, pb_ran: 1, pb_docs: [JSON.parse(FINISH_REPLY)] };
    if (opts.agentType === LENS) return { pb_key, findings: [], limits: [] };
    return { pb_key, ambiguity: "", notes: "", commit_subject: "design", files_changed: [] };
  };

  const { calls } = await runScript(designPath, {
    args: { attempt: 1, pluginRoot: PLUGIN_ROOT, task: { description: "one look for the dashboard" }, explorations: [{ name: "calm" }] },
    agent: cleanLenses,
  });

  const builds = calls.filter(({ opts }) => opts.agentType === VISUAL_BUILDER).length;
  const lensCalls = calls.filter(({ opts }) => opts.agentType === LENS).length;
  assert.equal(builds, 1, "the first round returns no findings, so no second build runs");
  assert.equal(lensCalls, LENSES_PER_ROUND, "the six critique lenses run once and no further round follows");
});

test("critique-bound-matches-lenses-config", () => {
  const config = JSON.parse(readFileSync(lensesPath, "utf8"));
  const bundled = readFileSync(designPath, "utf8");

  const bundledBound = Number(/^\s*"maxAttempts":\s*(\d+)/m.exec(bundled)?.[1]);

  assert.equal(bundledBound, config.maxAttempts, "the design workflow bundles the same iteration bound as contracts/lenses.json");
  assert.ok(bundled.includes("round <= LENSES.maxAttempts"), "the build and critique rounds are bounded by the lenses config, not by a separate constant");
});

test("critique-agent-count-within-bound", async () => {
  const bound = JSON.parse(readFileSync(lensesPath, "utf8")).maxAttempts;
  const explorations = [{ name: "calm" }, { name: "bold" }];
  const finding = { rule: "R1", severity: "high", kind: "fix-here", claim: "the empty state hides the next step", where: "preview.html:1" };
  const alwaysFinds = async (prompt, opts) => {
    const pb_key = pbKeyOf(opts);
    if (opts.agentType === RUNNER) return { pb_key, cli_exit_code: 0, cli_output: FINISH_REPLY, pb_ran: 1, pb_docs: [JSON.parse(FINISH_REPLY)] };
    if (opts.agentType === LENS) return { pb_key, findings: [finding], limits: [] };
    return { pb_key, ambiguity: "", notes: "", commit_subject: "design", files_changed: [] };
  };

  const { calls } = await runScript(designPath, {
    args: { attempt: 1, pluginRoot: PLUGIN_ROOT, task: { description: "one look for the dashboard" }, explorations },
    agent: alwaysFinds,
  });

  const lensCalls = calls.filter(({ opts }) => opts.agentType === LENS).length;
  assert.ok(lensCalls > 0, "the critique lenses run at all");
  assert.ok(
    lensCalls <= LENSES_PER_ROUND * bound * explorations.length,
    "the lens agents spawned never exceed the lens count times the bound for each exploration",
  );
});
