// Scenario: one stall rule (ARCHITECTURE.md, "One stall rule"). A loop ends when its tries stop making progress
// (STALL_AFTER tries in a row that left no fewer open, shared-node/limits.mjs), or when a retry would bring nothing new
// (futility). No other counter ends a loop: no agent budget, no fixed count of early suite runs or of refuters, and a parked
// unit is taken up again by the one futility rule. Reworks born of a review have their own limits (shared-node/rework-limits.mjs).
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { STAGE_STOP_REASONS, STOP_CODES } from "../../shared-node/stop-codes.mjs";
import { STEP_STOPS } from "../../shared-node/step-recovery.mjs";
import * as autoRoute from "../../shared-node/auto-route.mjs";
import { rankLensReturns, wiredLensConfig } from "../../shared-node/lens-merge.mjs";
import { MAX_ROUNDS } from "../../shared-node/questions.mjs";
import { findingPrint, reworkDecision } from "../../shared-node/rework-limits.mjs";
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

describe("reworks born of a review are bounded by the rework limits, never by the stall rule's count", () => {
  const found = (n, round) => Array.from({ length: n }, (_, i) => findingPrint({ severity: "high", title: `round${round} problem${i} differs`, where: `src/r${round}x${i}.mjs:1` }));
  const entry = (kind, findings) => ({ task: kind, kind, agents: kind === "build" ? 100 : 1, findings, sent: findings });

  test("there is no fixed count of follow-ups beside the ceiling", () => {
    assert.ok(!Object.hasOwn(autoRoute, "FOLLOW_UPS"));
    assert.equal(MAX_ROUNDS, 5);
  });

  test("reviews that leave new findings each time still stop at the ceiling: never unbounded", () => {
    const rounds = [entry("build", found(10, 0)), ...[1, 2, 3, 4].map((k) => entry("rework", found(10 - 2 * k, k)))];
    assert.equal(reworkDecision(rounds.slice(0, 4), { kind: "rework", agents: 1, findings: found(2, 4) }).rework.length, 2);
    assert.match(reworkDecision(rounds, { kind: "rework", agents: 1, findings: found(1, 5) }).end, /5 rework rounds/);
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
