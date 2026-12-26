// A base merge whose only conflict is two entries added under [Unreleased] in CHANGELOG.md is resolved by pb itself (the
// rule is tested with no repo in changelog-merge.test.mjs): no marker, no Mend task. A merge with another conflict too
// keeps the CHANGELOG resolved and leaves only the other file marked for the Mend.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "./pb-in-process.mjs";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { env, makeRepo, pb, pbWithEnv, pushFromSecondClone } from "./cli-repo-fixture.mjs";
import { handResolved } from "../../shared-node/publish.mjs";
import { mergesNeedingReview } from "../../shared-node/unit-end.mjs";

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

// Live: each base merge pb made itself, its CHANGELOG.md kept both ways by the rule above, was taken for one whose files
// were resolved by hand, and a full review (a Mend) ran for it. pb's union is checked against the rule and recorded as
// pb's (pbResolved): it holds nothing, and no review is added for it.
test("pb's own union of a CHANGELOG is recorded on its base merge as pb's: nothing resolved by hand, nothing to review", () => {
  const repo = unitBehindAChangelogEntry();

  ok(pb(repo, "unit", "status"));

  const merges = readUnit(repo).baseMerges ?? [];
  assert.deepEqual(merges.map(({ sha }) => sha), [git(repo, "rev-parse", "HEAD")], JSON.stringify(merges));
  assert.deepEqual(merges[0].resolved, []);
  assert.deepEqual(merges[0].pbResolved, ["CHANGELOG.md"]);
  assert.equal(handResolved(readUnit(repo)), null);
  assert.deepEqual(mergesNeedingReview(readUnit(repo), []), []);
  const schema = JSON.parse(readFileSync(new URL("../../contracts/schemas/unit.schema.json", import.meta.url), "utf8"));
  assert.equal(schema.properties.baseMerges.items.properties.pbResolved?.type, "array", "the unit schema names the record");
});

test("a CHANGELOG merged by hand to anything but pb's union stays resolved by hand", () => {
  const repo = unitBehindAChangelogEntry();
  git(repo, "fetch", "-q", "origin");
  assert.throws(() => git(repo, "merge", "-q", "--no-commit", "origin/main"), undefined, "the CHANGELOG conflicts, resolved by hand below");
  writeFileSync(join(repo.dir, "CHANGELOG.md"), changelog("- Base fix.", "- Unit fix."));
  git(repo, "commit", "-q", "-a", "-m", "a base merge resolved by hand");
  const byHand = git(repo, "rev-parse", "HEAD");
  pushFromSecondClone(repo, "other.txt");

  ok(pb(repo, "unit", "status"));

  const merge = (readUnit(repo).baseMerges ?? []).find(({ sha }) => sha === byHand);
  assert.deepEqual(merge?.resolved, ["CHANGELOG.md"], JSON.stringify(readUnit(repo).baseMerges));
  assert.match(handResolved(readUnit(repo)), /CHANGELOG\.md/);
});

// A record an older pb wrote names pb's union among the files resolved by hand: pb judges it again the next time it reads
// the unit's merges, so a unit caught in the loop gets out of it.
test("a base merge an older pb recorded with its own union as resolved by hand is judged again", () => {
  const repo = unitBehindAChangelogEntry();
  ok(pb(repo, "unit", "status"));
  const union = git(repo, "rev-parse", "HEAD");
  writeFileSync(unitPath(repo), `${JSON.stringify({ ...readUnit(repo), baseMerges: [{ sha: union, resolved: ["CHANGELOG.md"] }] }, null, 2)}\n`);
  pushFromSecondClone(repo, "other.txt");

  ok(pb(repo, "unit", "status"));

  const merge = readUnit(repo).baseMerges.find(({ sha }) => sha === union);
  assert.deepEqual(merge, { sha: union, resolved: [], pbResolved: ["CHANGELOG.md"] });
  assert.equal(handResolved(readUnit(repo)), null);
});

// Live: the unit was on its fifth Mend. Every Mend's run open took the moved base in first (base first), pb kept both
// CHANGELOG entries, and that merge asked for the next Mend. With the base moving on, it never ended.
test("the loop: the base moves, pb's union merge, a Mend's run open takes the base in again, it moves again: no review is ever due", () => {
  const repo = unitBehindAChangelogEntry();
  ok(pb(repo, "unit", "status"));
  writeFileSync(join(repo.dir, "CHANGELOG.md"), changelog("- Unit fix.", "- Base fix.", "- Unit fix 2."));
  git(repo, "commit", "-q", "-am", "the unit's next entry");
  pushFromSecondClone(repo, "CHANGELOG.md", changelog("- Base fix.", "- Base fix 2."));
  writeFileSync(join(repo.dir, ".pairingbuddy", "task.json"), JSON.stringify({ description: "Mend 1 in x: the full suite fails at HEAD abcdef1" }));

  const opened = pbWithEnv(repo, { PAIRINGBUDDY_GATE_POLICY: "auto" }, "run", "open", "--kind", "code");

  assert.equal(opened.code, 0, outputOf(opened));
  assert.match(git(repo, "log", "-1", "--format=%B"), /kept both sides' entries in CHANGELOG\.md/, "run open's base first made pb's union merge");
  assert.equal(readUnit(repo).baseMerges.length, 2, JSON.stringify(readUnit(repo).baseMerges));
  assert.deepEqual(mergesNeedingReview(readUnit(repo), []), [], JSON.stringify(readUnit(repo).baseMerges));
  ok(pb(repo, "run", "end"));
  writeFileSync(join(repo.dir, "CHANGELOG.md"), readFileSync(join(repo.dir, "CHANGELOG.md"), "utf8").replace("- Base fix 2.", "- Base fix 2.\n- Unit fix 3."));
  git(repo, "commit", "-q", "-am", "the unit's third entry");
  pushFromSecondClone(repo, "CHANGELOG.md", changelog("- Base fix.", "- Base fix 2.", "- Base fix 3."));

  ok(pbWithEnv(repo, { PAIRINGBUDDY_GATE_POLICY: "auto" }, "unit", "status"));

  const merges = readUnit(repo).baseMerges;
  assert.equal(merges.length, 3, JSON.stringify(merges));
  assert.deepEqual(merges.map(({ resolved }) => resolved), [[], [], []], JSON.stringify(merges));
  assert.deepEqual(mergesNeedingReview(readUnit(repo), []), []);
  assert.equal(handResolved(readUnit(repo)), null);
  assert.doesNotMatch(ok(pbWithEnv(repo, { PAIRINGBUDDY_GATE_POLICY: "auto" }, "status", "--action")).action, /resolved by hand/);
});
