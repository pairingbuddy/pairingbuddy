// Scenario: plan-sequence-cli-parse. The CLI parses the plan sequence-tasks wrote and reports it as a check.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "./pb-in-process.mjs";
import { env, ignorePlan, makeRepo, pb, writePlan } from "./cli-repo-fixture.mjs";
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

const BAD_PLAN = [
  "# Plan",
  "",
  "## Tasks",
  "",
  "- [ ] **Loose task**",
  "",
  "### Tracer 1: Skeleton",
  "",
  "#### PR: Parser",
  "",
  "Depends on: Verb",
  "",
  "- [ ] **Same title**",
  "",
  "#### PR: Verb",
  "",
  "- [ ] **Same title**",
  "",
].join("\n");

test("plan-check-bad-plan-lists-errors", () => {
  const repo = makeRepo();
  writePlan(repo, BAD_PLAN);
  const before = gitStatus(repo);

  const result = pb(repo, "plan", "check", "docs/plan.md");

  assert.equal(result.code, 1, "a plan with format problems exits non-zero, so an exit-code check fails it");
  const report = pbJson(result.stdout);
  assert.equal(report.ok, false, "a plan with format problems fails the check");
  assert.deepEqual(report.problems, [
    'the task "Loose task" is not under a tracer',
    'the unit "Parser" depends on "Verb", which comes later in the plan; a dependency must come first',
    '2 tasks are titled "Same title"; task titles identify tasks, so each must be unique',
  ], "every parse problem is listed, one per entry");
  assert.equal(gitStatus(repo), before, "the check writes nothing");
});

test("plan-check-empty-plan-fails", () => {
  const repo = makeRepo();
  writePlan(repo, ["# Plan", "", "## Tasks", ""].join("\n"));
  const before = gitStatus(repo);

  const result = pb(repo, "plan", "check", "docs/plan.md");

  assert.equal(result.code, 1, "a plan with no tasks exits non-zero, so an exit-code check fails it");
  assert.deepEqual(pbJson(result.stdout), {
    ok: false,
    units: [],
    problems: ["the plan has no tasks"],
  }, "a plan with no tasks fails the check with the one problem, and lists no PR groups");
  assert.equal(gitStatus(repo), before, "the check writes nothing");
});

test("plan-check-config-parses-the-output-path", () => {
  const repo = makeRepo();
  writePlan(repo, BAD_PLAN);
  mkdirSync(join(repo.dir, "planning", "out"), { recursive: true });
  ignorePlan(repo.dir, "planning/out/my-plan.md");
  writeFileSync(join(repo.dir, "planning", "out", "my-plan.md"), GOOD_PLAN);
  mkdirSync(join(repo.dir, ".pairingbuddy", "plan"), { recursive: true });
  writeFileSync(join(repo.dir, ".pairingbuddy", "plan", "plan-config.json"), JSON.stringify({ plan_name: "p", output_path: "planning/out/my-plan.md" }));

  const result = pb(repo, "plan", "check", "--config", ".pairingbuddy/plan/plan-config.json");

  assert.equal(result.code, 0, `the plan at the config's non-default output_path passes, the decoy docs/plan.md is ignored (stderr: ${result.stderr})`);
  const report = pbJson(result.stdout);
  assert.equal(report.ok, true);
  assert.equal(report.plan, "planning/out/my-plan.md", "the report names the plan it parsed");
});

test("plan-check-missing-file-refused", () => {
  const repo = makeRepo();
  const before = gitStatus(repo);

  const result = pb(repo, "plan", "check", "docs/missing.md");

  assert.equal(result.code, 1, `a plan path that does not exist is refused (stderr: ${result.stderr})`);
  assert.match(result.stderr, /docs\/missing\.md/, "the refusal names the missing plan");
  assert.match(result.stderr, /cannot be read/, "the refusal says the plan cannot be read");
  assert.equal(result.stdout.trim(), "", "no report is printed");
  assert.equal(gitStatus(repo), before, "the check writes nothing");
});
