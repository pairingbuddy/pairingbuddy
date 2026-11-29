// A unit that merges its base instead of rebasing onto it: what pb accepts, what it records and what it refuses.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { env, makeRepo, pb, pushFromSecondClone, rebasedUnitRepo } from "./cli-repo-fixture.mjs";

const outputOf = (result) => result.stderr + result.stdout;
const git = (repo, ...args) => execFileSync("git", args, { cwd: repo.dir, env: env(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const commitFile = (repo, file, content) => {
  writeFileSync(join(repo.dir, file), content);
  git(repo, "add", file);
  git(repo, "commit", "-q", "-m", `write ${file}`);
  return git(repo, "rev-parse", "HEAD");
};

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

  test("a merge of another branch is refused, also when the base has not moved", () => {
    const repo = makeRepo({ openTask: false, remote: true });
    assert.equal(pb(repo, "unit", "open", "--type", "feat", "--slug", "x").code, 0);
    const unitFile = join(repo.dir, ".pairingbuddy", "run", "unit.json");
    const branch = readJson(unitFile).branch;
    git(repo, "checkout", "-q", "-b", "side");
    commitFile(repo, "side.txt", "side\n");
    git(repo, "checkout", "-q", branch);
    commitFile(repo, "mine.txt", "mine\n");
    git(repo, "merge", "-q", "--no-ff", "-m", "merge side", "side");
    const merge = git(repo, "rev-parse", "HEAD");
    const before = readFileSync(unitFile, "utf8");

    const result = pb(repo, "unit", "status");

    assert.equal(result.code, 1, outputOf(result));
    assert.ok(outputOf(result).includes(`something other than its base (${merge})`), outputOf(result));
    assert.equal(readFileSync(unitFile, "utf8"), before, "nothing was written");
  });

  test("when the base moves again, pb merges it in itself instead of rebasing a merged branch", () => {
    const { repo, unitFile } = rebasedUnitRepo({ reconcile: "merge" });
    const newer = pushFromSecondClone(repo, "newer.txt");

    const result = pb(repo, "unit", "status");

    assert.equal(result.code, 0, outputOf(result));
    assert.equal(readJson(unitFile).baseSha, newer);
    assert.equal(git(repo, "log", "-1", "--format=%P").split(" ")[1], newer, "HEAD is a merge of the new base tip");
  });

  test("a conflict on the way to a moved base leaves the branch alone and says to merge and resolve", () => {
    const { repo } = rebasedUnitRepo({ reconcile: "none" });
    commitFile(repo, "other.txt", "mine\n");
    const head = git(repo, "rev-parse", "HEAD");

    const result = pb(repo, "unit", "status");

    assert.equal(result.code, 1, outputOf(result));
    assert.match(outputOf(result), /git merge origin\/main, resolve those files, commit the merge, then run .*unit status/);
    assert.equal(git(repo, "rev-parse", "HEAD"), head, "the branch is as it was");
  });
});
