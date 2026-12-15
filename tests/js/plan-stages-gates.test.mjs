// Scenario: gate-order, rollback-without-commit (both plan stages). The first test is real; the other two are placeholders, RED until the stages are built.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const notImplemented = (name) => assert.fail(`not implemented: ${name}`);
const STAGES = JSON.parse(readFileSync(fileURLToPath(new URL("../../contracts/stages.json", import.meta.url)), "utf8"));

test("requirements-gate-before-architecture", () => {
  const nodes = STAGES.taskTypes.plan?.nodes ?? [];
  const names = nodes.map((node) => node.name);

  const requirements = names.indexOf("plan-requirements");
  const architecture = names.indexOf("plan-architecture");

  assert.ok(requirements >= 0, "the plan flow has a plan-requirements node");
  assert.ok(architecture > requirements, "plan-architecture comes after plan-requirements");
  assert.equal(nodes[requirements].gate, "G:requirements", "G:requirements is raised when plan-requirements ends, before plan-architecture starts");
});

test("architecture-gate-after-review", () => {
  const nodes = STAGES.taskTypes.plan?.nodes ?? [];
  const architecture = nodes.find((node) => node.name === "plan-architecture");
  const source = readFileSync(fileURLToPath(new URL("../../workflows-src/stages/plan-architecture.mjs", import.meta.url)), "utf8");

  const reviewAt = source.indexOf("await lensAttack(");
  const finishAt = source.indexOf("await endStage(");
  const stopAt = source.indexOf("await fixStop(");
  const gateNames = nodes.map((node) => node.gate);

  assert.ok(architecture, "the plan flow has a plan-architecture node");
  assert.ok(stopAt > reviewAt && stopAt < finishAt, "a review that stops the stage returns before the stage ends, so no gate is raised for work set aside");
  assert.deepEqual(gateNames.filter((gate) => gate === "G:requirements" || gate === "G:architecture"), ["G:requirements", "G:architecture"], "G:architecture follows G:requirements in the plan flow");
  assert.equal(architecture.gate, "G:architecture", "G:architecture is raised when plan-architecture ends");
  assert.ok(STAGES.taskTypes.plan.gates["G:architecture"], "G:architecture is a declared gate of the plan flow");
  assert.ok(reviewAt >= 0 && finishAt > reviewAt, "the stage ends, which raises the gate, only after its lens review");
  assert.equal(source.includes("G:architecture"), false, "the stage itself raises no gate before the review finishes");
});

test("stages-make-no-commit", () => {
  const stageNames = ["plan-requirements", "plan-architecture"];
  const nodes = STAGES.taskTypes.plan?.nodes ?? [];

  for (const name of stageNames) {
    const node = nodes.find((candidate) => candidate.name === name);
    const evidence = node?.evidence ?? [];

    assert.ok(node, `${name} is a node of the plan flow`);
    assert.ok(evidence.length > 0, `${name} names the evidence that proves it ran`);
    assert.deepEqual(evidence.filter((item) => !item.startsWith("artifact:")), [], `${name} is proved by artifacts alone: a checkpoint is a commit, and a test run is not asked of a stage that writes no code`);

    const source = readFileSync(fileURLToPath(new URL(`../../workflows-src/stages/${name}.mjs`, import.meta.url)), "utf8");

    assert.equal(/commit/i.test(source), false, `${name} never mentions a commit, so it runs none on any path`);
    assert.match(source, /mode:\s*'artifact'/, `${name} fixes in artifact mode, which makes no commit`);
    assert.equal(/mode:\s*'code'/.test(source), false, `${name} never fixes in code mode, which commits`);
  }
});
