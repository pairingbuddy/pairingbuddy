// Scenario: G:plan-done is the final human round at the end of planning. It asks even in auto mode, parks the plan run,
// and is skipped only on the human's explicit "go plan and then execute" answer. Pure gate decision and stage graph rules.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { baseLedger } from "./ledger-fixture.mjs";
import { PARK, STOP_ROUTES, autoDecide, routeOf } from "../../shared-node/auto-route.mjs";
import { askReason, fileHash } from "../../shared-node/gates.mjs";
import { parkingStep } from "../../shared-node/parking.mjs";
import { loadStages } from "../../shared-node/stages.mjs";

const contract = loadStages(fileURLToPath(new URL("../..", import.meta.url)));
const PLAN_DONE_GATE = { name: "G:plan-done", class: "continue" };

function autoRoot() {
  const root = mkdtempSync(join(tmpdir(), "plan-done-gate-"));
  mkdirSync(join(root, ".pairingbuddy", "run", "task"), { recursive: true });
  writeFileSync(join(root, ".pairingbuddy", "test-config.json"), "{}\n");
  return root;
}

const autoLedger = (root) => ({
  ...baseLedger(),
  taskType: "bug_fix",
  configHash: fileHash(join(root, ".pairingbuddy", "test-config.json")),
  policy: { mode: "auto", source: "constant" },
});

test("plan-done-asks-in-auto-mode", () => {
  const root = autoRoot();

  const reason = askReason(contract, autoLedger(root), PLAN_DONE_GATE, root);

  assert.equal(typeof reason, "string", "G:plan-done must give a reason to ask the human in auto mode, not pass with null");
});

test("plan-done-parks-run", () => {
  const waitingAtPlanDone = { unit: "plan", kind: "decision", why: "it waits for the human at G:plan-done", waiting: true, busy: false, approved: false, green: false };
  const otherWork = { unit: "other-unit", chain: [] };

  const step = parkingStep({ active: waitingAtPlanDone, entries: [], planNext: otherWork });

  assert.deepEqual(step, { do: "park" }, "the plan run waiting at G:plan-done is parked so other independent work goes on");
});

test("plan-done-skipped-on-explicit-go", () => {
  const root = autoRoot();
  const ledger = { ...autoLedger(root), planGo: { source: "human", answer: "go plan and then execute" } };

  const reason = askReason(contract, ledger, PLAN_DONE_GATE, root);

  assert.equal(reason, null, "a recorded human answer 'go plan and then execute' skips G:plan-done, so it does not ask");
});

test("plan-done-not-skipped-when-inferred", () => {
  const root = autoRoot();
  const answer = "go plan and then execute";
  const cases = {
    "no recorded answer": autoLedger(root),
    "an answer inferred by the agent": { ...autoLedger(root), planGo: { source: "inferred", answer } },
    "an answer that comes from auto mode": { ...autoLedger(root), planGo: { source: "auto", answer } },
    "a human answer that is not the explicit go": { ...autoLedger(root), planGo: { source: "human", answer: "looks fine" } },
  };

  for (const [label, ledger] of Object.entries(cases)) {
    const reason = askReason(contract, ledger, PLAN_DONE_GATE, root);

    assert.equal(typeof reason, "string", `G:plan-done must not be skipped with ${label}`);
  }
});

test("plan-done-last-planning-gate", () => {
  const nodes = contract.taskTypes.plan?.nodes ?? [];
  const names = nodes.map((node) => node.name);
  const gated = nodes.filter((node) => node.gate === "G:plan-done");
  const doneIndex = nodes.findIndex((node) => node.gate === "G:plan-done");

  assert.equal(gated.length, 1, "the planning stage graph has exactly one node with G:plan-done");
  assert.equal(doneIndex, nodes.length - 1, "G:plan-done is on the last node, so nothing follows it but the plan stop");
  assert.ok(names.indexOf("sequence-tasks") !== -1 && names.indexOf("sequence-tasks") < doneIndex, "sequence-tasks comes before G:plan-done");
  assert.ok(names.findIndex((name) => name.includes("plan-check")) !== -1 && names.findIndex((name) => name.includes("plan-check")) < doneIndex, "the plan check comes before G:plan-done");
});

test("plan-done-stop-code-in-auto-route", () => {
  const root = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
  const stageFiles = readdirSync(join(root, "workflows-src"), { recursive: true }).map(String).filter((file) => /plan-done|replan|plan-/.test(file) && /\.(mjs|js|ts)$/.test(file) && !/\.test\./.test(file));
  const files = [join(root, "shared-node", "replan.mjs"), ...stageFiles.map((file) => join(root, "workflows-src", file))];
  const named = new Set();
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    for (const [, code] of text.matchAll(/\bcode: ["']([a-z][a-z-]*)["']/g)) named.add(code);
    for (const [, code] of text.matchAll(/stage stop ([a-z][a-z-]*)/g)) named.add(code);
    for (const [, code] of text.matchAll(/\bStageHalted\(\s*["']([a-z][a-z-]*)["']/g)) named.add(code);
  }
  const gateHold = { kind: "gate", gate: "G:plan-done" };

  for (const code of named) assert.ok(Object.hasOwn(STOP_ROUTES, code), `${code} is written by the plan-done gate or the re-plan stage and has a row in the auto-route table`);
  assert.equal(routeOf(gateHold), PARK, "the G:plan-done hold has an automatic route: the plan run is set aside");
  assert.equal(autoDecide({ hold: gateHold, clears: 0, park: "park" }).do, "park", "G:plan-done sets the plan run aside while other work goes on");
  assert.equal(autoDecide({ hold: gateHold, clears: 0, park: null }).do, "wait", "G:plan-done waits on the human only when nothing else can go on");
});
