// Three gaps one real run showed, each decided by pb in auto mode, never left for the human to find later:
// 1. A unit whose work needs another unit's work stacks on that unit, even with no Depends on line, and pb's own answer
//    to a doubt about another unit's work reads the plan's graph and the branches, never "go on as the task says".
// 2. A scope review finding that says the scoped change will break a file joins the scope as a step, never left as is.
// 3. A plan task's explicit smoke and verification steps are never dropped: pb runs what it can unattended, and a live,
//    paid run is an open check carried to the plan's final verification task and the draft's How to test locally.
import "./isolated-tmpdir.mjs";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildKey } from "../../shared-node/keys.mjs";
import { inferredDependency } from "../../shared-node/stack.mjs";
import { addQuestions, GO_ON_ANSWER } from "../../shared-node/questions.mjs";
import { refactorSteps } from "../../shared-node/stage-run.mjs";
import { scopeDoubts } from "../../shared-node/gates.mjs";
import { isLiveCheck, planChecksOf, realFinalChecks, taskFinalChecks, withOpenChecks } from "../../shared-node/plan-checks.mjs";
import { unitFinalChecks } from "../../shared-node/final-check-results.mjs";
import { parsePlan } from "../../shared-node/plan.mjs";
import { conflictMendTask, mergeReviewTask } from "../../shared-node/unit-end.mjs";
import { pb } from "./cli-repo-fixture.mjs";
import { evalGate, git, readUnitRecord } from "./publish-fixture.mjs";
import { changeUnit, planFile, publishRun, withPlan } from "./publishable-unit-fixture.mjs";

// ---------- gap 1: stack order a task did not know ----------

const planUnit = (name, { dependsOn = null, pr = null, body = "" } = {}) => ({ unit: name, pr, dependsOn, tasks: [{ title: `Task of ${name}`, body }] });

describe("a unit whose work needs another unit's work", () => {
  const units = () => [
    planUnit("Safety net"),
    planUnit("Unrelated"),
    planUnit("Retire reviewer", { body: "Delete agents/old-reviewer.md: the code-safety-net stage replaces it." }),
  ];

  test("is placed on the earlier unit whose branch alone has a file its tasks name", () => {
    const branchFiles = { "Safety net": ["agents/code-safety-net.md", "skills/code-safety-net/SKILL.md"], Unrelated: ["docs/other.md"] };

    const found = inferredDependency({ units: units(), unit: "Retire reviewer", branchFiles });

    assert.deepEqual(found, { unit: "Safety net", files: ["agents/code-safety-net.md", "skills/code-safety-net/SKILL.md"] });
  });

  test("keeps its own Depends on line: the plan's graph decides first", () => {
    const withLine = units().map((u) => (u.unit === "Retire reviewer" ? { ...u, dependsOn: "Unrelated" } : u));

    assert.equal(inferredDependency({ units: withLine, unit: "Retire reviewer", branchFiles: { "Safety net": ["agents/code-safety-net.md"] } }), null);
  });

  test("names nothing another branch made: it opens on the base", () => {
    assert.equal(inferredDependency({ units: units(), unit: "Retire reviewer", branchFiles: { Unrelated: ["docs/other.md"] } }), null);
  });

  test("a common file name is no evidence: index.js on another branch does not stack a task that says index", () => {
    const plain = [planUnit("A"), planUnit("B", { body: "Tidy the index of the docs." })];

    assert.equal(inferredDependency({ units: plain, unit: "B", branchFiles: { A: ["src/index.js"] } }), null);
  });

  const doubt = "The task deletes old-reviewer, but its replacement code-safety-net is not on this branch. Delete it anyway?";
  const decided = (unit) => addQuestions(unit, { gate: "G:scope", task: "Task of Retire reviewer", doubts: [{ step: "scoping", ambiguity: doubt }] }).questions.at(-1).answer;

  test("pb's answer to a doubt about a unit not under this one is never to go on as the task says", () => {
    const unit = { unit: "Retire reviewer", otherUnits: [{ unit: "Safety net", built: true, files: ["agents/code-safety-net.md"] }] };

    const answer = decided(unit);

    assert.notEqual(answer, GO_ON_ANSWER);
    assert.match(answer, /Safety net/);
    assert.match(answer, /not on this branch/);
  });

  test("pb's answer to a doubt about the unit this one is stacked on is to go on: that work is under it", () => {
    const unit = { unit: "Retire reviewer", stackedOn: { unit: "Safety net", branch: "pb/safety-net", local: true }, under: [{ unit: "Safety net", files: ["agents/code-safety-net.md"] }] };

    assert.match(decided(unit), /^Go on: .*Safety net.* under this unit/);
  });

  test("a doubt about a unit the plan has not built yet waits for it, never breaks what it needs", () => {
    const unit = { unit: "Retire reviewer", otherUnits: [{ unit: "Safety net", built: false, files: [] }] };
    const answer = addQuestions(unit, { gate: "G:scope", task: "T", doubts: [{ step: "s", ambiguity: "Does this need the Safety net unit first?" }] }).questions.at(-1).answer;

    assert.match(answer, /Safety net.*not built yet/);
  });
});

describe("pb unit open, for a unit whose tasks name a file only a parked unit's branch has", () => {
  const PLAN_PATH = ".pairingbuddy/plan.md";
  const planNaming = (file) => [
    "# Plan", "", "## Tasks", "", "### Tracer 1: Data", "",
    "#### PR: Export", "", "- [x] **Task A**", "", "  Add the export.", "",
    "#### PR: Import", "", "- [ ] **Task B**", "", `  Build the import on top of ${file}.`, "",
  ].join("\n");

  test("stacks it on that unit with no Depends on line, and keeps the decision for the end review", () => {
    const unit = publishRun({ approve: false });
    const { repo, branch } = unit;
    withPlan(repo, planNaming("nothing-yet"));
    changeUnit(repo, { type: "chore" });
    assert.equal(evalGate(repo).result, "needs-human");
    const added = git(repo, "diff", "--name-only", "--diff-filter=AR", `main...${branch}`).split("\n").filter(Boolean);
    assert.ok(added.length > 0, "the parked unit's branch adds a file");
    const parked = JSON.parse(pb(repo, "unit", "park").stdout);
    assert.ok(parked.parked, JSON.stringify(parked));
    writeFileSync(planFile(repo), planNaming(added[0]));

    const opened = pb(repo, "unit", "open", "--type", "chore", "--slug", "import", "--plan", PLAN_PATH);

    assert.equal(opened.code, 0, opened.stderr + opened.stdout);
    assert.equal(JSON.parse(opened.stdout).base, branch, "stacked on the parked unit's branch");
    const record = readUnitRecord(repo);
    assert.equal(record.stackedOn.unit, "Export");
    const decided = record.questions.find((q) => /no Depends on line/.test(q.ambiguity));
    assert.ok(decided, JSON.stringify(record.questions));
    assert.equal(decided.answeredBy, "pb");
    assert.deepEqual(record.under.map(({ unit: name }) => name), ["Export"]);
  });
});

// ---------- gap 2: a known break joins the scope ----------

const ledgerAt = (attempt = 1) => ({ taskType: "refactoring", stage: { name: "code-refactor-scope", attempt, status: "in_progress" }, stages: [] });

function scopeArtifacts(lensFindings) {
  const dir = mkdtempSync(join(tmpdir(), "scope-break-"));
  const artifacts = join(dir, "artifacts");
  mkdirSync(artifacts, { recursive: true });
  const write = (key, body) => writeFileSync(join(artifacts, `${key}.json`), JSON.stringify({ pb_key: key, ...body }));
  write(buildKey({ stage: "code-refactor-scope", role: "scope-refactoring", item: null, round: 1, attempt: 1 }), {
    ambiguity: "", notes: "", code_issues: [{ file: "agents/old-reviewer.md", issue_type: "remove", description: "Delete the old reviewer" }], test_issues: [],
  });
  write(buildKey({ stage: "code-refactor-scope", role: "lens", item: "scope-serves-intent", round: 1, attempt: 1 }), { ambiguity: null, not_checked: null, findings: lensFindings });
  return artifacts;
}

const breakFinding = { rule: "scope-complete", severity: "high", kind: "fix-here", title: "Fixture calls the deleted agent", claim: "tests/fixtures/reviewer-run.json calls old-reviewer and will fail once it is deleted.", where: "tests/fixtures/reviewer-run.json", breaks: true };
const otherFinding = { rule: "scope-fit", severity: "medium", kind: "risk", title: "Rename is wider than asked", claim: "The rename of helpers goes past the task.", where: "src/helpers.js" };

describe("a scope review finding that says the change will break a file", () => {
  test("joins the scope as a step to fix in this refactor", () => {
    const artifacts = scopeArtifacts([breakFinding, otherFinding]);

    const steps = refactorSteps(artifacts, ledgerAt());

    assert.equal(steps.length, 2, JSON.stringify(steps));
    const joined = steps[1];
    assert.equal(joined.role, "refactor-tests", "a test fixture is the tests' refactor");
    assert.equal(joined.issue.file, "tests/fixtures/reviewer-run.json");
    assert.match(joined.issue.description, /will fail once it is deleted/);
  });

  test("is no doubt left for the human: only the other findings ask", () => {
    const dir = mkdtempSync(join(tmpdir(), "scope-doubt-"));
    const reportDir = join(dir, ".pairingbuddy", "run", "task");
    mkdirSync(reportDir, { recursive: true });
    const ledger = ledgerAt();
    writeFileSync(join(reportDir, "report.json"), JSON.stringify({ stage: "code-refactor-scope", attempt: 1, survivors: [{ ...breakFinding, id: "a-1", blocking: true }, { ...otherFinding, id: "a-2", blocking: true }] }));

    const doubts = scopeDoubts(dir, ledger);

    assert.equal(doubts.length, 1, JSON.stringify(doubts));
    assert.match(doubts[0].ambiguity, /helpers/);
  });
});

// ---------- gap 3: a plan task's smoke and verification steps ----------

describe("a plan task's explicit verification steps", () => {
  test("named smoke runs are each an open live check, never dropped", () => {
    const checks = planChecksOf("Retire the old reviewer.\n\nVerify: run S1, S2 and S6 against the real model.");

    assert.deepEqual(checks.map(({ id }) => id), ["S1", "S2", "S6"]);
    assert.ok(checks.every((check) => check.live === true && check.person === true), JSON.stringify(checks));
    assert.ok(checks.every(isLiveCheck));
  });

  test("a smoke run with no S number is still kept", () => {
    const checks = planChecksOf("Wire the new stage.\n\n- Run the live smoke test of the code workflow.");

    assert.equal(checks.length, 1);
    assert.match(checks[0].description, /smoke/i);
    assert.equal(checks[0].live, true);
  });

  test("a step that runs one of the project's configured checks is run by pb unattended", () => {
    const checks = planChecksOf("Tidy the parser.\n\nVerify with `npm run e2e -- parser` that nothing changed.", { configured: ["npm run e2e"] });

    assert.deepEqual(checks.map(({ command, live, person }) => ({ command, live, person })), [{ command: "npm run e2e -- parser", live: undefined, person: undefined }]);
  });

  test("a step that runs the project's suite or lint is one pb's own task end already runs", () => {
    assert.deepEqual(planChecksOf("Verify with `uv run pytest tests/parser` that nothing changed.", { covered: ["uv run pytest"] }), []);
  });

  test("a command the project does not configure is no unattended run", () => {
    const checks = planChecksOf("Verify with `./deploy.sh staging` that it serves.", { configured: ["uv run pytest"] });

    assert.equal(checks.length, 1);
    assert.equal(checks[0].person, true);
  });

  test("a refactoring, which has no scenarios, still records the smoke runs its plan text names", () => {
    const checks = taskFinalChecks([], "Retire the old reviewer.\n\nThen run S1, S2 and S6.");

    assert.deepEqual(checks.map(({ id }) => id), ["S1", "S2", "S6"]);
  });

  test("a smoke run the scenarios already hold is not listed twice", () => {
    const scenario = [{ id: "smoke-s1", description: "S1 passes against the real model", person: true }];

    assert.deepEqual(taskFinalChecks(scenario, "Run S1 and S2.").map(({ id }) => id), ["smoke-s1", "S2"]);
  });

  test("a task with no verification step names no check", () => {
    assert.deepEqual(planChecksOf("Rename the helper and update its callers."), []);
  });

  // Live: a Mend task's Goal paragraph says "test" in passing and names git commands in backticks as what not to do. The
  // final-check run read it as a check for a person, once per backticked command, so it was listed twice.
  test("a Mend task's Goal paragraph is no check", () => {
    const mend = conflictMendTask("U1", 2, { sha: "abcdef1234567", target: "origin/main", files: ["src/a.mjs"] }).text;
    const review = mergeReviewTask("U1", 3, [{ sha: "abcdef1234567", resolved: ["src/a.mjs"] }]).text;

    assert.deepEqual(planChecksOf(mend), []);
    assert.deepEqual(planChecksOf(review), []);
  });

  test("a labelled paragraph that is no verification step is no check, whatever words it uses", () => {
    assert.deepEqual(planChecksOf("**Scope:** Only the parser. Check nothing else, and never run `git reset --hard` on it."), []);
    assert.deepEqual(planChecksOf("Rename the helper so every test that reads it by path still finds it (no `git mv -f` of the old file)."), []);
  });

  test("a verification step on the same line as other prose is still a check", () => {
    const checks = planChecksOf("Rename the helper. Then verify with `./scripts/e2e.sh parser` that it still loads.");

    assert.equal(checks.length, 1);
    assert.equal(checks[0].command, "./scripts/e2e.sh parser");
  });

  // A task record an older pb wrote still holds the Goal paragraph's checks, twice: the final-check run reads them again by
  // today's rule, so it lists neither, and lists a check a person runs once per task.
  test("the final-check run reads a stored record by today's rule and lists each check once", () => {
    const goal = "**Goal:** Resolve each conflict. Keep both sides' intent (no `git checkout --ours`, no merge made again with `-s ours`).";
    const step = "Verify with `./deploy.sh staging` that it serves.";
    const why = planChecksOf(step)[0].why;
    const unit = {
      tasks: [
        { title: "Mend 2 in U1: resolve the conflicts", finalChecks: [{ id: "check-1", description: goal, command: "git checkout --ours", why, person: true }, { id: "check-2", description: goal, command: "-s ours", why, person: true }] },
        { title: "Task 3: serve it", finalChecks: [{ id: "check-1", description: step, command: "./deploy.sh staging", why, person: true }, { id: "check-2", description: step, command: "./probe.sh staging", why, person: true }, { id: "smoke-s1", description: "S1 passes against the real model", person: true }] },
      ],
    };

    assert.deepEqual(realFinalChecks(unitFinalChecks(unit)).map(({ id }) => id), ["2.check-1", "2.smoke-s1"]);
  });

  test("one step naming several commands a person runs is one check, listed once", () => {
    const checks = planChecksOf("Verify with `./deploy.sh staging` and then `./probe.sh staging` that it serves.");

    assert.equal(checks.length, 1, JSON.stringify(checks));
    assert.equal(checks[0].person, true);
  });

  test("a live check is carried to the plan's final verification task once", () => {
    const plan = ["# Plan", "", "## Tasks", "", "### Tracer 1: Retire", "", "- [x] **Retire reviewer**", "", "  Delete it.", "", "- [ ] **[HUMAN] Final verification**", "", "  Check the whole flow.", ""].join("\n");
    const open = [{ task: "Retire reviewer", id: "1.S1", description: "Run S1 (a live smoke run the plan task names)" }];

    const once = withOpenChecks(plan, open);
    const twice = withOpenChecks(once, open);

    assert.notEqual(once, null);
    assert.match(once, /Open check from "Retire reviewer": Run S1/);
    assert.equal(twice, once, "carried once");
    const final = parsePlan(once).units[0].tasks.at(-1);
    assert.match(final.body, /Open check/);
  });

  test("a plan with no final verification task carries nothing into it", () => {
    const plan = ["# Plan", "", "## Tasks", "", "### Tracer 1: Retire", "", "- [ ] **Retire reviewer**", "", "  Delete it.", ""].join("\n");

    assert.equal(withOpenChecks(plan, [{ task: "Retire reviewer", id: "1.S1", description: "Run S1" }]), null);
  });

  test("pb final-check run never starts a live smoke run, and carries it to the plan's final verification task", () => {
    const plan = ["# Plan", "", "## Tasks", "", "### Tracer 1: Export", "", "#### PR: Export", "", "- [x] **Task A**", "", "  Add the export.", "",
      "#### PR: Verify", "", "- [ ] **[HUMAN] Final verification**", "", "  Check the whole flow.", ""].join("\n");
    const unit = publishRun();
    const { repo } = unit;
    withPlan(repo, plan);
    changeUnit(repo, { type: "chore" });
    const marker = join(repo.dir, "smoke-ran");
    const finalChecks = [{ id: "S1", description: "Run S1 (a live smoke run the plan task names)", command: `touch ${marker}`, live: true }];
    changeUnit(repo, { tasks: readUnitRecord(repo).tasks.map((record) => ({ ...record, finalChecks })) });

    const ran = pb(repo, "final-check", "run");

    assert.equal(ran.code, 0, ran.stderr + ran.stdout);
    assert.deepEqual(JSON.parse(ran.stdout).ran.map(({ result }) => result), ["not run"]);
    assert.equal(existsSync(marker), false, "the live run was never started");
    assert.match(readFileSync(planFile(repo), "utf8"), /Open check from "Task A": Run S1/);
  });

  test("a check whose words are a smoke run is live, even when the scenarios gave it a command", () => {
    assert.equal(isLiveCheck({ description: "Smoke run S3 passes", command: "node smoke/run.mjs s3" }), true);
    assert.equal(isLiveCheck({ description: "The CLI prints its version", command: "node cli.mjs --version" }), false);
  });
});
