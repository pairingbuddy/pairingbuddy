// A unit that merges its base instead of rebasing onto it: what pb accepts, what it records and what it refuses.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "./pb-in-process.mjs";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { env, ignorePlan, makeRepo, pb, pushFromSecondClone, rebasedUnitRepo } from "./cli-repo-fixture.mjs";

const outputOf = (result) => result.stderr + result.stdout;
const git = (repo, ...args) => execFileSync("git", args, { cwd: repo.dir, env: env(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const commitFile = (repo, file, content, subject = `write ${file}`, ...flags) => {
  writeFileSync(join(repo.dir, file), content);
  git(repo, "add", file);
  git(repo, "commit", "-q", "-m", subject, ...flags);
  return git(repo, "rev-parse", "HEAD");
};

const isAncestor = (repo, sha, of) => {
  try {
    git(repo, "merge-base", "--is-ancestor", sha, of);
    return true;
  } catch {
    return false;
  }
};

// Unit orders, declared on main, with one ended task: a merge of widget-followup (another unit's branch), then 3 own commits.
// main holds orders.txt, which widget-followup changes; ownFiles names the file each own commit writes, with its text (null
// deletes it).
function ordersOnWidgetMerge(ownFiles = [1, 2, 3].map((n) => [`orders${n}.txt`, `orders ${n}\n`])) {
  const repo = makeRepo({ openTask: false, remote: true });
  commitFile(repo, "orders.txt", "orders\n");
  git(repo, "push", "-q", "origin", "HEAD:main");
  assert.equal(pb(repo, "unit", "open", "--type", "feat", "--slug", "orders").code, 0);
  const unitFile = join(repo.dir, ".pairingbuddy", "run", "unit.json");
  const unit = readJson(unitFile);
  git(repo, "checkout", "-q", "-b", "widget-followup");
  commitFile(repo, "widget.txt", "widget\n");
  commitFile(repo, "orders.txt", "orders, widget\n");
  git(repo, "checkout", "-q", unit.branch);
  git(repo, "merge", "-q", "--no-ff", "-m", "merge widget-followup", "widget-followup");
  const merge = git(repo, "rev-parse", "HEAD");
  // Authored before pb repairs the range, as a unit's own work always is: a pick keeps that date (unit-end.mjs mendCommitted).
  const authored = "--date=2026-12-01T00:00:00";
  const removeFile = (file, subject) => (git(repo, "rm", "-q", file), git(repo, "commit", "-q", "-m", subject, authored), git(repo, "rev-parse", "HEAD"));
  const own = ownFiles.map(([file, text], i) => (text === null ? removeFile(file, `orders ${i + 1}`) : commitFile(repo, file, text, `orders ${i + 1}`, authored)));
  const plan = ".pairingbuddy/plan.md";
  writeFileSync(join(repo.dir, plan), "# Plan\n\n## Tasks\n\n### Tracer 1: Orders\n\n#### PR: Orders\n\n- [x] **Orders task**\n\n  Add orders.\n");
  ignorePlan(repo.dir, plan);
  const task = { title: "Orders task", stages: [], gateSources: {}, lenses: {}, headSha: own.at(-1), reportSummary: null, blocking: [], attempts: {}, lessons: [], spend: null, fullSuite: { passed: true, head: own.at(-1) } };
  writeFileSync(unitFile, JSON.stringify({ ...unit, unit: "Orders", plan, tasks: [task], commits: own }));
  return { repo, unitFile, branch: unit.branch, own, merge };
}

describe("unit base merge", () => {
  test("a hand-resolved conflict is recorded with the files resolved", () => {
    const { repo, unitFile } = rebasedUnitRepo({ reconcile: "merge" });
    git(repo, "reset", "-q", "--hard", "HEAD~1");
    commitFile(repo, "other.txt", "mine\n");
    assert.throws(() => git(repo, "merge", "-q", "origin/main"), "the merge conflicts");
    const merge = commitFile(repo, "other.txt", "resolved\n");

    const result = pb(repo, "unit", "status");

    assert.equal(result.code, 0, outputOf(result));
    assert.deepEqual(readJson(unitFile).baseMerges, [{ sha: merge, resolved: ["other.txt"] }]);
  });

  test("unit status takes orders' own commits off a merge of widget-followup onto main, the old head kept", () => {
    const { repo, unitFile, branch, own, merge } = ordersOnWidgetMerge();

    const result = pb(repo, "unit", "status");

    assert.equal(result.code, 0, outputOf(result));
    const main = git(repo, "rev-parse", "origin/main");
    assert.deepEqual(git(repo, "log", "--format=%s", `${main}..HEAD`).split("\n").reverse(), ["orders 1", "orders 2", "orders 3"], "HEAD is the 3 own commits on main, nothing else");
    assert.equal(git(repo, "rev-list", "--count", "--merges", `${main}..HEAD`), "0");
    assert.equal(git(repo, "ls-tree", "--name-only", "HEAD", "widget.txt"), "", "no widget-followup commit is left");
    const kept = git(repo, "for-each-ref", "--format=%(objectname)", `refs/pairingbuddy/${branch}/rollback/`).split("\n");
    assert.ok(kept.includes(own.at(-1)) && isAncestor(repo, merge, own.at(-1)), "the old head is kept on the rollback ref");
    assert.deepEqual(readJson(unitFile).commits, git(repo, "rev-list", "--reverse", `${main}..HEAD`).split("\n"), "the record follows the commits");
  });

  test("run open --kind publish refuses a range holding widget-followup's merge, and opens once unit status repaired it", () => {
    const { repo, merge } = ordersOnWidgetMerge();

    const refused = pb(repo, "run", "open", "--kind", "publish");
    assert.equal(pb(repo, "unit", "status").code, 0);
    const opened = pb(repo, "run", "open", "--kind", "publish");

    assert.equal(refused.code, 1, outputOf(refused));
    assert.ok(outputOf(refused).includes(`something other than its base (${merge})`), outputOf(refused));
    assert.doesNotMatch(outputOf(refused), /reset --keep/, "never a reset that drops own commits");
    assert.equal(opened.code, 0, outputOf(opened));
  });

  test("a conflict taking orders' second own commit onto main is committed marked for a Mend, every own commit kept", () => {
    const { repo, unitFile, branch, own } = ordersOnWidgetMerge([["orders1.txt", "orders 1\n"], ["orders.txt", "orders, widget, orders 2\n"], ["orders3.txt", "orders 3\n"]]);

    const result = pb(repo, "unit", "status");

    assert.equal(result.code, 0, outputOf(result));
    assert.doesNotMatch(outputOf(result), /a human decides/);
    const main = git(repo, "rev-parse", "origin/main");
    const picked = git(repo, "rev-list", "--reverse", `${main}..HEAD`).split("\n");
    assert.equal(picked.length, 3, "one commit for each own commit, no merge");
    assert.equal(git(repo, "ls-tree", "--name-only", "HEAD", "widget.txt"), "", "no widget-followup commit is left");
    assert.match(git(repo, "show", `${picked[1]}:orders.txt`), /^<<<<<<< [\s\S]*orders, widget, orders 2[\s\S]*^>>>>>>> /m, "the second commit holds the conflict marked");
    assert.equal(git(repo, "show", "HEAD:orders3.txt"), "orders 3", "the third own commit is picked on top");
    const unit = readJson(unitFile);
    assert.deepEqual(unit.mergeConflicts.map(({ sha, files }) => [sha, files]), [[picked[1], ["orders.txt"]]]);
    assert.deepEqual(unit.commits, picked, "the record follows the commits");
    assert.deepEqual(JSON.parse(result.stdout).conflictsLeft, ["orders.txt"]);
    const next = pb(repo, "plan", "next", unit.plan);
    assert.match(outputOf(next), /Mend 1 in Orders: resolve the conflicts/);
    assert.doesNotMatch(outputOf(next), /a human decides/);
    const kept = git(repo, "for-each-ref", "--format=%(objectname)", `refs/pairingbuddy/${branch}/rollback/`).split("\n");
    assert.ok(kept.includes(own.at(-1)), "the old head is kept on the rollback ref");
  });

  test("orders' own deletion of a file widget-followup changed stays open for the Mend past the own commits picked on top", () => {
    const { repo, unitFile } = ordersOnWidgetMerge([["orders1.txt", "orders 1\n"], ["orders.txt", null], ["orders3.txt", "orders 3\n"]]);

    const result = pb(repo, "unit", "status");

    assert.equal(result.code, 0, outputOf(result));
    assert.deepEqual(readJson(unitFile).mergeConflicts.map(({ files }) => files), [["orders.txt"]]);
    assert.deepEqual(JSON.parse(result.stdout).conflictsLeft, ["orders.txt"]);
  });

  test("when the base moves again, pb merges it in itself instead of rebasing a merged branch", () => {
    const { repo, unitFile } = rebasedUnitRepo({ reconcile: "merge" });
    const newer = pushFromSecondClone(repo, "newer.txt");

    const result = pb(repo, "unit", "status");

    assert.equal(result.code, 0, outputOf(result));
    assert.equal(readJson(unitFile).baseSha, newer);
    assert.equal(git(repo, "log", "-1", "--format=%P").split(" ")[1], newer, "HEAD is a merge of the new base tip");
  });

  test("a conflict on the way to a moved base is merged in, marked and recorded, never left to the human", () => {
    const { repo, unitFile } = rebasedUnitRepo({ reconcile: "none" });
    commitFile(repo, "other.txt", "mine\n");

    const result = pb(repo, "unit", "status");

    assert.equal(result.code, 0, outputOf(result));
    assert.deepEqual(JSON.parse(result.stdout).conflictsLeft, ["other.txt"]);
    assert.deepEqual(readJson(unitFile).mergeConflicts.map(({ files }) => files), [["other.txt"]]);
  });
});
