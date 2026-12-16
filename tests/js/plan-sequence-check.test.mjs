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
  assert.deepEqual(pbJson(result.stdout), {
    ok: true,
    units: [
      { unit: "Parser", tasks: [{ title: "Parse units", human: false }, { title: "[HUMAN] Pick the vendor", human: true }] },
      { unit: "Verb", tasks: [{ title: "Task 3: [HUMAN] Approve the wording", human: true }, { title: "Add verb", human: false }] },
    ],
  }, "the report is ok, lists each PR group with its tasks and human flags, and raises no problems");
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
