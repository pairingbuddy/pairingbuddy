// A base merge whose only conflict is two entries added under [Unreleased] in CHANGELOG.md is resolved by pb itself (the
// rule is tested with no repo in changelog-merge.test.mjs): no marker, no Mend task. A merge with another conflict too
// keeps the CHANGELOG resolved and leaves only the other file marked for the Mend.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "./pb-in-process.mjs";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { env, makeRepo, pb, pbWithEnv, pushFromSecondClone } from "./cli-repo-fixture.mjs";

const outputOf = (result) => result.stderr + result.stdout;
const unitPath = (repo) => join(repo.dir, ".pairingbuddy", "run", "unit.json");
const readUnit = (repo) => JSON.parse(readFileSync(unitPath(repo), "utf8"));
const git = (repo, ...args) => execFileSync("git", args, { cwd: repo.dir, env: env(), encoding: "utf8" }).trim();
const ok = (result) => {
  assert.equal(result.code, 0, outputOf(result));
  return JSON.parse(result.stdout);
};
const changelog = (...entries) => ["# Changelog", "", "## [Unreleased]", "", "### Fixed", "", "- Old fix.", ...entries, "", "## [0.1.0] - 2026-01-01", "", "- First.", ""].join("\n");

// A chore unit with one finished task that added a CHANGELOG entry (and wrote same.txt when `alsoCode`); origin/main then
// added its own entry at the same place (and wrote same.txt too).
function unitBehindAChangelogEntry({ alsoCode = false } = {}) {
  const repo = makeRepo({ openTask: false, remote: true });
  writeFileSync(join(repo.dir, "CHANGELOG.md"), changelog());
  git(repo, "add", "CHANGELOG.md");
  git(repo, "commit", "-q", "-m", "add the changelog");
  git(repo, "push", "-q", "origin", "main");
  ok(pb(repo, "unit", "open", "--type", "chore", "--slug", "x"));
  writeFileSync(join(repo.dir, "fake.mjs"), "process.exit(0);\n");
  writeFileSync(join(repo.dir, "CHANGELOG.md"), changelog("- Unit fix."));
  if (alsoCode) writeFileSync(join(repo.dir, "same.txt"), "ours\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "first task");
  const own = git(repo, "rev-parse", "HEAD");
  const task = { title: "first", stages: [], gateSources: {}, lenses: {}, headSha: own, reportSummary: null, blocking: [], attempts: {}, lessons: [], spend: null, fullSuite: { passed: true, head: own } };
  writeFileSync(unitPath(repo), `${JSON.stringify({ ...readUnit(repo), tasks: [task], commits: [own] }, null, 2)}\n`);
  pushFromSecondClone(repo, "CHANGELOG.md", changelog("- Base fix."));
  if (alsoCode) pushFromSecondClone(repo, "same.txt");
  return repo;
}

test("a CHANGELOG-only conflict is merged by pb keeping both entries, the unit's first: no marker and no Mend task", () => {
  const repo = unitBehindAChangelogEntry();

  const status = ok(pb(repo, "unit", "status"));

  assert.equal(status.conflictsLeft, undefined, outputOf({ stdout: JSON.stringify(status), stderr: "" }));
  assert.equal(readFileSync(join(repo.dir, "CHANGELOG.md"), "utf8"), changelog("- Unit fix.", "- Base fix."));
  assert.equal(git(repo, "log", "-1", "--format=%P").split(" ").length, 2, "HEAD is the merge");
  assert.match(git(repo, "log", "-1", "--format=%B"), /kept both sides' entries in CHANGELOG\.md/);
  assert.equal(git(repo, "status", "--porcelain"), "");
  assert.equal(readUnit(repo).mergeConflicts, undefined, "no conflict is recorded");
  assert.doesNotMatch(ok(pb(repo, "status", "--action")).action, /Mend|conflict/);
});

test("a resolved merge the repo's commit hook refuses gets git's markers back, for the Mend task as any other conflict", () => {
  const repo = unitBehindAChangelogEntry();
  const hook = join(repo.dir, ".git", "hooks", "pre-commit");
  writeFileSync(hook, "#!/bin/sh\nexit 1\n");
  chmodSync(hook, 0o755);

  const status = ok(pb(repo, "unit", "status"));

  assert.deepEqual(status.conflictsLeft, ["CHANGELOG.md"]);
  assert.match(readFileSync(join(repo.dir, "CHANGELOG.md"), "utf8"), /^<<<<<<< [^\n]*\n- Unit fix\.\n=======\n- Base fix\.\n>>>>>>> /m);
});

// Live, 2026-12-17: each base merge into PR 159 left 20 to 28 files for its Mend, most of them files no commit of the
// unit's own changed (an earlier merge's resolution was all that differed from the base). Such an earlier merge wrote its
// own text into a file only the base changed: it dropped the base's work (shared-node/dropped-base-work.mjs), so pb rolls
// it back (unpushed, at HEAD, under auto) and takes the base in again, and the file comes in as the base has it.
test("an earlier merge's own text in a file no commit of the unit's own changed is rolled back under auto: the base's file, no marker and no Mend", () => {
  const repo = unitBehindAChangelogEntry();
  pushFromSecondClone(repo, "shared.txt", "base one\n");
  git(repo, "fetch", "-q", "origin");
  assert.throws(() => git(repo, "merge", "-q", "--no-commit", "origin/main"), undefined, "the CHANGELOG conflicts, resolved by hand below");
  writeFileSync(join(repo.dir, "CHANGELOG.md"), changelog("- Unit fix.", "- Base fix."));
  writeFileSync(join(repo.dir, "shared.txt"), "an earlier merge's own resolution\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "an earlier base merge");
  writeFileSync(unitPath(repo), `${JSON.stringify({ ...readUnit(repo), baseSha: git(repo, "rev-parse", "origin/main") }, null, 2)}\n`);
  const earlier = git(repo, "rev-parse", "HEAD");
  pushFromSecondClone(repo, "shared.txt", "base two\n");

  const status = ok(pbWithEnv(repo, { PAIRINGBUDDY_GATE_POLICY: "auto" }, "unit", "status"));

  assert.equal(status.droppedMergeUndone?.sha, earlier, JSON.stringify(status));
  assert.equal(status.conflictsLeft, undefined, JSON.stringify(status));
  assert.equal(readFileSync(join(repo.dir, "shared.txt"), "utf8"), "base two\n");
  assert.equal(readFileSync(join(repo.dir, "CHANGELOG.md"), "utf8"), changelog("- Unit fix.", "- Base fix."));
  assert.notEqual(git(repo, "rev-parse", "HEAD^1"), earlier, "the earlier merge is gone from the line");
  assert.equal(readUnit(repo).mergeConflicts, undefined);
});

test("a CHANGELOG conflict beside a conflict in another file: the CHANGELOG is resolved, only the other file is left for the Mend", () => {
  const repo = unitBehindAChangelogEntry({ alsoCode: true });

  const status = ok(pb(repo, "unit", "status"));

  assert.deepEqual(status.conflictsLeft, ["same.txt"]);
  assert.equal(readFileSync(join(repo.dir, "CHANGELOG.md"), "utf8"), changelog("- Unit fix.", "- Base fix."));
  assert.deepEqual(readUnit(repo).mergeConflicts.map(({ files }) => files), [["same.txt"]]);
  assert.match(readFileSync(join(repo.dir, "same.txt"), "utf8"), /^<<<<<<< /m);
});
