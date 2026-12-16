// Scenario: plan-sequence-cli-parse. The CLI parses the plan sequence-tasks wrote and reports it as a check.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "./pb-in-process.mjs";
import { env, makeRepo, pb, writePlan } from "./cli-repo-fixture.mjs";
import { pbJson } from "./pb-json.mjs";

const GOOD_PLAN = [
  "# Plan",
  "",
  "## Tasks",
  "",
  "### Tracer 1: Skeleton",
  "",
  "#### PR: Parser",
  "",
  "- [ ] **Parse units**",
  "- [ ] **[HUMAN] Pick the vendor**",
  "",
  "#### PR: Verb",
  "",
  "- [ ] **Task 3: [HUMAN] Approve the wording**",
  "- [ ] **Add verb**",
  "",
].join("\n");

const gitStatus = (repo) => execFileSync("git", ["status", "--porcelain", "--ignored"], { cwd: repo.dir, encoding: "utf8", env: env() });

test("plan-check-good-plan-ok", () => {
  const repo = makeRepo();
  writePlan(repo, GOOD_PLAN);
  const before = gitStatus(repo);

  const result = pb(repo, "plan", "check", "docs/plan.md");

  assert.equal(result.code, 0, `a well-formed plan passes the check (stderr: ${result.stderr})`);
  assert.equal(pbJson(result.stdout).ok, true, "the check reports ok");
  for (const word of ["Parser", "Verb", "Pick the vendor", "Approve the wording"]) {
    assert.ok(result.stdout.includes(word), `the report names "${word}"`);
  }
  assert.equal(result.stdout.includes("problem"), false, "no problem is raised");
  assert.equal(readFileSync(join(repo.dir, "docs", "plan.md"), "utf8"), GOOD_PLAN, "the plan is untouched");
  assert.equal(gitStatus(repo), before, "the check writes nothing");
});

test("plan-check-bad-plan-lists-errors", () => {
  assert.fail("not implemented: plan-check-bad-plan-lists-errors");
});

test("plan-check-empty-plan-fails", () => {
  assert.fail("not implemented: plan-check-empty-plan-fails");
});

test("plan-check-missing-file-refused", () => {
  assert.fail("not implemented: plan-check-missing-file-refused");
});
