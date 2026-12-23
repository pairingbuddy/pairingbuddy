// pb unit rebase --onto <unit>: an open unit that finds mid-way it needs another unit's work moves onto that unit's branch,
// never duplicating the work. Its own commits are rebased onto the other branch's head, its record names the new base, and
// a conflict leaves the unit exactly as it was, with a doubt for the end review. In auto mode pb restacks itself when a
// doubt names another unit's built work, or the plan gains a Depends on line; outside auto mode it asks.
import "./isolated-tmpdir.mjs";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "./pb-in-process.mjs";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { addQuestions, answerAct } from "../../shared-node/questions.mjs";
import { env, makeRepo, pb, pbWithEnv, pushFromSecondClone } from "./cli-repo-fixture.mjs";
import { FAKE_PR_URL, installGhShim, viewsEnv } from "./gh-shim-fixture.mjs";
import { evalGate } from "./publish-fixture.mjs";
import { changeUnit, publishRun, withPlan } from "./publishable-unit-fixture.mjs";

const unitPath = (repo) => join(repo.dir, ".pairingbuddy", "run", "unit.json");
const readUnit = (repo) => JSON.parse(readFileSync(unitPath(repo), "utf8"));
const writeUnit = (repo, unit) => writeFileSync(unitPath(repo), `${JSON.stringify(unit, null, 2)}\n`);
const git = (repo, ...args) => execFileSync("git", args, { cwd: repo.dir, env: env(), encoding: "utf8" }).trim();
const outputOf = (result) => result.stderr + result.stdout;
const PLAN_PATH = ".pairingbuddy/plan.md";

const planText = ({ dependsOn = false } = {}) => [
  "# Plan", "", "## Tasks", "", "### Tracer 1: Data", "",
  "#### PR: First", "", `PR: ${FAKE_PR_URL}`, "", "- [x] **Task A**", "", "  Add the first part.", "",
  "#### PR: Second", "", ...(dependsOn ? ["Depends on: First", ""] : []), "- [ ] **Task B**", "", "  Build the second part.", "",
].join("\n");

const commitFile = (repo, file, content, message) => {
  writeFileSync(join(repo.dir, file), content);
  git(repo, "add", file);
  git(repo, "commit", "-q", "-m", message);
  return git(repo, "rev-parse", "HEAD");
};

// An open unit "Second" on main with one recorded commit of its own, and the plan's unit "First" built on first-branch,
// whose pull request is open. conflict: both write shared.txt, so the rebase cannot settle it.
function restackRepo({ conflict = false, dependsOn = false } = {}) {
  const repo = makeRepo({ openTask: false, remote: true });
  const opened = pb(repo, "unit", "open", "--type", "feat", "--slug", "second");
  assert.equal(opened.code, 0, outputOf(opened));
  const unit = readUnit(repo);
  git(repo, "checkout", "-q", "-b", "first-branch", "origin/main");
  const firstTip = commitFile(repo, conflict ? "shared.txt" : "first.txt", "first\n", "first");
  git(repo, "push", "-q", "origin", "first-branch");
  git(repo, "checkout", "-q", unit.branch);
  const own = commitFile(repo, conflict ? "shared.txt" : "second.txt", "second\n", "second");
  writeFileSync(join(repo.dir, PLAN_PATH), planText({ dependsOn }));
  const otherUnits = [{ unit: "First", built: true, files: ["first.txt"] }];
  writeUnit(repo, { ...unit, unit: "Second", plan: PLAN_PATH, commits: [own], under: [], otherUnits });
  const shim = installGhShim();
  const ghEnv = (views = {}) => shim.env(viewsEnv({ [FAKE_PR_URL]: { head: "first-branch", state: "OPEN" }, ...views }));
  return { repo, shim, ghEnv, firstTip, own, branch: unit.branch, baseSha: unit.baseSha };
}

const restack = (setup, extraEnv = {}) => pbWithEnv(setup.repo, { ...setup.ghEnv(), ...extraEnv }, "unit", "rebase", "--onto", "First");

describe("pb unit rebase --onto <unit>", () => {
  test("moves the unit's own commits onto the other unit's branch head and records the new base", () => {
    const setup = restackRepo();
    const { repo, firstTip, branch } = setup;

    const result = restack(setup);

    assert.equal(result.code, 0, outputOf(result));
    const out = JSON.parse(result.stdout);
    assert.equal(out.restacked, true, result.stdout);
    assert.equal(git(repo, "rev-parse", "HEAD^"), firstTip, "the unit's one commit sits right on First's head");
    assert.equal(git(repo, "rev-parse", "--abbrev-ref", "HEAD"), branch);
    assert.equal(git(repo, "show", "HEAD:second.txt"), "second");
    const record = readUnit(repo);
    assert.equal(record.base, "first-branch");
    assert.equal(record.baseSha, firstTip);
    assert.deepEqual(record.stackedOn, { unit: "First", pr: FAKE_PR_URL, branch: "first-branch" });
    assert.deepEqual(record.commits, [git(repo, "rev-parse", "HEAD")], "the recorded commit is remapped onto the rebased one");
    assert.deepEqual(record.under.map(({ unit }) => unit), ["First"]);
    assert.deepEqual(record.otherUnits.map(({ unit }) => unit), [], "First is under the unit now, not elsewhere");
    const decision = record.questions.find((q) => /First/.test(q.ambiguity) && /restack|moved/i.test(q.ambiguity));
    assert.ok(decision, JSON.stringify(record.questions));
    assert.equal(decision.answeredBy, "pb");
    assert.equal(setup.shim.calls().filter(({ argv }) => argv[0] === "pr" && argv[1] === "edit").length, 0, "no pull request to retarget");
  });

  test("a conflict aborts the rebase, leaves the unit exactly as it was, and records a doubt", () => {
    const setup = restackRepo({ conflict: true });
    const { repo, baseSha, own } = setup;
    const before = readUnit(repo);

    const result = restack(setup);

    assert.equal(result.code, 0, outputOf(result));
    const out = JSON.parse(result.stdout);
    assert.equal(out.restacked, false, result.stdout);
    assert.deepEqual(out.conflicts, ["shared.txt"]);
    assert.equal(git(repo, "rev-parse", "HEAD"), own, "HEAD is where it was");
    assert.equal(git(repo, "status", "--porcelain", "--untracked-files=no"), "", "nothing left half-done");
    assert.equal(existsSync(join(repo.dir, ".git", "rebase-merge")), false, "no rebase in progress");
    const record = readUnit(repo);
    assert.equal(record.base, before.base);
    assert.equal(record.baseSha, baseSha);
    assert.equal(record.stackedOn, undefined);
    assert.deepEqual(record.commits, [own]);
    const doubt = record.questions.find((q) => /First/.test(q.ambiguity) && /shared\.txt/.test(q.ambiguity));
    assert.ok(doubt, JSON.stringify(record.questions));
    assert.equal(doubt.answeredBy, "pb");
  });

  test("a dirty tree is refused and nothing is touched", () => {
    const setup = restackRepo();
    const { repo, own } = setup;
    writeFileSync(join(repo.dir, "wip.txt"), "wip\n");
    const before = readFileSync(unitPath(repo), "utf8");

    const result = restack(setup);

    assert.equal(result.code, 1, outputOf(result));
    assert.match(outputOf(result), /dirty/);
    assert.equal(git(repo, "rev-parse", "HEAD"), own);
    assert.equal(readFileSync(unitPath(repo), "utf8"), before);
  });

  test("a unit that is not a built unit of the plan is refused", () => {
    const setup = restackRepo();
    const result = pbWithEnv(setup.repo, setup.ghEnv(), "unit", "rebase", "--onto", "Nobody");

    assert.equal(result.code, 1, outputOf(result));
    assert.match(outputOf(result), /Nobody/);
  });

  test("a pushed unit branch is pushed with a lease on the sha pb read, and its pull request goes to the new base", () => {
    const setup = restackRepo();
    const { repo, branch, own } = setup;
    git(repo, "push", "-q", "origin", branch);
    const prUrl = "https://github.com/example/repo/pull/8";

    const result = pbWithEnv(repo, setup.ghEnv({ [branch]: { url: prUrl, head: branch, base: "main", state: "OPEN" } }), "unit", "rebase", "--onto", "First");

    assert.equal(result.code, 0, outputOf(result));
    const head = git(repo, "rev-parse", "HEAD");
    assert.notEqual(head, own);
    assert.equal(git(repo, "ls-remote", "origin", `refs/heads/${branch}`).split(/\s/)[0], head, "the remote unit branch is the rebased one");
    const edits = setup.shim.calls().filter(({ argv }) => argv[0] === "pr" && argv[1] === "edit");
    assert.equal(edits.length, 1, JSON.stringify(setup.shim.calls()));
    assert.ok(edits[0].argv.includes(prUrl));
    assert.equal(edits[0].argv[edits[0].argv.indexOf("--base") + 1], "first-branch");
  });

  test("once the lower unit's pull request merges, pb unit status moves the unit back onto the plan base", () => {
    const setup = restackRepo();
    const { repo } = setup;
    assert.equal(restack(setup).code, 0);
    const newMain = pushFromSecondClone(repo, "squash.txt");

    const status = pbWithEnv(repo, setup.ghEnv({ [FAKE_PR_URL]: { head: "first-branch", state: "MERGED" } }), "unit", "status");

    assert.equal(status.code, 0, outputOf(status));
    assert.equal(JSON.parse(status.stdout).unstack, true, status.stdout);
    const record = readUnit(repo);
    assert.equal(record.base, "main");
    assert.equal(record.stackedOn, undefined);
    assert.equal(git(repo, "merge-base", "--is-ancestor", newMain, "HEAD"), "");
  });
});

describe("pb unit rebase --onto a parked unit", () => {
  const plan = [
    "# Plan", "", "## Tasks", "", "### Tracer 1: Data", "",
    "#### PR: Export", "", "- [x] **Task A**", "", "  Add the export.", "",
    "#### PR: Import", "", "- [ ] **Task B**", "", "  Build the import.", "",
  ].join("\n");

  test("stacks on the parked unit's local branch, as pb unit open would", () => {
    const parkedUnit = publishRun({ approve: false });
    const { repo, branch: parkedBranch } = parkedUnit;
    withPlan(repo, plan);
    changeUnit(repo, { type: "chore" });
    assert.equal(evalGate(repo).result, "needs-human");
    assert.ok(JSON.parse(pb(repo, "unit", "park").stdout).parked);
    const opened = pb(repo, "unit", "open", "--type", "chore", "--slug", "import", "--plan", PLAN_PATH);
    assert.equal(opened.code, 0, outputOf(opened));
    assert.equal(JSON.parse(opened.stdout).base, "main", "opened on the base");
    const own = commitFile(repo, "import.txt", "import\n", "import");
    writeUnit(repo, { ...readUnit(repo), commits: [own] });
    const parkedTip = git(repo, "rev-parse", `refs/heads/${parkedBranch}`);

    const result = pb(repo, "unit", "rebase", "--onto", "Export");

    assert.equal(result.code, 0, outputOf(result));
    assert.equal(JSON.parse(result.stdout).restacked, true, result.stdout);
    assert.equal(git(repo, "rev-parse", "HEAD^"), parkedTip);
    const record = readUnit(repo);
    assert.equal(record.base, parkedBranch);
    assert.equal(record.stackedOn.unit, "Export");
    assert.equal(record.stackedOn.local, true);
  });
});

describe("pb restacks a unit itself when it needs another unit's work", () => {
  const doubt = "The task needs the export format First builds, which is not on this branch. Build it here too?";

  test("a doubt about a unit built on its own branch is answered with a restack onto it, carried out between tasks", () => {
    const unit = { unit: "Second", otherUnits: [{ unit: "First", built: true, files: ["first.txt"] }] };

    const question = addQuestions(unit, { gate: "session", task: "Task B", doubts: [{ step: "s", ambiguity: doubt }] }).questions.at(-1);

    assert.match(question.answer, /^Restack on First/);
    assert.deepEqual(answerAct(question), { answer: "Restack on First", does: "restack", onto: "First" });
    assert.equal(question.settled, undefined, "an act is settled at the next task boundary");
  });

  test("a doubt about a unit not built yet is never a restack", () => {
    const unit = { unit: "Second", otherUnits: [{ unit: "First", built: false, files: [] }] };

    const question = addQuestions(unit, { gate: "session", task: "Task B", doubts: [{ step: "s", ambiguity: doubt }] }).questions.at(-1);

    assert.equal(question.act, undefined);
    assert.match(question.answer, /not built yet/);
  });

  const raiseDoubt = (setup) => {
    const added = pb(setup.repo, "question", "add", "--text", doubt);
    assert.equal(added.code, 0, outputOf(added));
    return JSON.parse(added.stdout).n;
  };

  test("in auto mode, settling that answer restacks the unit", () => {
    const setup = restackRepo();
    const n = raiseDoubt(setup);

    const settled = pbWithEnv(setup.repo, { ...setup.ghEnv(), PAIRINGBUDDY_GATE_POLICY: "auto" }, "question", "settle", String(n), "--restack");

    assert.equal(settled.code, 0, outputOf(settled));
    const record = readUnit(setup.repo);
    assert.equal(record.base, "first-branch");
    assert.equal(record.questions[n - 1].settled, "restack");
    assert.equal(git(setup.repo, "rev-parse", "HEAD^"), setup.firstTip);
  });

  test("in auto mode, a restack pb cannot make is settled beside a doubt, never holding the plan", () => {
    const setup = restackRepo();
    const n = raiseDoubt(setup);

    const settled = pbWithEnv(setup.repo, { ...setup.ghEnv({ [FAKE_PR_URL]: { head: "first-branch", state: "MERGED" } }), PAIRINGBUDDY_GATE_POLICY: "auto" }, "question", "settle", String(n), "--restack");

    assert.equal(settled.code, 0, outputOf(settled));
    const record = readUnit(setup.repo);
    assert.equal(record.base, "main");
    assert.equal(record.questions[n - 1].settled, "keep");
    assert.ok(record.questions.some((q) => /could not move this unit onto First/.test(q.ambiguity) && /merged/.test(q.ambiguity)), JSON.stringify(record.questions));
    assert.equal(git(setup.repo, "rev-parse", "HEAD"), setup.own);
  });

  test("outside auto mode, pb asks the human instead of moving the unit", () => {
    const setup = restackRepo();
    const n = raiseDoubt(setup);

    const settled = pbWithEnv(setup.repo, { ...setup.ghEnv(), PAIRINGBUDDY_GATE_POLICY: "" }, "question", "settle", String(n), "--restack");

    assert.equal(settled.code, 0, outputOf(settled));
    assert.match(JSON.parse(settled.stdout).asks, /First/);
    const record = readUnit(setup.repo);
    assert.equal(record.base, "main", "the unit stays where it is");
    assert.equal(record.questions[n - 1].answer, undefined, "the question is open for the human");
    assert.equal(git(setup.repo, "rev-parse", "HEAD"), setup.own);
  });

  test("a Depends on line the plan gained after the unit opened becomes a restack to settle at pb plan next", () => {
    const setup = restackRepo({ dependsOn: true });

    const next = pbWithEnv(setup.repo, setup.ghEnv(), "plan", "next", PLAN_PATH);

    assert.equal(next.code, 0, outputOf(next));
    const out = JSON.parse(next.stdout);
    const restacking = (out.answered ?? []).find(({ settle }) => /--restack$/.test(settle ?? ""));
    assert.ok(restacking, next.stdout);
    assert.match(restacking.question, /Depends on/);
  });
});
