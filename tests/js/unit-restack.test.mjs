// pb unit rebase --onto <unit>: an open unit that finds mid-way it needs another unit's work moves onto that unit's branch,
// never duplicating the work. The other branch's head is merged into the unit, as pb takes a moved base in, so no commit of
// the unit's is rewritten and a branch that holds base merges moves too; its record names the new base, and a conflict is
// committed marked for the Mend, as a base merge's. The other unit answers to each of its names (shared-node/unit-names.mjs). pb restacks itself when a
// question declares a restack, or the plan gains a Depends on line. Only onto the unit the plan's Depends on line names.
import "./isolated-tmpdir.mjs";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "./pb-in-process.mjs";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { addQuestions } from "../../shared-node/questions.mjs";
import { restackAct } from "../../shared-node/stack.mjs";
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
// whose pull request is open. conflict: both write shared.txt, so the merge cannot settle it. baseMerge: main moves after
// Second's commit and pb takes it in by a merge before First's branch is cut from the moved main.
function restackRepo({ conflict = false, dependsOn = true, baseMerge = false } = {}) {
  const repo = makeRepo({ openTask: false, remote: true });
  const opened = pb(repo, "unit", "open", "--type", "feat", "--slug", "second");
  assert.equal(opened.code, 0, outputOf(opened));
  const unit = readUnit(repo);
  const own = commitFile(repo, conflict ? "shared.txt" : "second.txt", "second\n", "second");
  writeFileSync(join(repo.dir, PLAN_PATH), planText({ dependsOn }));
  writeUnit(repo, { ...unit, unit: "Second", plan: PLAN_PATH, commits: [own] });
  if (baseMerge) {
    pushFromSecondClone(repo, "moved.txt");
    const tookIn = pb(repo, "unit", "rebase");
    assert.equal(tookIn.code, 0, outputOf(tookIn));
    assert.notEqual(git(repo, "rev-list", "--merges", `${unit.baseSha}..HEAD`), "", "the moved base came in by a merge");
  }
  git(repo, "fetch", "-q", "origin");
  git(repo, "checkout", "-q", "-b", "first-branch", "origin/main");
  const firstTip = commitFile(repo, conflict ? "shared.txt" : "first.txt", "first\n", "first");
  git(repo, "push", "-q", "origin", "first-branch");
  git(repo, "checkout", "-q", unit.branch);
  const shim = installGhShim();
  const ghEnv = (views = {}) => shim.env(viewsEnv({ [FAKE_PR_URL]: { head: "first-branch", state: "OPEN" }, "first-branch": { head: "first-branch", state: "OPEN" }, ...views }));
  return { repo, shim, ghEnv, firstTip, own, branch: unit.branch, baseSha: unit.baseSha, head: git(repo, "rev-parse", "HEAD") };
}

// The files the unit's branch changes against the branch it now stands on: only its own work.
const ownDiff = (repo, base) => git(repo, "diff", "--name-only", `${base}..HEAD`).split("\n").filter(Boolean);

const restack = (setup, extraEnv = {}) => pbWithEnv(setup.repo, { ...setup.ghEnv(), ...extraEnv }, "unit", "rebase", "--onto", "First");

describe("pb unit rebase --onto <unit>", () => {
  test("merges the other unit's branch head into the unit and records the new base", () => {
    const setup = restackRepo();
    const { repo, firstTip, branch, own } = setup;

    const result = restack(setup);

    assert.equal(result.code, 0, outputOf(result));
    const out = JSON.parse(result.stdout);
    assert.equal(out.restacked, true, result.stdout);
    assert.equal(git(repo, "rev-parse", "HEAD^1"), own, "the unit's own commit is kept as it was");
    assert.equal(git(repo, "rev-parse", "HEAD^2"), firstTip, "First's head came in by a merge");
    assert.equal(git(repo, "rev-parse", "--abbrev-ref", "HEAD"), branch);
    assert.equal(git(repo, "show", "HEAD:second.txt"), "second");
    assert.deepEqual(ownDiff(repo, "first-branch"), ["second.txt"], "against First, the unit holds only its own work");
    const record = readUnit(repo);
    assert.equal(record.base, "first-branch");
    assert.equal(record.baseSha, firstTip);
    assert.deepEqual(record.stackedOn, { unit: "First", pr: FAKE_PR_URL, branch: "first-branch" });
    assert.deepEqual(record.commits, [own], "no recorded commit is rewritten");
    assert.deepEqual(record.baseMerges.map(({ sha }) => sha), [git(repo, "rev-parse", "HEAD")], "the merge is recorded as the unit's base merges are");
    const decision = record.questions.find((q) => /First/.test(q.ambiguity) && /restack|moved/i.test(q.ambiguity));
    assert.ok(decision, JSON.stringify(record.questions));
    assert.equal(decision.answeredBy, "pb");
    assert.equal(setup.shim.calls().filter(({ argv }) => argv[0] === "pr" && argv[1] === "edit").length, 0, "no pull request to retarget");
  });

  test("a conflict is committed marked for the Mend, as a base merge's, and the unit stands on the other branch", () => {
    const setup = restackRepo({ conflict: true });
    const { repo, own, firstTip, branch } = setup;
    git(repo, "push", "-q", "origin", branch);

    const result = restack(setup);

    assert.equal(result.code, 0, outputOf(result));
    const out = JSON.parse(result.stdout);
    assert.equal(out.restacked, true, result.stdout);
    assert.deepEqual(out.mend, ["shared.txt"]);
    assert.equal(git(repo, "rev-parse", "HEAD^1"), own);
    assert.equal(git(repo, "rev-parse", "HEAD^2"), firstTip);
    assert.match(readFileSync(join(repo.dir, "shared.txt"), "utf8"), /^<<<<<<< /m, "the conflict is left marked in its file");
    assert.equal(git(repo, "status", "--porcelain", "--untracked-files=no"), "", "the merge is committed, nothing half-done");
    assert.equal(git(repo, "ls-remote", "origin", `refs/heads/${branch}`).split(/\s/)[0], own, "a marked merge is never pushed");
    const record = readUnit(repo);
    assert.equal(record.base, "first-branch");
    assert.equal(record.baseSha, firstTip);
    assert.equal(record.stackedOn.unit, "First");
    assert.deepEqual(record.commits, [own]);
    assert.deepEqual(record.mergeConflicts.map(({ sha, files }) => ({ sha, files })), [{ sha: git(repo, "rev-parse", "HEAD"), files: ["shared.txt"] }]);
  });

  test("a branch that holds a base merge moves by a merge too, keeping its merges, and holds only its own work against the other branch", () => {
    const setup = restackRepo({ baseMerge: true });
    const { repo, firstTip, own, head } = setup;
    const merges = git(repo, "rev-list", "--merges", "HEAD").split("\n").filter(Boolean);

    const result = restack(setup);

    assert.equal(result.code, 0, outputOf(result));
    assert.equal(JSON.parse(result.stdout).restacked, true, result.stdout);
    assert.equal(git(repo, "rev-parse", "HEAD^1"), head, "the branch as it stood is the merge's first parent");
    assert.equal(git(repo, "rev-parse", "HEAD^2"), firstTip);
    assert.equal(git(repo, "merge-base", "--is-ancestor", own, "HEAD"), "", "the unit's commit is kept");
    for (const sha of merges) assert.equal(git(repo, "merge-base", "--is-ancestor", sha, "HEAD"), "", "no earlier merge is flattened");
    assert.deepEqual(ownDiff(repo, "first-branch"), ["second.txt"], "against First, the unit holds only its own work");
    const record = readUnit(repo);
    assert.equal(record.base, "first-branch");
    assert.equal(record.baseSha, firstTip);
    assert.deepEqual(record.commits, [own]);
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

  // Live: a restack onto another unit's follow-up merged that unit's branch in and recorded it as the base. A unit's base
  // is what the plan's Depends on line resolves to, and nothing else: a restack onto any other unit is refused.
  test("a unit the plan's Depends on line does not name is refused, and nothing is touched", () => {
    const setup = restackRepo({ dependsOn: false });
    const before = readFileSync(unitPath(setup.repo), "utf8");

    const result = restack(setup);

    assert.equal(result.code, 1, outputOf(result));
    assert.match(outputOf(result), /Depends on/);
    assert.equal(git(setup.repo, "rev-parse", "HEAD"), setup.own);
    assert.equal(readFileSync(unitPath(setup.repo), "utf8"), before);
  });

  test("a restack answer onto a unit the plan does not declare is never carried out when settled", () => {
    const setup = restackRepo({ dependsOn: false });
    const act = restackAct("First");
    const unit = addQuestions(readUnit(setup.repo), { gate: "session", task: "Task B", doubts: [{ step: "s", ambiguity: "A stored answer?", options: [act.answer, "Leave it"], act }] });
    writeUnit(setup.repo, unit);

    const settled = pbWithEnv(setup.repo, { ...setup.ghEnv(), PAIRINGBUDDY_GATE_POLICY: "auto" }, "question", "settle", String(unit.questions.length), "--restack");

    assert.equal(settled.code, 0, outputOf(settled));
    assert.equal(readUnit(setup.repo).base, "main");
    assert.equal(readUnit(setup.repo).stackedOn, undefined);
    assert.equal(git(setup.repo, "rev-parse", "HEAD"), setup.own);
  });

  test("a unit that is not a built unit of the plan is refused", () => {
    const setup = restackRepo();
    const result = pbWithEnv(setup.repo, setup.ghEnv(), "unit", "rebase", "--onto", "Nobody");

    assert.equal(result.code, 1, outputOf(result));
    assert.match(outputOf(result), /Nobody/);
  });

  test("a pushed unit branch is pushed again with the merge, never forced, and its pull request goes to the new base", () => {
    const setup = restackRepo();
    const { repo, branch, own } = setup;
    git(repo, "push", "-q", "origin", branch);
    const prUrl = "https://github.com/example/repo/pull/8";

    const result = pbWithEnv(repo, setup.ghEnv({ [branch]: { url: prUrl, head: branch, base: "main", state: "OPEN" } }), "unit", "rebase", "--onto", "First");

    assert.equal(result.code, 0, outputOf(result));
    const head = git(repo, "rev-parse", "HEAD");
    assert.equal(git(repo, "rev-parse", "HEAD^1"), own, "the pushed commit is kept, so the push is a fast-forward");
    assert.equal(git(repo, "ls-remote", "origin", `refs/heads/${branch}`).split(/\s/)[0], head, "the remote unit branch holds the merge");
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

describe("pb unit rebase --onto a published unit, by any of its names", () => {
  for (const [name, what] of [
    ["First", "its plan title"],
    ["001-first", "the parked id it had before it was published"],
    ["first-branch", "its branch"],
    [FAKE_PR_URL, "its pull request URL"],
    ["#7", "its pull request number"],
  ]) {
    test(`resolves ${what}`, () => {
      const setup = restackRepo();

      const result = pbWithEnv(setup.repo, setup.ghEnv(), "unit", "rebase", "--onto", name);

      assert.equal(result.code, 0, outputOf(result));
      assert.equal(JSON.parse(result.stdout).restacked, true, result.stdout);
      assert.equal(readUnit(setup.repo).stackedOn.unit, "First");
      assert.equal(git(setup.repo, "rev-parse", "HEAD^2"), setup.firstTip);
    });
  }

  test("a branch the drafts record names the unit with no gh lookup of the name", () => {
    const setup = restackRepo();
    const drafts = join(setup.repo.dir, ".pairingbuddy", "run", "drafts.json");
    writeFileSync(drafts, `${JSON.stringify({ drafts: [{ unit: "First", url: FAKE_PR_URL, branch: "first-branch" }] })}\n`);

    const result = pbWithEnv(setup.repo, setup.shim.env(viewsEnv({ [FAKE_PR_URL]: { head: "first-branch", state: "OPEN" } })), "unit", "rebase", "--onto", "first-branch");

    assert.equal(result.code, 0, outputOf(result));
    assert.equal(readUnit(setup.repo).stackedOn.unit, "First");
  });
});

describe("pb unit rebase --onto a parked unit", () => {
  const plan = [
    "# Plan", "", "## Tasks", "", "### Tracer 1: Data", "",
    "#### PR: Export", "", "- [x] **Task A**", "", "  Add the export.", "",
    "#### PR: Import", "", "- [ ] **Task B**", "", "  Build the import.", "",
  ].join("\n");

  // A parked unit "Export" and an open unit "Import" on main with one commit of its own.
  function parkedSetup() {
    const parkedUnit = publishRun({ approve: false });
    const { repo, branch: parkedBranch } = parkedUnit;
    withPlan(repo, plan);
    changeUnit(repo, { type: "chore" });
    assert.equal(evalGate(repo).result, "needs-human");
    const parkedId = JSON.parse(pb(repo, "unit", "park").stdout).parked;
    assert.ok(parkedId);
    const opened = pb(repo, "unit", "open", "--type", "chore", "--slug", "import", "--plan", PLAN_PATH);
    assert.equal(opened.code, 0, outputOf(opened));
    assert.equal(JSON.parse(opened.stdout).base, "main", "opened on the base");
    writeFileSync(join(repo.dir, PLAN_PATH), plan.replace("#### PR: Import\n", "#### PR: Import\n\nDepends on: Export\n"));
    const own = commitFile(repo, "import.txt", "import\n", "import");
    writeUnit(repo, { ...readUnit(repo), commits: [own] });
    return { repo, parkedBranch, parkedId, parkedTip: git(repo, "rev-parse", `refs/heads/${parkedBranch}`) };
  }

  for (const [nameOf, what] of [[() => "Export", "its plan title"], [({ parkedId }) => parkedId, "its parked id"], [({ parkedBranch }) => parkedBranch, "its branch"]]) {
    test(`stacks on the parked unit's local branch, as pb unit open would, named by ${what}`, () => {
      const setup = parkedSetup();
      const { repo, parkedBranch, parkedTip } = setup;

      const result = pb(repo, "unit", "rebase", "--onto", nameOf(setup));

      assert.equal(result.code, 0, outputOf(result));
      assert.equal(JSON.parse(result.stdout).restacked, true, result.stdout);
      assert.equal(git(repo, "rev-parse", "HEAD^2"), parkedTip);
      const record = readUnit(repo);
      assert.equal(record.base, parkedBranch);
      assert.equal(record.stackedOn.unit, "Export");
      assert.equal(record.stackedOn.local, true);
    });
  }

  test("pb unit switch takes the parked unit up by its plan title or its branch, as by its id", () => {
    const { repo, parkedBranch } = parkedSetup();

    const switched = pb(repo, "unit", "switch", parkedBranch);

    assert.equal(switched.code, 0, outputOf(switched));
    assert.equal(git(repo, "rev-parse", "--abbrev-ref", "HEAD"), parkedBranch);
    const back = pb(repo, "unit", "switch", "Import");
    assert.equal(back.code, 0, outputOf(back));
    assert.equal(readUnit(repo).unit, "Import");
  });

  test("pb human parked answers the parked unit named by its plan title", () => {
    const { repo } = parkedSetup();

    const answered = pb(repo, "human", "parked", "Export", "rework", "split the export");

    assert.equal(answered.code, 0, outputOf(answered));
    assert.equal(JSON.parse(answered.stdout).unit, "Export");
  });

  test("pb human parked never takes the parked unit up: the open unit and the checkout stay as they were", () => {
    const { repo, parkedId } = parkedSetup();
    const branch = git(repo, "rev-parse", "--abbrev-ref", "HEAD");

    const answered = pb(repo, "human", "parked", parkedId, "rework", "split the export");

    assert.equal(answered.code, 0, outputOf(answered));
    assert.equal(readUnit(repo).unit, "Import");
    assert.equal(git(repo, "rev-parse", "--abbrev-ref", "HEAD"), branch);
    assert.ok(existsSync(join(repo.dir, ".pairingbuddy", "parked", parkedId, "parked.json")), "it stays parked");
  });

  test("with no unit open, pb unit rebase --onto takes no parked unit up: it is refused and both stay parked", () => {
    const { repo, parkedId } = parkedSetup();
    const importId = JSON.parse(pb(repo, "unit", "park").stdout).parked;
    const head = git(repo, "rev-parse", "HEAD");

    const result = pb(repo, "unit", "rebase", "--onto", "Export");

    assert.notEqual(result.code, 0, outputOf(result));
    assert.equal(existsSync(unitPath(repo)), false, "no unit was taken up");
    for (const id of [parkedId, importId]) assert.ok(existsSync(join(repo.dir, ".pairingbuddy", "parked", id, "parked.json")), `${id} stays parked`);
    assert.equal(git(repo, "rev-parse", "HEAD"), head);
  });
});

describe("pb restacks a unit itself when it needs another unit's work", () => {
  const doubt = "The task needs the export format First builds, which is not on this branch. Build it here too?";

  const raiseDoubt = (setup) => {
    const act = restackAct("First");
    const unit = addQuestions(readUnit(setup.repo), { gate: "session", task: "Task B", doubts: [{ step: "s", ambiguity: doubt, options: [act.answer, "Build it here"], act }] });
    writeUnit(setup.repo, unit);
    return unit.questions.length;
  };

  test("in auto mode, settling that answer restacks the unit", () => {
    const setup = restackRepo();
    const n = raiseDoubt(setup);

    const settled = pbWithEnv(setup.repo, { ...setup.ghEnv(), PAIRINGBUDDY_GATE_POLICY: "auto" }, "question", "settle", String(n), "--restack");

    assert.equal(settled.code, 0, outputOf(settled));
    const record = readUnit(setup.repo);
    assert.equal(record.base, "first-branch");
    assert.equal(record.questions[n - 1].settled, "restack");
    assert.equal(git(setup.repo, "rev-parse", "HEAD^2"), setup.firstTip);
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

  test("outside auto mode too, pb's restack onto the unit the plan declares is carried out: the plan is the declaration", () => {
    const setup = restackRepo();
    const n = raiseDoubt(setup);

    const settled = pbWithEnv(setup.repo, { ...setup.ghEnv(), PAIRINGBUDDY_GATE_POLICY: "" }, "question", "settle", String(n), "--restack");

    assert.equal(settled.code, 0, outputOf(settled));
    assert.equal(readUnit(setup.repo).base, "first-branch");
    assert.equal(git(setup.repo, "rev-parse", "HEAD^2"), setup.firstTip);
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
