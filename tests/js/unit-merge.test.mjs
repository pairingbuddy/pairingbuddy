// pb unit merge <ref>: any ref (the trunk, a remote branch, another branch) comes into the open unit's branch the way pb
// takes a moved base in: fetched, merged, a conflict committed marked for the Mend task, a merge that dropped the ref's
// work undone, and the merge recorded on the unit as a base merge is. A plan task whose job is that merge is pb's own: pb
// plan next names the verb, pb run open refuses to hand it to a stage, and the verb ticks it once the suite is green. A
// merge in progress is never put away by a stage's start or stop (shared-node/rollback.mjs MergeInProgress).
import "./isolated-tmpdir.mjs";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./pb-in-process.mjs";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { cleanAttemptLedger } from "../../shared-node/attempt-start.mjs";
import { MergeInProgress, rollbackUncommitted } from "../../shared-node/rollback.mjs";
import { mergeRefOfTask } from "../../shared-node/ref-merge-task.mjs";
import { env, ignorePlan, makeRepo, pb } from "./cli-repo-fixture.mjs";

const unitPath = (repo) => join(repo.dir, ".pairingbuddy", "run", "unit.json");
const readUnit = (repo) => JSON.parse(readFileSync(unitPath(repo), "utf8"));
const writeUnit = (repo, unit) => writeFileSync(unitPath(repo), `${JSON.stringify(unit, null, 2)}\n`);
const git = (repo, ...args) => execFileSync("git", args, { cwd: repo.dir, env: env(), encoding: "utf8" }).trim();
const outputOf = (result) => result.stderr + result.stdout;
const PLAN_PATH = ".pairingbuddy/plan.md";
const MERGE_TITLE = "Task C: Bring other into the Second branch";

const planText = () => [
  "# Plan", "", "## Tasks", "", "### Tracer 1: Data", "",
  "#### PR: Second", "", `- [ ] **${MERGE_TITLE}**`, "", "  Take the other branch's work in before building on it.", "",
  "- [ ] **Task D: Build the second part**", "", "  Build it.", "",
].join("\n");

const commitFile = (repo, file, content, message) => {
  writeFileSync(join(repo.dir, file), content);
  git(repo, "add", file);
  git(repo, "commit", "-q", "-m", message);
  return git(repo, "rev-parse", "HEAD");
};

// An open unit "Second" on main with one commit of its own, and a branch "other" on origin cut from main with work of its
// own. conflict: both write shared.txt.
function mergeRepo({ conflict = false } = {}) {
  const repo = makeRepo({ openTask: false, remote: true });
  const opened = pb(repo, "unit", "open", "--type", "feat", "--slug", "second");
  assert.equal(opened.code, 0, outputOf(opened));
  const unit = readUnit(repo);
  writeFileSync(join(repo.dir, "fake.mjs"), "process.exit(0);\n");
  git(repo, "add", "fake.mjs");
  const own = commitFile(repo, conflict ? "shared.txt" : "second.txt", "second\n", "second");
  writeFileSync(join(repo.dir, PLAN_PATH), planText());
  ignorePlan(repo.dir, PLAN_PATH);
  writeUnit(repo, { ...unit, unit: "Second", plan: PLAN_PATH, commits: [own] });
  git(repo, "checkout", "-q", "-b", "other", unit.baseSha);
  commitFile(repo, "other.txt", "other\n", "other work");
  const otherTip = commitFile(repo, conflict ? "shared.txt" : "other2.txt", "other\n", "more other work");
  git(repo, "push", "-q", "origin", "other");
  git(repo, "checkout", "-q", unit.branch);
  git(repo, "branch", "-q", "-D", "other");
  return { repo, own, otherTip, branch: unit.branch };
}

const planOf = (repo) => readFileSync(join(repo.dir, PLAN_PATH), "utf8");

describe("mergeRefOfTask: a task whose job is to bring a ref into the branch", () => {
  test("names the ref from the title", () => {
    assert.equal(mergeRefOfTask({ title: "Task 7: Bring main into the checkout branch" }), "main");
    assert.equal(mergeRefOfTask({ title: "Merge origin/main into the branch" }), "origin/main");
    assert.equal(mergeRefOfTask({ title: "Task 3: Take in `release-2` into this unit's branch" }), "release-2");
  });

  test("reads the body only when the title says it merges but names no ref", () => {
    assert.equal(mergeRefOfTask({ title: "Task 4: Bring the branch up to date", body: "Merge main into the branch, then run the suite." }), "main");
    assert.equal(mergeRefOfTask({ title: "Task 5: Build the form", body: "Merge main into the branch first." }), null);
  });

  test("a task that builds something is no merge task", () => {
    assert.equal(mergeRefOfTask({ title: "Task 2: Merge the two parsers into one module" }), null);
    assert.equal(mergeRefOfTask({ title: "Task 6: Bring the changes into the branch" }), null);
  });
});

describe("pb unit merge <ref>", () => {
  test("merges a ref with no conflict, records it as a base merge, and ticks the plan's merge task once the suite is green", () => {
    const { repo, own, otherTip } = mergeRepo();

    const result = pb(repo, "unit", "merge", "other");

    assert.equal(result.code, 0, outputOf(result));
    const out = JSON.parse(result.stdout);
    assert.equal(out.merged, true, result.stdout);
    assert.equal(git(repo, "rev-parse", "HEAD^1"), own);
    assert.equal(git(repo, "rev-parse", "HEAD^2"), otherTip);
    const head = git(repo, "rev-parse", "HEAD");
    const unit = readUnit(repo);
    assert.deepEqual(unit.refMerges?.map(({ sha, ref }) => ({ sha, ref })), [{ sha: head, ref: "other" }]);
    assert.ok(unit.baseMerges?.some(({ sha }) => sha === head), "recorded among the base merges, so publish and the review see it");
    assert.equal(unit.rebaseSuite?.passed, true);
    assert.match(planOf(repo), new RegExp(`- \\[x\\] \\*\\*${MERGE_TITLE}\\*\\*\\n\\s+Merged by pb:`));
    assert.match(planOf(repo), /- \[ \] \*\*Task D/);
    assert.equal(git(repo, "status", "--porcelain"), "");
  });

  test("with conflicts: the merge is committed marked, recorded, and the Mend task comes first; no base work is dropped", () => {
    const { repo, otherTip } = mergeRepo({ conflict: true });

    const result = pb(repo, "unit", "merge", "other");

    assert.equal(result.code, 0, outputOf(result));
    const out = JSON.parse(result.stdout);
    assert.deepEqual(out.mend, ["shared.txt"], result.stdout);
    const head = git(repo, "rev-parse", "HEAD");
    assert.equal(git(repo, "rev-parse", "HEAD^2"), otherTip);
    assert.equal(git(repo, "ls-tree", "--name-only", "HEAD", "other.txt"), "other.txt", "the ref's other work came in");
    assert.equal(existsSync(join(repo.dir, ".git", "MERGE_HEAD")), false, "the merge is committed, never left in progress");
    const unit = readUnit(repo);
    assert.equal(unit.mergeConflicts?.at(-1)?.sha, head);
    assert.deepEqual(unit.refMerges?.map(({ sha }) => sha), [head]);
    const plan = planOf(repo);
    assert.match(plan, new RegExp(`- \\[ \\] \\*\\*${MERGE_TITLE}\\*\\*`), "the merge task waits for its Mend");
    const mendAt = plan.indexOf("Mend");
    assert.ok(mendAt !== -1 && mendAt < plan.indexOf(MERGE_TITLE), "the Mend task comes first");
  });

  test("with conflicts: a file the ref renamed whose old path the unit still names is recorded, and its Mend task names the line", () => {
    const { repo, branch } = mergeRepo({ conflict: true });
    const record = "# 7. X\n\nStatus: accepted\n\n## Decision\n\nNo record is changed in place, by anyone, ever.\n";
    const cut = commitFile(repo, "0007-x.md", record, "the unit's record");
    commitFile(repo, "reads.txt", "opens 0007-x.md\n", "a test that opens the record by path");
    commitFile(repo, "shared.txt", "the unit's side\n", "the unit's side");
    git(repo, "checkout", "-q", "-b", "renumber", cut);
    git(repo, "mv", "0007-x.md", "0008-x.md");
    commitFile(repo, "shared.txt", "the ref's side\n", "renumber the record, and the ref's side");
    git(repo, "push", "-q", "origin", "renumber");
    git(repo, "checkout", "-q", branch);
    git(repo, "branch", "-q", "-D", "renumber");

    const result = pb(repo, "unit", "merge", "renumber");

    assert.equal(result.code, 0, outputOf(result));
    assert.deepEqual(readUnit(repo).mergeConflicts?.at(-1)?.renamed, [{ from: "0007-x.md", to: "0008-x.md", lines: ["reads.txt:1"] }]);
    assert.match(planOf(repo), /0007-x\.md → 0008-x\.md \(still named at reads\.txt:1\)/);
  });

  test("refused on a dirty tree, and nothing is touched", () => {
    const { repo } = mergeRepo();
    writeFileSync(join(repo.dir, "second.txt"), "changed\n");
    const before = git(repo, "rev-parse", "HEAD");

    const result = pb(repo, "unit", "merge", "other");

    assert.equal(result.code, 1, outputOf(result));
    assert.equal(git(repo, "rev-parse", "HEAD"), before);
  });

  test("--continue finishes a merge started by hand with its conflicts committed marked for the Mend", () => {
    const { repo, otherTip } = mergeRepo({ conflict: true });
    git(repo, "fetch", "-q", "origin");
    spawnSync("git", ["merge", "--no-edit", "origin/other"], { cwd: repo.dir, env: env(), stdio: "ignore" });
    assert.equal(existsSync(join(repo.dir, ".git", "MERGE_HEAD")), true);

    const result = pb(repo, "unit", "merge", "--continue");

    assert.equal(result.code, 0, outputOf(result));
    assert.equal(existsSync(join(repo.dir, ".git", "MERGE_HEAD")), false);
    assert.equal(git(repo, "rev-parse", "HEAD^2"), otherTip);
    assert.deepEqual(JSON.parse(result.stdout).mend, ["shared.txt"]);
    assert.equal(readUnit(repo).refMerges?.at(-1)?.sha, git(repo, "rev-parse", "HEAD"));
  });
});

describe("a plan task that brings a ref into the branch is pb's own", () => {
  test("pb plan next names pb unit merge <ref> for it", () => {
    const { repo } = mergeRepo();

    const result = pb(repo, "plan", "next", PLAN_PATH);

    assert.equal(result.code, 0, outputOf(result));
    const out = JSON.parse(result.stdout);
    assert.equal(out.next?.title, MERGE_TITLE);
    assert.equal(out.mergeRef, "other");
    assert.match(out.action, /unit merge other/);
  });

  test("pb run open refuses to hand it to a stage, naming the verb", () => {
    const { repo } = mergeRepo();

    const result = pb(repo, "run", "open", "--kind", "code", "--plan", PLAN_PATH);

    assert.equal(result.code, 1, outputOf(result));
    assert.match(outputOf(result), /unit merge other/);
  });

  test("after the merge, pb plan next goes on to the next task", () => {
    const { repo } = mergeRepo();
    assert.equal(pb(repo, "unit", "merge", "other").code, 0);

    const out = JSON.parse(pb(repo, "plan", "next", PLAN_PATH).stdout);

    assert.match(out.next?.title ?? "", /Task D/);
    assert.equal(out.mergeRef, undefined);
  });
});

describe("a merge in progress is never put away", () => {
  const halfMerged = () => {
    const setup = mergeRepo({ conflict: true });
    git(setup.repo, "fetch", "-q", "origin");
    spawnSync("git", ["merge", "--no-edit", "origin/other"], { cwd: setup.repo.dir, env: env(), stdio: "ignore" });
    return setup;
  };

  test("a stage start with MERGE_HEAD present refuses, naming the verb, and keeps the merge", () => {
    const { repo } = halfMerged();
    const mergeHead = git(repo, "rev-parse", "MERGE_HEAD");
    const ledger = { seq: 1, tree: { at: {} }, tests: {} };

    assert.throws(() => cleanAttemptLedger(repo.dir, ledger, { stage: "code-red", attempt: 1 }), (e) => e instanceof MergeInProgress && /pb unit merge --continue/.test(e.message));

    assert.equal(git(repo, "rev-parse", "MERGE_HEAD"), mergeHead, "the merge is still in progress");
    assert.match(readFileSync(join(repo.dir, "shared.txt"), "utf8"), /<<<<<<</, "the conflict is still marked");
    const doubts = (readUnit(repo).questions ?? []).filter(({ ambiguity }) => /merge/i.test(ambiguity ?? ""));
    assert.equal(doubts.length, 1, "pb records a doubt");
  });

  test("every put-away refuses the same way", () => {
    const { repo } = halfMerged();

    assert.throws(() => rollbackUncommitted(repo.dir, { key: "k", prefix: "refs/pairingbuddy/x/rollback/s/", paths: ["shared.txt"] }), MergeInProgress);

    assert.equal(existsSync(join(repo.dir, ".git", "MERGE_HEAD")), true);
  });
});
