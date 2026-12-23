// Scenario: one stall rule (ARCHITECTURE.md, "One stall rule"). A loop ends when its tries stop making progress
// (STALL_AFTER tries in a row that left no fewer open, shared-node/limits.mjs), or when a retry would bring nothing new
// (futility). No other counter ends a loop: no agent budget, no fixed count of early suite runs, of follow-up reworks or of
// refuters, and a parked unit is taken up again by the one futility rule.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { STAGE_STOP_REASONS, STOP_CODES } from "../../shared-node/stop-codes.mjs";
import { STEP_STOPS } from "../../shared-node/step-recovery.mjs";
import * as autoRoute from "../../shared-node/auto-route.mjs";
import { rankLensReturns, wiredLensConfig } from "../../shared-node/lens-merge.mjs";
import { followUpAtCap, reworkRefused } from "../../shared-node/rework-cap.mjs";
import { earlySuiteDue } from "../../shared-node/full-suite.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const read = (path) => readFileSync(join(ROOT, path), "utf8");
const json = (path) => JSON.parse(read(path));

describe("no stage stops on how many agents it spawned", () => {
  test("there is no agent-budget stop", () => {
    assert.ok(!STOP_CODES.includes("agent-budget"));
    assert.ok(!Object.hasOwn(STAGE_STOP_REASONS, "agent-budget"));
    assert.ok(!Object.hasOwn(STEP_STOPS, "agentBudget"));
    assert.ok(!Object.hasOwn(autoRoute.STOP_ROUTES, "agent-budget"));
  });

  test("the stage contract caps no agents, and no stage counts against a cap", () => {
    const stages = json("contracts/stages.json");
    assert.ok(!Object.hasOwn(stages, "maxAgents"));
    assert.ok(!Object.hasOwn(stages, "stageMaxAgents"));
    for (const dir of ["workflows-src/stages", "workflows-src/shared"]) {
      for (const file of readdirSync(join(ROOT, dir))) assert.doesNotMatch(read(`${dir}/${file}`), /agentBudget|maxAgents|agent-budget/, `${dir}/${file}`);
    }
  });
});

describe("every high finding is refuted, however many there are", () => {
  const high = (n) => ({ claim: `widget claim ${n}`, where: `widget.py:${n}`, rule: "every widget is checked", severity: "high", kind: "fix-here" });

  test("no lens row caps its refuters", () => {
    for (const row of json("contracts/lenses.json").rows) assert.ok(!Object.hasOwn(row, "maxRefuters"), row.stage);
  });

  test("twelve high findings all go to a refuter, and none is past a cut", () => {
    const lens = { name: "correctness" };
    const plan = rankLensReturns([{ lens, result: { findings: Array.from({ length: 12 }, (_, n) => high(n + 1)) } }], { refute: "one" });
    assert.equal(plan.sent.length, 12);
    assert.ok(!Object.hasOwn(plan, "pastCut"));
  });

  test("a stage's wired config names no refuter cap", () => {
    assert.ok(!Object.hasOwn(wiredLensConfig(json("contracts/lenses.json"), "code-safety-net", "new_feature"), "maxRefuters"));
  });
});

describe("the early full suite runs while it makes progress", () => {
  test("it runs after the first GREEN", () => {
    assert.equal(earlySuiteDue(undefined), true);
  });

  test("it runs again while failures outside the task are left and fewer each time", () => {
    assert.equal(earlySuiteDue({ counts: [3], outside: ["a", "b", "c"] }), true);
    assert.equal(earlySuiteDue({ counts: [3, 2], outside: ["a", "b"] }), true);
    assert.equal(earlySuiteDue({ counts: [3, 2, 2], outside: ["a", "b"] }), true);
  });

  test("it ends once nothing outside fails, or once its runs stalled", () => {
    assert.equal(earlySuiteDue({ counts: [3, 0], outside: [] }), false);
    assert.equal(earlySuiteDue({ counts: [3, 3, 3], outside: ["a", "b", "c"] }), false);
  });

  test("no fixed count of early runs is left", () => {
    assert.doesNotMatch(read("cli/pb.mjs"), /EARLY_RUNS/);
  });
});

describe("reworks born of a review go on while each review brings something new", () => {
  const ENDED = "2026-12-14T10:00:00.000Z";
  const task = (title, over = {}) => ({ title, endedAt: ENDED, ...over });
  const left = (title, keys) => keys.map((key) => ({ gate: "G:task-end", task: title, step: "the final review", ambiguity: `${title} finding ${key}?` }));
  const unitOf = (rows) => ({ tasks: rows.map(([title], i) => task(title, i === 0 ? {} : { fromReview: true })), questions: rows.flatMap(([title, keys]) => left(title, keys)) });

  test("there is no fixed count of follow-ups", () => {
    assert.ok(!Object.hasOwn(autoRoute, "FOLLOW_UPS"));
  });

  test("a row whose reviews leave fewer each time opens another rework", () => {
    assert.equal(reworkRefused(unitOf([["Task 1", [1, 2, 3, 4, 5]], ["Rework 1", [1, 2, 3, 4]], ["Rework 2", [1, 2, 3]], ["Rework 3", [1, 2]]]), true), false);
  });

  test("a row whose reviews leave as many, but new ones each time, opens another rework: no count blocks it", () => {
    assert.equal(reworkRefused(unitOf([["Task 1", [1, 2]], ["Rework 1", [3, 4]], ["Rework 2", [5, 6]], ["Rework 3", [7, 8]]]), true), false);
  });

  test("a row whose last review left only what an earlier one left opens none", () => {
    assert.equal(reworkRefused(unitOf([["Task 1", [1, 2, 3, 4]], ["Rework 1", [1, 2, 3, 4]]]), true), true);
  });

  test("the open rework is the last of its row when what its review leaves now repeats the row", () => {
    const unit = { ...unitOf([["Task 1", [1, 2, 3, 4]]]), openedFromReview: true };
    const items = (keys) => keys.map((key) => ({ ambiguity: `Rework 1 finding ${key}?` }));
    assert.equal(followUpAtCap(unit, items([1, 2, 3, 4]), "Rework 1"), true);
    assert.equal(followUpAtCap(unit, items([1, 2]), "Rework 1"), false, "a review that left fewer made progress");
    assert.equal(followUpAtCap(unit, items([5, 6, 7, 8]), "Rework 1"), false, "a review that left new findings brought something new");
  });
});

describe("a parked unit is taken up again only for a cause it was not tried for", () => {
  test("pb's own failure, once per kind of failure", () => {
    const entry = { kind: "decision", selfFault: true, failureKey: "stop:code-tdd:step-failed" };
    assert.deepEqual(autoRoute.retryCause(entry, null, {}), { route: "retry-later", cause: "failure:stop:code-tdd:step-failed" });
    assert.equal(autoRoute.retryCause({ ...entry, offered: ["failure:stop:code-tdd:step-failed"] }, null, {}), null);
  });

  test("a new pb build is a new cause", () => {
    const entry = { kind: "decision", held: true, pbBuild: "old", offered: ["failure:x"] };
    assert.deepEqual(autoRoute.retryCause(entry, null, { build: "new" }), { route: "new-build", cause: "build:new" });
    assert.equal(autoRoute.retryCause({ ...entry, offered: ["build:new"] }, null, { build: "new" }), null);
  });
});
