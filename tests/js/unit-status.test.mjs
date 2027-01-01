// pb unit status, CLI side, run in temp repos with a bare origin and the gh shim. The CLI never rebases or pushes.
// Titles are the test case ids from .pairingbuddy/scenarios.json. Each describe is one scenario.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "./pb-in-process.mjs";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { env, makeRepo, pb, pbWithEnv, pushFromSecondClone, rebasedUnitRepo } from "./cli-repo-fixture.mjs";
import { FAKE_PR_URL, installGhShim, viewsEnv } from "./gh-shim-fixture.mjs";
import { pbJson } from "./pb-json.mjs";
import { withoutPaths } from "./path-words.mjs";

const REMOTE_REPO = { openTask: false, remote: true };
const unitPath = (repo) => join(repo.dir, ".pairingbuddy", "run", "unit.json");

const outputOf = (result) => result.stderr + result.stdout;
const gitIn = (dir, ...args) => execFileSync("git", args, { cwd: dir, env: env(), encoding: "utf8" }).trim();
const git = (repo, ...args) => gitIn(repo.dir, ...args);

// The deliberate refusal: exit 1 with the expected message, not the catch-all, and unit.json untouched.
function assertDeliberateRefusal(result, pattern, message, repo, unitBefore) {
  const output = outputOf(result);
  assert.equal(result.code, 1, `pb unit status refuses with the deliberate refusal exit code: ${output}`);
  assert.doesNotMatch(output, /unexpected failure/i, "the refusal is deliberate, not the catch-all");
  assert.match(output, pattern, message);
  assert.equal(readFileSync(unitPath(repo), "utf8"), unitBefore, "unit.json is unchanged");
}

// A repo with a bare origin and an open feat/x unit, plus the origin tip the unit was opened on.
function openUnitRepo() {
  const repo = makeRepo(REMOTE_REPO);
  const opened = pb(repo, "unit", "open", "--type", "feat", "--slug", "x");
  assert.equal(opened.code, 0, `unit open: ${outputOf(opened)}`);
  return { repo, originTip: git(repo, "rev-parse", "origin/main") };
}

// A unit stacked on First: its branch sits on origin/first-branch (the old base), whose PR the gh shim reports as MERGED,
// and origin/main has since moved by one commit (the squash of First). Returns the shim, the old base and the new main tip.
function stackedMergedRepo() {
  const { repo } = openUnitRepo();
  const unit = JSON.parse(readFileSync(unitPath(repo), "utf8"));
  git(repo, "checkout", "-q", "-b", "first-branch");
  writeFileSync(join(repo.dir, "first.txt"), "first\n");
  git(repo, "add", "first.txt");
  git(repo, "commit", "-q", "-m", "first");
  git(repo, "push", "-q", "origin", "first-branch");
  const oldBase = git(repo, "rev-parse", "HEAD");
  git(repo, "checkout", "-q", "-B", unit.branch, "origin/first-branch");
  writeFileSync(join(repo.dir, "second.txt"), "second\n");
  git(repo, "add", "second.txt");
  git(repo, "commit", "-q", "-m", "second");
  const stacked = { ...unit, base: "first-branch", baseSha: oldBase, stackedOn: { unit: "First", pr: FAKE_PR_URL, branch: "first-branch" } };
  writeFileSync(unitPath(repo), `${JSON.stringify(stacked, null, 2)}\n`);
  const newMain = pushFromSecondClone(repo, "squash.txt");
  const shim = installGhShim();
  const ghEnv = shim.env(viewsEnv({ [FAKE_PR_URL]: { head: "first-branch", state: "MERGED" } }));
  return { repo, shim, ghEnv, oldBase, newMain, branch: unit.branch };
}
const removeAll = (repo, shim) => {
  for (const dir of [repo.dir, repo.remoteDir, shim.dir]) rmSync(dir, { recursive: true, force: true });
};
const statusWith = (repo, ghEnv) => pbWithEnv(repo, ghEnv, "unit", "status");

// The status rule itself (current, moved, reconciled, a stacked dependency's states, a base gone) is unitStatus's, tested
// with no repo in unit-status-rule.test.mjs. Here pb gathers it from git and gh, and writes unit.json.
describe("pb-unit-status-cli", () => {
  test("cli-refuses-when-no-unit-open", () => {
    const repo = makeRepo(REMOTE_REPO);
    assert.equal(existsSync(unitPath(repo)), false, "no unit.json exists");

    const result = pb(repo, "unit", "status");

    const output = outputOf(result);
    assert.equal(result.code, 1, `pb unit status refuses with the deliberate refusal exit code: ${output}`);
    assert.doesNotMatch(withoutPaths(output), /unexpected failure|unknown|usage/i, "the refusal is deliberate, not the catch-all or an unknown command");
    assert.match(output, /no unit is open/i, "the refusal says no unit is open");
  });
  test("cli-current-adopts-human-commit", () => {
    const { repo, originTip } = openUnitRepo();
    writeFileSync(join(repo.dir, "by-hand.txt"), "by hand\n");
    git(repo, "add", "by-hand.txt");
    git(repo, "commit", "-q", "-m", "a human commit between runs");
    const byHand = git(repo, "rev-parse", "HEAD");

    const result = pb(repo, "unit", "status");

    assert.equal(result.code, 0, `pb unit status exits 0: ${outputOf(result)}`);
    assert.deepEqual(pbJson(result.stdout), { ok: true, status: "current", base: "main", baseSha: originTip, adopted: [byHand] }, "the JSON reports current and the adopted commit");
    const unit = JSON.parse(readFileSync(unitPath(repo), "utf8"));
    assert.deepEqual(unit.commits, [byHand], "the commit joins the unit's commits");
    assert.deepEqual(unit.humanCommits, [byHand], "the unit marks it as a human commit");
  });
  test("cli-refuses-when-fetch-fails", () => {
    const { repo } = openUnitRepo();
    const unitBefore = readFileSync(unitPath(repo), "utf8");
    git(repo, "remote", "set-url", "origin", join(repo.dir, "no-such-remote"));

    const result = pb(repo, "unit", "status");

    assertDeliberateRefusal(result, /git fetch failed/i, "the refusal says git fetch failed", repo, unitBefore);
    assert.match(outputOf(result), /Nothing was touched: (?:fatal: )?[^\n]*(does not appear to be a git repository|No such file|not found)/i, "the refusal carries git's own stderr after the nothing-touched line");
  });
  test("cli-refuses-deliberately-when-base-gone", () => {
    const { repo } = openUnitRepo();
    const unitBefore = readFileSync(unitPath(repo), "utf8");
    git(repo, "checkout", "-q", "-b", "other");
    gitIn(repo.remoteDir, "branch", "-q", "-D", "main");
    git(repo, "remote", "prune", "origin");

    const result = pb(repo, "unit", "status");

    assertDeliberateRefusal(result, /gone from the remote/i, "the refusal says the base is gone from the remote", repo, unitBefore);
  });
  test("cli-moved-merges-itself", () => {
    const { repo } = openUnitRepo();
    const unitBranch = JSON.parse(readFileSync(unitPath(repo), "utf8")).branch;
    writeFileSync(join(repo.dir, "mine.txt"), "mine\n");
    git(repo, "add", "mine.txt");
    git(repo, "commit", "-q", "-m", "unit work");
    const newSha = pushFromSecondClone(repo, "newer.txt");
    const originRefs = () => gitIn(repo.remoteDir, "for-each-ref");
    const before = { branches: git(repo, "branch", "--list"), origin: originRefs() };

    const work = git(repo, "rev-parse", "HEAD");

    const result = pb(repo, "unit", "status");

    assert.equal(result.code, 0, `pb unit status takes the moved base in by itself, no human step: ${outputOf(result)}`);
    assert.equal(git(repo, "branch", "--list"), before.branches, "the local branch list is unchanged");
    assert.equal(originRefs(), before.origin, "every ref on the bare origin is unchanged: the take-in pushes nothing");
    const { status, baseSha } = pbJson(result.stdout);
    assert.deepEqual({ status, baseSha }, { status: "reconciled", baseSha: newSha }, "the JSON reports reconciled onto the new base tip");
    assert.deepEqual(git(repo, "log", "-1", "--format=%P", unitBranch).split(" "), [work, newSha], "the unit's own commit is kept as it is and the new base tip merged in");
    assert.equal(git(repo, "rev-parse", "--abbrev-ref", "HEAD"), unitBranch, "HEAD is still on the unit branch");
    assert.equal(JSON.parse(readFileSync(unitPath(repo), "utf8")).baseSha, newSha, "unit.json records the new base");
  });
  test("cli-moved-with-dirty-tree-refuses-with-recipe-and-writes-nothing", () => {
    const { repo, originTip: oldSha } = openUnitRepo();
    const unitBefore = readFileSync(unitPath(repo), "utf8");
    const unitBranch = JSON.parse(unitBefore).branch;
    const newSha = pushFromSecondClone(repo, "newer.txt");
    writeFileSync(join(repo.dir, "work-in-progress.txt"), "wip\n");

    const result = pb(repo, "unit", "status");

    assertDeliberateRefusal(result, /moved/i, "the refusal says the base moved", repo, unitBefore);
    const output = outputOf(result);
    assert.ok(output.includes(oldSha), `the refusal names the old SHA ${oldSha}: ${output}`);
    assert.ok(output.includes(newSha), `the refusal names the new SHA ${newSha}: ${output}`);
    assert.ok(output.split("\n").some((line) => line.trim() === `git rebase --onto origin/main ${oldSha} ${unitBranch}`), `the output has the rebase recipe line: ${output}`);
  });
  test("cli-reconciled-updates-unit-json", () => {
    const { repo, originTip: oldSha } = openUnitRepo();
    const unitBefore = JSON.parse(readFileSync(unitPath(repo), "utf8"));
    const newSha = pushFromSecondClone(repo, "newer.txt");
    git(repo, "fetch", "-q", "origin");
    git(repo, "rebase", "--onto", "origin/main", oldSha, unitBefore.branch);

    const result = pb(repo, "unit", "status");

    assert.equal(result.code, 0, `pb unit status exits 0 once the unit is rebased: ${outputOf(result)}`);
    const { ok, status, base, baseSha, unstack } = pbJson(result.stdout);
    assert.deepEqual({ ok, status, base, baseSha, unstack }, { ok: true, status: "reconciled", base: "main", baseSha: newSha, unstack: false }, "the JSON reports reconciled with the base and its new tip, without unstacking");
    assert.deepEqual(JSON.parse(readFileSync(unitPath(repo), "utf8")), { ...unitBefore, baseSha: newSha }, "unit.json has the new baseSha and nothing else changed");
  });
  test("cli-stacked-dependency-merged-path", (t) => {
    const { repo, shim, ghEnv, oldBase, newMain, branch } = stackedMergedRepo();
    t.after(() => removeAll(repo, shim));
    const unitBefore = readFileSync(unitPath(repo), "utf8");
    const wip = join(repo.dir, "work-in-progress.txt");
    writeFileSync(wip, "wip\n");

    const refused = statusWith(repo, ghEnv);

    assertDeliberateRefusal(refused, /First's PR merged/i, "the refusal says First's PR merged", repo, unitBefore);
    assert.ok(outputOf(refused).split("\n").some((line) => line.trim() === "git merge --no-edit origin/main"), `the output has the merge recipe line, as the branch has commits of its own: ${outputOf(refused)}`);
    const views = shim.prViews();
    assert.equal(views.length, 1, "gh pr view ran exactly once");
    assert.equal(views[0].argv.at(-1), FAKE_PR_URL, "the one view names the dependency PR url");
    assert.equal(views[0].argv.at(-2), "--", "the url follows a -- separator");

    rmSync(wip);
    git(repo, "rebase", "--onto", "origin/main", oldBase, branch);
    const reconciled = statusWith(repo, ghEnv);

    assert.equal(reconciled.code, 0, `pb unit status exits 0 once the unit is rebased: ${outputOf(reconciled)}`);
    assert.equal(pbJson(reconciled.stdout).status, "reconciled", "the JSON reports reconciled");
    assert.equal(pbJson(reconciled.stdout).unstack, true, "the JSON reports the unit was unstacked");
    const { stackedOn, ...unstackedBefore } = JSON.parse(unitBefore);
    assert.deepEqual(JSON.parse(readFileSync(unitPath(repo), "utf8")), { ...unstackedBefore, base: "main", baseSha: newMain }, "unit.json is on main at the new tip, without stackedOn, and nothing else changed");
  });
  test("cli-refuses-when-gh-fails-for-stacked-unit", (t) => {
    const { repo, shim, ghEnv } = stackedMergedRepo();
    t.after(() => removeAll(repo, shim));
    const unitBefore = readFileSync(unitPath(repo), "utf8");

    const result = statusWith(repo, { ...ghEnv, GH_SHIM_FAIL: "pr view" });

    assertDeliberateRefusal(result, /dependency PR could not be checked/i, "the refusal says the dependency PR could not be checked", repo, unitBefore);
    assert.match(outputOf(result), /Nothing was changed but the fetch/, "the refusal says only the fetch ran");
    assert.doesNotMatch(outputOf(result), /cannot open/i, "the unit is already open, so the refusal does not say it cannot open");
    const views = shim.prViews();
    assert.equal(views.length, 1, "gh pr view was tried once");
    assert.equal(views[0].argv.at(-1), FAKE_PR_URL, "the one view names the dependency PR url");
  });
  test("cli-refuses-when-unstacked-base-unknown", (t) => {
    // The merged dependency drops the stack, so the unit falls back to the default base, which is unknown without origin/HEAD.
    const { repo, shim, ghEnv } = stackedMergedRepo();
    t.after(() => removeAll(repo, shim));
    git(repo, "remote", "set-head", "origin", "-d");
    git(repo, "config", "remote.origin.followRemoteHEAD", "never");
    const unitBefore = readFileSync(unitPath(repo), "utf8");

    const result = statusWith(repo, ghEnv);

    assertDeliberateRefusal(result, /base branch cannot be told/i, "the refusal says the base branch cannot be told", repo, unitBefore);
    assert.ok(!outputOf(result).split("\n").some((line) => line.trim().startsWith("git rebase --onto")), "no rebase recipe is printed");
  });
  test("cli-refuses-when-explicit-unstacked-base-gone-from-remote", (t) => {
    const { repo, shim, ghEnv } = stackedMergedRepo();
    t.after(() => removeAll(repo, shim));
    const configPath = join(repo.dir, ".pairingbuddy", "git-config.json");
    writeFileSync(configPath, JSON.stringify({ pr: { base_branch: "no-such-base" } }));
    const unitBefore = readFileSync(unitPath(repo), "utf8");

    const result = statusWith(repo, ghEnv);

    assertDeliberateRefusal(result, /is gone from the remote/i, "the refusal says the configured base is gone from the remote", repo, unitBefore);
    assert.ok(!outputOf(result).split("\n").some((line) => line.trim().startsWith("git rebase --onto")), "no rebase recipe is printed");
  });
  test("cli-open-dependency-reconciles-when-head-already-has-the-moved-tip", (t) => {
    const { repo, shim, ghEnv, branch } = stackedMergedRepo();
    t.after(() => removeAll(repo, shim));
    const openEnv = shim.env(viewsEnv({ [FAKE_PR_URL]: { head: "first-branch", state: "OPEN" } }));
    const unitBefore = JSON.parse(readFileSync(unitPath(repo), "utf8"));
    git(repo, "checkout", "-q", "first-branch");
    writeFileSync(join(repo.dir, "first-more.txt"), "more\n");
    git(repo, "add", "first-more.txt");
    git(repo, "commit", "-q", "-m", "first more");
    git(repo, "push", "-q", "origin", "first-branch");
    const newTip = git(repo, "rev-parse", "HEAD");
    git(repo, "checkout", "-q", branch);
    git(repo, "rebase", "-q", "--onto", "first-branch", unitBefore.baseSha, branch);

    const result = statusWith(repo, openEnv);

    assert.equal(result.code, 0, `pb unit status exits 0 once the unit is rebased: ${outputOf(result)}`);
    assert.equal(pbJson(result.stdout).status, "reconciled", "the JSON reports reconciled");
    const after = JSON.parse(readFileSync(unitPath(repo), "utf8"));
    assert.deepEqual(after.stackedOn, unitBefore.stackedOn, "the unit stays stacked");
    assert.equal(after.baseSha, newTip, "baseSha is the new dependency tip");
  });
});

// The unit.json `pb unit status` is expected to write after reconciling a rebased unit: the new base tip, the rebased commits,
// each task's head sha remapped (the first task now starts at the new main tip, the second ends at the new second commit)
// and the rebase suite; nothing else changes.
function expectedReconciledUnit({ unitBefore, newMain, newFirst, newSecond }, rebaseSuite) {
  const newHeads = [newMain, newSecond];
  return {
    ...unitBefore,
    baseSha: newMain,
    commits: [newFirst, newSecond],
    tasks: unitBefore.tasks.map((task, i) => ({ ...task, headSha: newHeads[i] })),
    rebaseSuite,
  };
}

// Scenario: unit-status-rebase-cli. CLI wiring only, in temp repos from cli-repo-fixture (fake.mjs chooses pass/fail).
describe("unit-status-rebase-cli", () => {
  test("reconciled-remaps-and-records-suite", () => {
    const fixture = rebasedUnitRepo();
    const { repo, unitFile, newSecond } = fixture;

    const result = pb(repo, "unit", "status");

    assert.equal(result.code, 0, `pb unit status exits 0 after a clean rebase: ${outputOf(result)}`);
    const rebaseSuite = { passed: true, head: newSecond };
    assert.deepEqual(pbJson(result.stdout).rebaseSuite, rebaseSuite, "the OK JSON includes the rebase suite at the new HEAD");
    const unit = JSON.parse(readFileSync(unitFile, "utf8"));
    assert.deepEqual(unit, expectedReconciledUnit(fixture, rebaseSuite), "unit.json records the new base tip, the rebased commits, remapped task head shas and the rebase suite at the new HEAD, and nothing else changed");
  });

  test("reconciled-failing-suite-recorded-and-refuses", () => {
    const fixture = rebasedUnitRepo({ suiteExitCode: 1 });
    const { repo, unitFile, newSecond } = fixture;

    const result = pb(repo, "unit", "status");

    const output = outputOf(result);
    assert.equal(result.code, 1, `pb unit status refuses with the deliberate refusal exit code: ${output}`);
    assert.doesNotMatch(output, /unexpected failure/i, "the refusal is deliberate, not the catch-all");
    assert.match(output, /full suite/i, "the refusal names the full suite");
    assert.match(output, /exit(ed)?( code)?\D{0,5}1\b/i, "the refusal names the suite's exit code 1");
    assert.match(output, /publish/i, "the refusal says publish refuses until a full suite passes");
    assert.ok(output.includes(newSecond.slice(0, 7)), `the refusal names the new HEAD ${newSecond}: ${output}`);
    const written = JSON.parse(readFileSync(unitFile, "utf8"));
    const { failing, ...suite } = written.rebaseSuite;
    assert.deepEqual({ ...written, rebaseSuite: suite }, expectedReconciledUnit(fixture, { passed: false, head: newSecond }), "unit.json records the new base, the rebased commits and the failed rebase suite at the new HEAD");
    assert.deepEqual(failing.map(({ runner, exitCode, timedOut }) => ({ runner, exitCode, timedOut })), [{ runner: "fake", exitCode: 1, timedOut: false }], "the failed suite keeps its failing run");
  });

  test("reconciled-adopts-human-commit", () => {
    const fixture = rebasedUnitRepo();
    const { repo, unitFile } = fixture;
    writeFileSync(join(repo.dir, "extra.txt"), "extra\n");
    git(repo, "add", "extra.txt");
    git(repo, "commit", "-q", "-m", "a human commit outside the unit record");
    const extra = git(repo, "rev-parse", "HEAD");

    const result = pb(repo, "unit", "status");

    assert.equal(result.code, 0, `pb unit status adopts a commit a human made between runs instead of refusing: ${outputOf(result)}`);
    assert.deepEqual(pbJson(result.stdout).adopted, [extra], "the OK JSON names the adopted commit");
    const unit = JSON.parse(readFileSync(unitFile, "utf8"));
    assert.deepEqual(unit.commits, [fixture.newFirst, fixture.newSecond, extra], "the adopted commit joins the unit's commits after the remapped ones");
    assert.deepEqual(unit.humanCommits, [extra], "the unit marks it as a human commit");
  });

  test("reconciled-no-tasks-skips-suite", () => {
    const { repo, unitFile, unitBefore, newMain } = rebasedUnitRepo({ suiteExitCode: 1 });
    const noTasks = { ...unitBefore, tasks: [], commits: [] };
    writeFileSync(unitFile, `${JSON.stringify(noTasks, null, 2)}\n`);

    const result = pb(repo, "unit", "status");

    assert.equal(result.code, 0, `pb unit status exits 0 for a rebased unit with no tasks, so no failing suite ran: ${outputOf(result)}`);
    assert.equal("rebaseSuite" in pbJson(result.stdout), false, "the OK JSON has no rebaseSuite");
    assert.deepEqual(JSON.parse(readFileSync(unitFile, "utf8")), { ...noTasks, baseSha: newMain }, "unit.json has only the new baseSha changed, with no rebaseSuite");
  });

  test("reconciled-accepts-a-merge-of-the-base", () => {
    const { repo, unitFile, oldFirst, oldSecond, newMain } = rebasedUnitRepo({ reconcile: "merge" });
    const mergeSha = git(repo, "rev-parse", "HEAD");

    const result = pb(repo, "unit", "status");

    assert.equal(result.code, 0, `a merge of the base is accepted: ${outputOf(result)}`);
    const unit = JSON.parse(readFileSync(unitFile, "utf8"));
    assert.deepEqual({ baseSha: unit.baseSha, commits: unit.commits, humanCommits: unit.humanCommits }, { baseSha: newMain, commits: [oldFirst, oldSecond, mergeSha], humanCommits: [mergeSha] }, "the recorded commits stay and the merge joins them");
    assert.deepEqual(unit.baseMerges, [{ sha: mergeSha, resolved: [] }], "a clean merge is recorded with nothing resolved by hand");
    assert.equal(unit.rebaseSuite.passed, true, "the full suite ran at the merged HEAD");
  });

  test("reconciled-remaps-a-commit-with-a-large-diff", () => {
    const fixture = rebasedUnitRepo({ secondFileContent: "x".repeat(2 * 1024 * 1024) });
    const { repo, unitFile, newFirst, newSecond } = fixture;

    const result = pb(repo, "unit", "status");

    assert.equal(result.code, 0, `pb unit status exits 0 for a recorded commit with a 2 MB diff: ${outputOf(result).slice(0, 500)}`);
    assert.deepEqual(JSON.parse(readFileSync(unitFile, "utf8")).commits, [newFirst, newSecond], "unit.json records the rebased commits");
  });
});

// A moved base, a unit branch with one commit of its own, and the new origin tip.
function movedUnitRepo() {
  const { repo, originTip: oldSha } = openUnitRepo();
  const branch = JSON.parse(readFileSync(unitPath(repo), "utf8")).branch;
  writeFileSync(join(repo.dir, "own.txt"), "own\n");
  git(repo, "add", "own.txt");
  git(repo, "commit", "-q", "-m", "own");
  const newSha = pushFromSecondClone(repo, "newer.txt");
  return { repo, oldSha, newSha, branch };
}

describe("pb-unit-rebase", () => {
  // A conflict is no stop (2026-12-12): pb merges the base in with the conflicts left marked, records them, and the
  // unit's next task resolves them through the normal task path. Nothing is pushed, and publish refuses while any is left.
  for (const verb of ["rebase", "status"]) {
    test(`unit ${verb}: a conflict is merged in with its conflicts marked and recorded for a task to resolve`, () => {
      const { repo } = openUnitRepo();
      writeFileSync(join(repo.dir, "same.txt"), "ours\n");
      git(repo, "add", "same.txt");
      git(repo, "commit", "-q", "-m", "ours");
      const tip = git(repo, "rev-parse", "HEAD");
      const theirs = pushFromSecondClone(repo, "same.txt");

      const result = pb(repo, "unit", verb);

      assert.equal(result.code, 0, outputOf(result));
      const out = JSON.parse(result.stdout);
      assert.deepEqual(out.conflictsLeft, ["same.txt"], "the answer names the files left to resolve");
      assert.deepEqual(git(repo, "log", "-1", "--format=%P").split(" "), [tip, theirs], "HEAD merges the base tip into the branch");
      assert.match(readFileSync(join(repo.dir, "same.txt"), "utf8"), /^<<<<<<< [\s\S]*^=======$[\s\S]*^>>>>>>> /m, "the file keeps both sides, marked");
      assert.equal(git(repo, "status", "--porcelain"), "", "no merge is left half done");
      const unit = JSON.parse(readFileSync(unitPath(repo), "utf8"));
      assert.deepEqual(unit.mergeConflicts.map(({ at: _at, ...merge }) => merge), [{ sha: git(repo, "rev-parse", "HEAD"), target: "origin/main", files: ["same.txt"] }]);
      assert.ok(Number.isFinite(Date.parse(unit.mergeConflicts[0].at)), "when it was made: publish caps the take-ins that leave a Mend");
      assert.equal(unit.baseSha, theirs, "the unit took the base in");
    });
  }
  // Live, 2026-12-17: PR 159 went from Mend 2 to Mend 5, each merging a base other PRs move several times an hour.
  test("a base that moved again within the hour of a merge that left a Mend is not merged again: no Mend after Mend", () => {
    const { repo } = openUnitRepo();
    writeFileSync(join(repo.dir, "same.txt"), "ours\n");
    git(repo, "add", "same.txt");
    git(repo, "commit", "-q", "-m", "ours");
    pushFromSecondClone(repo, "same.txt");
    assert.deepEqual(JSON.parse(pb(repo, "unit", "status").stdout).conflictsLeft, ["same.txt"]);
    writeFileSync(join(repo.dir, "same.txt"), "both\n");
    git(repo, "commit", "-q", "-am", "the Mend");
    const mended = git(repo, "rev-parse", "HEAD");
    pushFromSecondClone(repo, "same.txt", "the base again\n");

    const result = pb(repo, "unit", "status");

    assert.equal(result.code, 0, outputOf(result));
    assert.match(JSON.parse(result.stdout).baseLeftOut, /less than an hour ago/);
    assert.equal(git(repo, "rev-parse", "HEAD"), mended, "no second merge, so no second Mend");
  });
  test("a-dirty-tree-is-refused-before-anything-moves", () => {
    const { repo } = movedUnitRepo();
    const tip = git(repo, "rev-parse", "HEAD");
    writeFileSync(join(repo.dir, "own.txt"), "changed\n");

    const result = pb(repo, "unit", "rebase");

    assert.equal(result.code, 1);
    assert.match(outputOf(result), /dirty.*own\.txt/);
    assert.equal(git(repo, "rev-parse", "HEAD"), tip);
  });
  test("moved-base-refusal-on-a-dirty-tree-points-at-pb-unit-status-and-a-merge", () => {
    const { repo } = movedUnitRepo();
    writeFileSync(join(repo.dir, "work-in-progress.txt"), "wip\n");

    const result = pb(repo, "unit", "status");

    assert.equal(result.code, 1);
    assert.match(outputOf(result), /pb unit status/, "the refusal names the pb verb that takes the base in");
    assert.match(outputOf(result), /^git merge --no-edit origin\/main$/m, "a branch with commits of its own is merged, never rebased");
    assert.doesNotMatch(outputOf(result), /git rebase|pb unit rebase/);
  });
  test("takes-the-moved-base-into-a-unit-with-commits-by-a-merge-and-reconciles", () => {
    const { repo, newSha, branch } = movedUnitRepo();
    const own = git(repo, "rev-parse", "HEAD");

    const result = pb(repo, "unit", "rebase");

    assert.equal(result.code, 0, `pb unit rebase exits 0: ${outputOf(result)}`);
    assert.equal(git(repo, "rev-parse", "--abbrev-ref", "HEAD"), branch, "the unit branch stays checked out");
    assert.deepEqual(git(repo, "log", "-1", "--format=%P").split(" "), [own, newSha], "the unit's own commit keeps its sha and the new base tip is merged in");
    assert.equal(JSON.parse(readFileSync(unitPath(repo), "utf8")).baseSha, newSha, "unit.json has the new baseSha");
    assert.equal(pbJson(result.stdout).status, "reconciled");
  });
});

// The full suite pb unit status runs takes minutes, often in the background: the hooks hold the next stage while it runs.
describe("the mark pb unit status keeps while it runs", () => {
  const MARK = ".pairingbuddy/run/unit-status-running.json";

  test("is there while its full suite runs and gone once it ends", () => {
    // The suite passes only if it sees the mark, so a pass proves the mark was there during the run.
    const { repo } = rebasedUnitRepo({ suiteExitCode: `process.getBuiltinModule("node:fs").existsSync(${JSON.stringify(MARK)}) ? 0 : 7` });

    const result = pb(repo, "unit", "status");

    assert.equal(result.code, 0, outputOf(result));
    assert.equal(pbJson(result.stdout).rebaseSuite.passed, true, "the suite saw the mark");
    assert.equal(existsSync(join(repo.dir, MARK)), false, "the mark is cleared at the end");
  });

  test("is cleared when pb unit status refuses", () => {
    const { repo } = rebasedUnitRepo({ suiteExitCode: 1 });

    pb(repo, "unit", "status");

    assert.equal(existsSync(join(repo.dir, MARK)), false);
  });
});

// orders declares it depends on widget and stacks on widget's branch. widget was then built again on widget-v2, with a
// pull request of its own, and the plan's PR: line under widget now names that branch: orders' stored base is stale.
const WIDGET_V2_PR = "https://github.com/example/repo/pull/8";
function replacedBaseRepo() {
  const { repo } = openUnitRepo();
  const unit = JSON.parse(readFileSync(unitPath(repo), "utf8"));
  const branchWith = (branch, from, file) => {
    git(repo, "checkout", "-q", "-B", branch, from);
    writeFileSync(join(repo.dir, file), `${file}\n`);
    git(repo, "add", file);
    git(repo, "commit", "-q", "-m", file);
    if (branch !== unit.branch) git(repo, "push", "-q", "origin", branch);
    return git(repo, "rev-parse", "HEAD");
  };
  const oldWidget = branchWith("widget", "origin/main", "widget.txt");
  const newWidget = branchWith("widget-v2", "origin/main", "widget-v2.txt");
  branchWith(unit.branch, "widget", "orders.txt");
  const plan = ".pairingbuddy/plan.md";
  writeFileSync(join(repo.dir, plan), `# Plan\n\n### widget\nPR: ${WIDGET_V2_PR} branch: widget-v2\n\n- [x] **Widget**\n\n### orders\n\nDepends on: widget\n\n- [ ] **Orders**\n`);
  const stacked = { ...unit, unit: "orders", plan, base: "widget", baseSha: oldWidget, stackedOn: { unit: "widget", pr: FAKE_PR_URL, branch: "widget" } };
  writeFileSync(unitPath(repo), `${JSON.stringify(stacked, null, 2)}\n`);
  const shim = installGhShim();
  const ghEnv = shim.env(viewsEnv({ [FAKE_PR_URL]: { head: "widget", state: "OPEN" }, [WIDGET_V2_PR]: { head: "widget-v2", state: "OPEN" } }));
  return { repo, shim, ghEnv, oldWidget, newWidget };
}

describe("a unit's base is its declared unit's branch now", () => {
  test("the base-first route sees the move to widget-v2 before the next task", async (t) => {
    const { repo, shim } = replacedBaseRepo();
    t.after(() => removeAll(repo, shim));
    const { baseTakeInMoves } = await import("../../shared-node/unit-end.mjs");

    assert.equal(baseTakeInMoves(repo.dir), true, "orders' base moved: widget's branch is widget-v2 now");
  });
  test("pb unit status moves orders onto widget-v2, without the old widget branch's work", (t) => {
    const { repo, shim, ghEnv, oldWidget, newWidget } = replacedBaseRepo();
    t.after(() => removeAll(repo, shim));

    const result = statusWith(repo, ghEnv);

    assert.equal(result.code, 0, `pb unit status exits 0: ${outputOf(result)}`);
    const out = pbJson(result.stdout);
    assert.deepEqual([out.status, out.base, out.baseSha], ["reconciled", "widget-v2", newWidget], "not current: orders is taken onto widget-v2");
    const after = JSON.parse(readFileSync(unitPath(repo), "utf8"));
    assert.deepEqual([after.base, after.baseSha, after.stackedOn], ["widget-v2", newWidget, { unit: "widget", pr: WIDGET_V2_PR, branch: "widget-v2" }], "the record stacks on widget's current branch and pull request");
    assert.equal(git(repo, "merge-base", "--is-ancestor", newWidget, "HEAD"), "", "HEAD holds widget-v2");
    assert.throws(() => git(repo, "merge-base", "--is-ancestor", oldWidget, "HEAD"), "HEAD no longer holds the old widget branch");
    assert.equal(git(repo, "log", "-1", "--format=%s"), "orders.txt", "orders' own commit is kept on top");
  });
});

// orders stacks on widget's branch, pushed as widget's pull request. widgetLines are the plan's lines under widget (none:
// widget was dropped with no replacement, so orders falls to the plan base); unpushed is a widget commit only the local
// branch has, taken in by orders, so the remote ref is stale.
function widgetOrdersRepo({ widgetLines, unpushed = false }) {
  const { repo, originTip } = openUnitRepo();
  const unit = JSON.parse(readFileSync(unitPath(repo), "utf8"));
  const commit = (file) => {
    writeFileSync(join(repo.dir, file), `${file}\n`);
    git(repo, "add", file);
    git(repo, "commit", "-q", "-m", file);
    return git(repo, "rev-parse", "HEAD");
  };
  git(repo, "checkout", "-q", "-B", "widget", "origin/main");
  commit("widget.txt");
  git(repo, "push", "-q", "origin", "widget");
  const widget = unpushed ? commit("widget-more.txt") : git(repo, "rev-parse", "HEAD");
  git(repo, "checkout", "-q", "-B", unit.branch, "widget");
  commit("orders.txt");
  const plan = ".pairingbuddy/plan.md";
  writeFileSync(join(repo.dir, plan), `# Plan\n\n### widget\n${widgetLines.join("\n")}\n\n- [x] **Widget**\n\n### orders\n\nDepends on: widget\n\n- [ ] **Orders**\n`);
  const stacked = { ...unit, unit: "orders", plan, base: "widget", baseSha: widget, stackedOn: { unit: "widget", pr: FAKE_PR_URL, branch: "widget" } };
  writeFileSync(unitPath(repo), `${JSON.stringify(stacked, null, 2)}\n`);
  const shim = installGhShim();
  const ghEnv = shim.env(viewsEnv({ [FAKE_PR_URL]: { head: "widget", state: "OPEN" } }));
  return { repo, shim, ghEnv, widget, originTip };
}

describe("a unit's own work is what it built past where it left its base", () => {
  test("widget dropped: orders falls to main, is not current, and holds only its own commit on main", async (t) => {
    const { repo, shim, ghEnv, widget, originTip } = widgetOrdersRepo({ widgetLines: [] });
    t.after(() => removeAll(repo, shim));
    const { baseTakeInMoves } = await import("../../shared-node/unit-end.mjs");
    assert.equal(baseTakeInMoves(repo.dir), true, "main does not hold where orders left widget: a move");

    const result = statusWith(repo, ghEnv);

    assert.equal(result.code, 0, `pb unit status exits 0: ${outputOf(result)}`);
    const after = JSON.parse(readFileSync(unitPath(repo), "utf8"));
    assert.deepEqual([after.base, after.baseSha, after.stackedOn], ["main", originTip, undefined]);
    assert.throws(() => git(repo, "merge-base", "--is-ancestor", widget, "HEAD"), "HEAD no longer holds the dropped widget's work");
    assert.equal(git(repo, "log", "--format=%s", `${originTip}..HEAD`), "orders.txt", "only orders' own commit sits on main");
  });
  for (const [name, unpushed] of [["an unchanged base stays current", false], ["a stale remote ref of the base is no move", true]]) {
    test(name, async (t) => {
      const { repo, shim, ghEnv } = widgetOrdersRepo({ widgetLines: [`PR: ${FAKE_PR_URL} branch: widget`], unpushed });
      t.after(() => removeAll(repo, shim));
      const where = ({ base, baseSha, stackedOn }) => ({ base, baseSha, stackedOn });
      const before = where(JSON.parse(readFileSync(unitPath(repo), "utf8")));
      const { baseTakeInMoves } = await import("../../shared-node/unit-end.mjs");
      assert.equal(baseTakeInMoves(repo.dir), false);

      const result = statusWith(repo, ghEnv);

      assert.equal(result.code, 0, `pb unit status exits 0: ${outputOf(result)}`);
      assert.equal(pbJson(result.stdout).status, "current");
      assert.deepEqual(where(JSON.parse(readFileSync(unitPath(repo), "utf8"))), before, "orders stays where it is on widget");
    });
  }
});
