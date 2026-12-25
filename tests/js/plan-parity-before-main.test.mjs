// Main is never broken: nothing reaches the main branch or a shared environment until the new work is at feature parity
// with what main already does. A plan task before the plan's final verification that merges into main, promotes to main
// or deploys to staging or production is a problem the plan check (pb plan next --dry-run) names. The final check may
// still run on staging, and taking main into a feature branch is no problem. The planning skills and agents say it too.
// Never use { skip } here: the JS suite treats skipped tests as failures.
import "./isolated-tmpdir.mjs";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parsePlan } from "../../shared-node/plan.mjs";
import { mainBeforeParityProblems } from "../../shared-node/plan-checks.mjs";
import { sentencesSaying } from "./skill-router.mjs";
import { makeRepo, pb, writePlan } from "./cli-repo-fixture.mjs";
import { pbJson } from "./pb-json.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const read = (...parts) => readFileSync(join(ROOT, ...parts), "utf8");

// Units as [name, ...tasks], each task a title or [title, body].
const planOf = (...units) =>
  [
    "# Plan",
    "",
    "## Tasks",
    "",
    ...units.flatMap(([name, ...tasks]) => [
      `### ${name}`,
      "",
      ...tasks.flatMap((task) => {
        const [title, body] = Array.isArray(task) ? task : [task, null];
        return [`- [ ] **${title}**`, ...(body === null ? [] : body.split("\n").map((line) => `  ${line}`))];
      }),
      "",
    ]),
  ].join("\n");

const problemsOf = (text, options) => mainBeforeParityProblems(parsePlan(text).units, options);
const FINAL = "Task 9: [HUMAN] Final check on staging";

test("a task that merges into the main branch before the final verification is a problem", () => {
  const problems = problemsOf(planOf(["TB1: Widgets list", "Task 1: List widgets", "Task 2: Merge the widgets list to main"], ["TB2: Widget detail", "Task 3: Show one widget", FINAL]));

  assert.equal(problems.length, 1, problems.join("\n"));
  assert.match(problems[0], /^the task "Task 2: Merge the widgets list to main" merges into the main branch before the plan's final verification/);
  assert.match(problems[0], /feature parity/);
});

test("a task body that merges into main, or lands on origin/main, is a problem too", () => {
  const problems = problemsOf(
    planOf(["TB1: Widgets list", ["Task 1: List widgets", "Type: new_feature\nWhen done, merge it into main so the next slice builds on it."], ["Task 2: Ship it", "Push to origin/main."], FINAL]),
  );

  assert.equal(problems.length, 2, problems.join("\n"));
  assert.match(problems[0], /"Task 1: List widgets" merges into the main branch/);
  assert.match(problems[1], /"Task 2: Ship it" merges into the main branch/);
});

test("a task that promotes to main or deploys to a shared environment before the final verification is a problem", () => {
  const problems = problemsOf(
    planOf(["TB1: Widgets list", "Task 1: List widgets", "Task 2: Deploy the widgets list to staging", "Task 3: Promote the build to production", "Task 4: Release to prod", FINAL]),
  );

  assert.deepEqual(
    problems.map((problem) => /^the task "([^"]+)" (\w+)/.exec(problem).slice(1)),
    [
      ["Task 2: Deploy the widgets list to staging", "deploys"],
      ["Task 3: Promote the build to production", "deploys"],
      ["Task 4: Release to prod", "deploys"],
    ],
  );
  assert.match(problems[0], /deploys to a shared environment before the plan's final verification/);
});

test("the main branch names come from the options: a renamed trunk is caught, a plain word is not", () => {
  const text = planOf(["TB1: Widgets list", "Task 1: Merge the slice into trunk", "Task 2: Merge the slice into main", FINAL]);

  assert.deepEqual(
    problemsOf(text, { mainBranches: ["trunk"] }).map((problem) => /"([^"]+)"/.exec(problem)[1]),
    ["Task 1: Merge the slice into trunk"],
  );
});

test("taking main into a feature branch, saying it never merges to main, or the final staging check is no problem", () => {
  const text = planOf(
    ["TB1: Widgets list", "Task 1: Merge main into the widgets branch", ["Task 2: List widgets", "Bring origin/main into the branch first.\nThis slice does not merge to main; it stays on its stacked branch."], "Task 3: Promote the helper to its own module"],
    ["TB2: Widget detail", "Task 4: Show one widget", ["Task 5: Final verification", "Deploy to staging and check one widget by hand, then merge to main."]],
  );

  assert.deepEqual(problemsOf(text), []);
});

test("pb plan next --dry-run names a merge into main before the final verification, with main from git-config", () => {
  const repo = makeRepo({ openTask: false });
  mkdirSync(join(repo.dir, ".pairingbuddy"), { recursive: true });
  writeFileSync(join(repo.dir, ".pairingbuddy", "git-config.json"), JSON.stringify({ protected_branches: ["trunk"] }));
  writePlan(repo, planOf(["TB1: Widgets list", "Task 1: Merge the widgets list into trunk", "Task 2: List widgets", FINAL]));

  const { problems } = pbJson(pb(repo, "plan", "next", "docs/plan.md", "--dry-run").stdout);

  assert.ok(problems.some((p) => p.startsWith('the task "Task 1: Merge the widgets list into trunk" merges into the main branch')), problems.join("\n"));
});

test("the planning skills and agents state the rule: nothing reaches main or staging before feature parity", () => {
  for (const path of [
    ["skills", "decomposing-tracer-bullets", "SKILL.md"],
    ["skills", "sequencing-tasks", "SKILL.md"],
    ["agents", "decompose-tracer-bullets.md"],
    ["agents", "sequence-tasks.md"],
  ]) {
    const text = read(...path);
    sentencesSaying(`${path.join("/")} keeps the work off main until feature parity`, text, /main branch/i, /feature parity/i);
    sentencesSaying(`${path.join("/")} keeps the work off staging until the final check`, text, /staging/i, /(last|final)/i);
  }
  for (const path of [
    ["skills", "decomposing-tracer-bullets", "SKILL.md"],
    ["agents", "decompose-tracer-bullets.md"],
  ]) {
    sentencesSaying(`${path.join("/")} puts external services behind tested fakes`, read(...path), /external services?/i, /(contract tests|recorded responses|fakes)/i);
  }
  sentencesSaying("the sequencing skill names the plan check for it", read("skills", "sequencing-tasks", "SKILL.md"), /--dry-run/, /main branch/i);
});
