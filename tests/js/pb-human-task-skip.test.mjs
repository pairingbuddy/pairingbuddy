// A plan task the human holds or drops: `pb human task skip <task> [reason]` records it under the box, and the plan goes on
// without it. Never use { skip } here: the JS suite treats skipped tests as failures.
import "./isolated-tmpdir.mjs";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { execFileSync } from "./pb-in-process.mjs";
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { env, makeRepo, pb, writePlan } from "./cli-repo-fixture.mjs";
import { publishableUnit, publishUnit, withPlan } from "./publishable-unit-fixture.mjs";

const PLAN = [
  "# Plan", "", "## Tasks", "",
  "### Tracer 1: Caches", "", "#### PR: Save caches", "",
  "- [ ] **Task 31b: Save the caches**", "",
  "#### PR: Totals", "",
  "- [ ] **Task 32: Add totals**", "",
].join("\n");

function repoWithPlan(text = PLAN) {
  const repo = makeRepo({ openTask: false, remote: true });
  const git = (...args) => execFileSync("git", args, { cwd: repo.dir, env: env(), encoding: "utf8" }).trim();
  appendFileSync(join(repo.dir, ".gitignore"), "docs/\n");
  git("add", ".gitignore");
  git("commit", "-q", "-m", "ignore docs");
  git("push", "-q", "origin", "main");
  writePlan(repo, text);
  return repo;
}

const planNext = (repo) => JSON.parse(pb(repo, "plan", "next", "docs/plan.md").stdout).next?.title;
const planOf = (repo) => readFileSync(join(repo.dir, "docs", "plan.md"), "utf8");

describe("human-task-skip", () => {
  test("a skipped task is recorded under its box and plan next goes on to the one after", () => {
    const repo = repoWithPlan();

    const skipped = pb(repo, "human", "task", "skip", "31b", "no", "cache", "saves", "time", "--plan", "docs/plan.md");

    assert.equal(skipped.code, 0, skipped.stderr);
    assert.ok(planOf(repo).includes("- [ ] **Task 31b: Save the caches**\n  Skipped by the human: no cache saves time\n"), planOf(repo));
    assert.equal(planNext(repo), "Task 32: Add totals");
  });
});

describe("human-task-skip at publish", () => {
  test("a skipped task needs no record, so the unit's other work still publishes", () => {
    const unit = publishableUnit();
    withPlan(unit.repo, "# Plan\n\n### Tracer 1\n\n#### PR: Export\n\n- [x] Task A\n- [ ] Task B\n  Skipped by the human: not needed\n");

    const { result } = publishUnit(unit);

    assert.equal(result.code, 0, result.stderr);
  });
});
