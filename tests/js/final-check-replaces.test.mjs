// A final check a later task replaces is retired: kept in the unit's record, never run. Live: a rework added a check that
// ran a stack on its own host ports to replace an earlier task's check of the same stack; pb final-check run ran both, the
// old one failed on a port clash, and the publish asked to rework it again. The scenarios step now names the check it
// replaces (final_checks[].replaces), and is shown the unit's earlier checks so it can.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { liveFinalChecks, unitFinalChecks } from "../../shared-node/final-check-results.mjs";
import { finalCheckRows } from "../../shared-node/standing-scenarios.mjs";
import { stageArgs } from "../../shared-node/stage-args.mjs";
import { runScript } from "./harness.mjs";

const STAGE = fileURLToPath(new URL("../../workflows/code-scenarios.js", import.meta.url));
const SCHEMA = JSON.parse(readFileSync(new URL("../../contracts/schemas/enumerate-scenarios-and-test-cases-result.schema.json", import.meta.url), "utf8"));
const AGENT_DOC = readFileSync(new URL("../../agents/enumerate-scenarios-and-test-cases.md", import.meta.url), "utf8");

const OLD = { id: "stack-up", description: "The stack starts with its stores locked", command: "exit 1" };
const NEW = { id: "stack-up-fresh", description: "The stack starts on fresh volumes on its own ports", command: "true", replaces: "stack-up" };
const unitWith = (...tasks) => ({ tasks: tasks.map(([title, finalChecks]) => ({ title, finalChecks })) });

test("a check a later task replaces by its own id is retired, with the id that replaced it, and kept in the list", () => {
  const checks = unitFinalChecks(unitWith(["Task A", [OLD]], ["Rework 1", [NEW]]));

  assert.deepEqual(checks.map(({ id, retired }) => [id, retired ?? null]), [["1.stack-up", { by: "2.stack-up-fresh" }], ["2.stack-up-fresh", null]]);
  assert.deepEqual(liveFinalChecks(checks).map(({ id }) => id), ["2.stack-up-fresh"], "only the replacing check runs");
});

test("a check named by its id in the unit (task place first) is retired the same way", () => {
  const checks = unitFinalChecks(unitWith(["Task A", [OLD]], ["Rework 1", [{ ...NEW, replaces: "1.stack-up" }]]));

  assert.deepEqual(liveFinalChecks(checks).map(({ id }) => id), ["2.stack-up-fresh"]);
});

test("a replaces that names no earlier check, or names a later one, retires nothing", () => {
  const unknown = unitFinalChecks(unitWith(["Task A", [OLD]], ["Rework 1", [{ ...NEW, replaces: "no-such-check" }]]));
  const later = unitFinalChecks(unitWith(["Task A", [{ ...OLD, replaces: "stack-up-fresh" }]], ["Rework 1", [{ ...NEW, replaces: undefined }]]));

  assert.deepEqual(liveFinalChecks(unknown).map(({ id }) => id), ["1.stack-up", "2.stack-up-fresh"]);
  assert.deepEqual(liveFinalChecks(later).map(({ id }) => id), ["1.stack-up", "2.stack-up-fresh"], "a check never retires one that came after it");
});

test("an id two earlier tasks share is retired only when the replaces names it in full", () => {
  const twice = unitWith(["Task A", [OLD]], ["Task B", [OLD]], ["Rework 1", [NEW]]);
  const named = unitWith(["Task A", [OLD]], ["Task B", [OLD]], ["Rework 1", [{ ...NEW, replaces: "2.stack-up" }]]);

  assert.deepEqual(liveFinalChecks(unitFinalChecks(twice)).map(({ id }) => id), ["1.stack-up", "2.stack-up", "3.stack-up-fresh"], "a bare id that is not unique retires nothing");
  assert.deepEqual(liveFinalChecks(unitFinalChecks(named)).map(({ id }) => id), ["1.stack-up", "3.stack-up-fresh"]);
});

test("the scenarios return may say which check a final check replaces, and pb keeps it", () => {
  const props = SCHEMA.properties.final_checks.items.properties;

  assert.equal(props.replaces?.type, "string");
  assert.match(AGENT_DOC, /"replaces": "string/, "the agent's inline schema names replaces");
  assert.deepEqual(finalCheckRows([{ check_id: "b", description: "B runs", command: "true", replaces: "1.a" }]), [{ id: "b", description: "B runs", command: "true", replaces: "1.a" }]);
});

test("the scenarios stage is handed the unit's earlier final checks that still run", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "pb-replaces-")));
  mkdirSync(join(root, ".pairingbuddy", "run"), { recursive: true });
  writeFileSync(join(root, ".pairingbuddy", "run", "unit.json"), JSON.stringify(unitWith(["Task A", [OLD]], ["Rework 1", [NEW]])));
  const ledger = { task: "Rework 2", taskType: "bug_fix", stage: { name: "code-scenarios", status: "active", attempt: 1 }, stages: [], tests: {} };

  const args = stageArgs(ledger, root, root);
  const other = stageArgs({ ...ledger, stage: { ...ledger.stage, name: "code-tdd" } }, root, root);

  assert.deepEqual(args.earlierFinalChecks, [{ id: "2.stack-up-fresh", description: NEW.description, command: "true" }]);
  assert.equal(other.earlierFinalChecks, undefined, "only the scenarios stage reads them");
});

test("the scenarios prompt shows the earlier final checks as data and asks for replaces when the task replaces one", async () => {
  const earlier = [{ id: "1.stack-up", description: OLD.description, command: OLD.command }];
  const agent = async (_prompt, { agentType }) => (agentType === "pairingbuddy:lens" ? { findings: [] } : agentType === "pairingbuddy:runner" ? { cli_exit_code: 0, cli_output: JSON.stringify({ ok: true, paths: [] }) } : {});
  const { calls } = await runScript(STAGE, { args: { attempt: 1, pluginRoot: "/p", task: { description: "Rework 1" }, earlierFinalChecks: earlier }, agent });
  const { calls: none } = await runScript(STAGE, { args: { attempt: 1, pluginRoot: "/p", task: { description: "Rework 1" } }, agent });

  const prompt = calls[0].prompt;
  assert.match(prompt, /<earlier_final_checks>\n.*1\.stack-up.*\n<\/earlier_final_checks>/);
  assert.match(prompt, /replaces/);
  assert.doesNotMatch(none[0].prompt, /earlier_final_checks/, "no block with no earlier checks");
});
