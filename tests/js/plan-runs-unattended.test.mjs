// A plan is written so pb runs it start to end with no human: real plans stopped at [HUMAN] setup and verification tasks
// mid-plan (make a branch, set up config, check this slice by hand). The one person's task a plan may hold is its last:
// the final human verification. The plan check (pb plan next --dry-run) names any other, and the planning skills say it.
// Never use { skip } here: the JS suite treats skipped tests as failures.
import "./isolated-tmpdir.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { humanTaskProblems, parsePlan } from "../../shared-node/plan.mjs";
import { sentencesSaying } from "./skill-router.mjs";
import { makeRepo, pb, writePlan } from "./cli-repo-fixture.mjs";
import { pbJson } from "./pb-json.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const read = (...parts) => readFileSync(join(ROOT, ...parts), "utf8");

const planOf = (...units) =>
  ["# Plan", "", "## Tasks", "", ...units.flatMap(([name, ...tasks]) => [`### ${name}`, "", ...tasks.map((t) => `- [ ] **${t}**`), ""])].join("\n");

test("a [HUMAN] task before the plan's last task is a problem the plan check names", () => {
  const { units } = parsePlan(planOf(["TB1: Widgets list", "Task 1: [HUMAN] Create the branch", "Task 2: List widgets"], ["TB2: Widget detail", "Task 3: [HUMAN] Check it by hand", "Task 4: Show one widget"]));

  assert.deepEqual(humanTaskProblems(units), [
    'the task "Task 1: [HUMAN] Create the branch" needs a person before the plan\'s end; give its work to pb, or move what truly needs a person into the plan\'s one final [HUMAN] task',
    'the task "Task 3: [HUMAN] Check it by hand" needs a person before the plan\'s end; give its work to pb, or move what truly needs a person into the plan\'s one final [HUMAN] task',
  ]);
});

test("pb plan next --dry-run names a [HUMAN] task before the plan's last task", () => {
  const repo = makeRepo({ openTask: false });
  writePlan(repo, planOf(["TB1: Widgets list", "Task 1: [HUMAN] Create the branch", "Task 2: List widgets"]));

  const { problems } = pbJson(pb(repo, "plan", "next", "docs/plan.md", "--dry-run").stdout);

  assert.ok(problems.some((p) => p.startsWith('the task "Task 1: [HUMAN] Create the branch" needs a person')), problems.join("\n"));
});

test("one final [HUMAN] task, or none, is no problem", () => {
  const withFinal = parsePlan(planOf(["TB1: Widgets list", "Task 1: List widgets"], ["TB2: Widget detail", "Task 2: Show one widget", "Task 3: [HUMAN] Final check"]));
  const without = parsePlan(planOf(["TB1: Widgets list", "Task 1: List widgets"]));

  assert.deepEqual(humanTaskProblems(withFinal.units), []);
  assert.deepEqual(humanTaskProblems(without.units), []);
});

test("the planning skills state the one rule: pb runs the plan start to end, a person only at the final task", () => {
  sentencesSaying("the planning skill says pb runs the plan with no human", read("skills", "planning", "SKILL.md"), /start to end/i, /no human/i);
  sentencesSaying("the sequencing skill allows a [HUMAN] task only as the plan's last task", read("skills", "sequencing-tasks", "SKILL.md"), /`\[HUMAN\]`/, /last task/i);
  sentencesSaying("the sequence-tasks agent writes at most one final [HUMAN] task", read("agents", "sequence-tasks.md"), /`\[HUMAN\]`/, /last task/i);
  sentencesSaying("a slice's verification is automated", read("skills", "decomposing-tracer-bullets", "SKILL.md"), /verification/i, /automated/i);
});

test("no planning guidance puts a person's check or a manual step inside the plan", () => {
  for (const path of [
    ["skills", "sequencing-tasks", "SKILL.md"],
    ["skills", "sequencing-tasks", "reference.md"],
    ["skills", "decomposing-tracer-bullets", "SKILL.md"],
    ["skills", "decomposing-tracer-bullets", "reference.md"],
    ["agents", "decompose-tracer-bullets.md"],
  ]) {
    assert.doesNotMatch(read(...path), /manual verification|Manual before automated|how the human checks/i, path.join("/"));
  }
  assert.doesNotMatch(JSON.parse(read("contracts", "schemas", "plan-tracer-bullets.schema.json")).properties.tracer_bullets.items.properties.verification.description, /human/i);
});
