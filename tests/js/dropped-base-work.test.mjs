// A merge that names the base as its second parent yet keeps none of the base's changes (as if every file took "ours")
// would revert the base's work once pushed (live, 2026-12-24: a take-in merge differed from its first parent by 6 lines
// and from the base by 247 files, and pb recorded it as done). The check (shared-node/dropped-base-work.mjs): every file
// where the merge differs from its base side must be one the unit itself changed since the fork; any other file means the
// merge dropped base work. Read from real temp repos.
import "./isolated-tmpdir.mjs";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DROPPED_SHOWN, baseHunkLost, diffHunks, droppedBaseMerges, droppedBaseWork, droppedFiles } from "../../shared-node/dropped-base-work.mjs";
import { MEND_CONTEXT, conflictMendTask } from "../../shared-node/unit-end.mjs";

const ISOLATED = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

// A repo on main with a.txt and shared.txt, a unit branch "unit" that changes shared.txt, and main moved on with
// base1.txt, base2.txt and its own change to a.txt. Left on the unit branch, nothing merged yet.
function forkedRepo() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "pb-dropped-")));
  const git = (...args) => execFileSync("git", args, { cwd: dir, env: ISOLATED, encoding: "utf8" }).trim();
  const write = (file, text) => writeFileSync(join(dir, file), text);
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.com");
  git("config", "commit.gpgsign", "false");
  write("a.txt", "a\n");
  write("shared.txt", "one\ntwo\nthree\n");
  git("add", ".");
  git("commit", "-q", "-m", "start");
  const fork = git("rev-parse", "HEAD");
  git("switch", "-q", "-c", "unit");
  write("shared.txt", "one\ntwo (unit)\nthree\n");
  git("commit", "-q", "-am", "unit change");
  git("switch", "-q", "main");
  write("base1.txt", "b1\n");
  write("base2.txt", "b2\n");
  write("a.txt", "a (base)\n");
  git("add", ".");
  git("commit", "-q", "-m", "base work");
  const baseTip = git("rev-parse", "HEAD");
  git("switch", "-q", "unit");
  return { dir, git, write, fork, baseTip };
}

// Every place a Mend is told how to resolve says it plainly: keep both sides' intent, never take one whole side, and a
// file the unit did not change takes the base's version.
describe("the Mend's words", () => {
  const merge = { sha: "a".repeat(40), target: "origin/main", files: ["shared.txt"] };
  const lenses = JSON.parse(readFileSync(new URL("../../contracts/lenses.json", import.meta.url), "utf8"));
  const codeMend = lenses.rows.find(({ taskTypes }) => (taskTypes ?? []).includes("code_mend"));
  const skill = readFileSync(new URL("../../skills/coding/SKILL.md", import.meta.url), "utf8");
  for (const [name, text] of [
    ["the Mend task", conflictMendTask("U", 1, merge).text],
    ["the Mend's context with no plan", MEND_CONTEXT],
    ["the code mend review's brief", JSON.stringify(codeMend)],
    ["the coding skill", skill],
  ]) {
    test(name, () => {
      assert.match(text, /never resolve(s)? by taking one whole side/i);
      assert.match(text, /a file the unit did not change takes the base's version/i);
    });
  }
});

describe("droppedFiles", () => {
  test("every file that differs from the base side is one the unit changed: nothing dropped", () => {
    assert.deepEqual(droppedFiles({ differsFromBase: ["shared.txt"], unitChanged: ["shared.txt", "x.txt"] }), { files: [], count: 0 });
  });

  test("a file the unit never changed that still differs from the base side is dropped base work", () => {
    assert.deepEqual(droppedFiles({ differsFromBase: ["shared.txt", "a.txt", "base1.txt"], unitChanged: ["shared.txt"], baseChanged: ["shared.txt", "a.txt", "base1.txt"] }), { files: ["a.txt", "base1.txt"], count: 2 });
  });

  test("a file the base never changed since the fork is never dropped: only the merge itself made it differ", () => {
    assert.deepEqual(droppedFiles({ differsFromBase: ["layout.txt", "base1.txt"], unitChanged: [], baseChanged: ["base1.txt"] }), { files: ["base1.txt"], count: 1 });
  });

  test("a file whose base change the merge kept is never dropped", () => {
    assert.deepEqual(droppedFiles({ differsFromBase: ["matrix.txt"], unitChanged: [], baseChanged: ["matrix.txt"], lost: () => false }), { files: [], count: 0 });
  });

  test("a generated file the merge rebuilt is never counted", () => {
    assert.deepEqual(droppedFiles({ differsFromBase: ["dist/out.js"], unitChanged: [], isGenerated: (file) => file.startsWith("dist/") }), { files: [], count: 0 });
  });

  test("the list is bounded, the count is not", () => {
    const many = Array.from({ length: DROPPED_SHOWN + 5 }, (_, i) => `f${i}.txt`);
    const found = droppedFiles({ differsFromBase: many, unitChanged: [], baseChanged: many });
    assert.equal(found.count, DROPPED_SHOWN + 5);
    assert.equal(found.files.length, DROPPED_SHOWN);
  });
});

describe("baseHunkLost", () => {
  const added = (...lines) => ({ removed: [], added: lines });

  test("a hunk whose added lines the merge holds is kept, and one line the merge rewrote keeps it", () => {
    assert.equal(baseHunkLost([added("a", "b", "c")], ["x", "a", "b (fixed)", "c"]), false);
  });

  test("a hunk none of whose added lines the merge holds is lost", () => {
    assert.equal(baseHunkLost([added("a", "b")], ["x", "y"]), true);
  });

  test("blank and repeated lines never count twice", () => {
    assert.equal(baseHunkLost([added("}", "}", "", "new")], ["}"]), true);
  });

  test("a hunk that only removed lines is lost when the merge still holds them together", () => {
    assert.equal(baseHunkLost([{ removed: ["old 1", "old 2"], added: [] }], ["a", "old 1", "old 2"]), true);
    assert.equal(baseHunkLost([{ removed: ["old 1", "old 2"], added: [] }], ["a", "old 1"]), false);
  });

  test("no hunk to read (a binary file) is a loss", () => {
    assert.equal(baseHunkLost([], ["anything"]), true);
  });

  test("diffHunks reads a -U0 diff, a removed line that starts with dashes included", () => {
    const diff = ["diff --git a/f b/f", "--- a/f", "+++ b/f", "@@ -1 +1 @@", "-old", "+new", "@@ -5,0 +6 @@", "+--flag", "@@ -9 +9,0 @@", "---x"].join("\n");
    assert.deepEqual(diffHunks(diff), [{ removed: ["old"], added: ["new"] }, { removed: [], added: ["--flag"] }, { removed: ["--x"], added: [] }]);
  });
});

describe("droppedBaseWork on a real merge", () => {
  test("a good merge keeps the base's work: nothing dropped", () => {
    const { git } = forkedRepo();
    git("merge", "-q", "--no-edit", "main");

    assert.equal(droppedBaseWork(git("rev-parse", "--show-toplevel"), git("rev-parse", "HEAD")), null);
  });

  test("a merge that took the unit's side of everything dropped every file the unit never changed", () => {
    const { dir, git, baseTip } = forkedRepo();
    const own = git("rev-parse", "HEAD");
    git("merge", "-q", "-s", "ours", "--no-edit", "main");
    const merge = git("rev-parse", "HEAD");

    const found = droppedBaseWork(dir, merge);

    assert.deepEqual(found, { sha: merge, firstParent: own, base: baseTip, files: ["a.txt", "base1.txt", "base2.txt"], count: 3 });
  });

  test("a merge where the unit changed the same file as the base and kept its own version is fine", () => {
    const { dir, git, write } = forkedRepo();
    git("switch", "-q", "main");
    write("shared.txt", "one\ntwo (base)\nthree\n");
    git("commit", "-q", "-am", "base changes shared too");
    git("switch", "-q", "unit");
    assert.throws(() => git("merge", "-q", "--no-edit", "main"), "the shared file conflicts");
    git("checkout", "--ours", "--", "shared.txt");
    git("add", "shared.txt");
    git("commit", "-q", "--no-edit");

    assert.equal(droppedBaseWork(dir, git("rev-parse", "HEAD")), null);
  });

  // Live, 2026-12-26 (pb gap 16, merge 8beccae): the merge added a test file of its own and fixed one line of a test file
  // the base added, and pb read both as base work dropped, "as if every file took the unit's side". Only a change the
  // base made since the fork can be dropped, and only when the merge lost it.
  test("a file the merge itself added, in neither parent, is never dropped base work", () => {
    const { dir, git, write } = forkedRepo();
    git("merge", "-q", "--no-commit", "--no-edit", "main");
    write("layout.txt", "the merge's own file\n");
    git("add", "layout.txt");
    git("commit", "-q", "--no-edit");

    assert.equal(droppedBaseWork(dir, git("rev-parse", "HEAD")), null);
  });

  test("a file the base added whose one line the merge fixed keeps the base's work", () => {
    const { dir, git, write } = forkedRepo();
    git("switch", "-q", "main");
    const matrix = Array.from({ length: 12 }, (_, i) => `line ${i}`);
    write("matrix.txt", `${matrix.join("\n")}\n`);
    git("add", "matrix.txt");
    git("commit", "-q", "-m", "base adds the matrix");
    git("switch", "-q", "unit");
    git("merge", "-q", "--no-commit", "--no-edit", "main");
    write("matrix.txt", `${matrix.map((line, i) => (i === 5 ? "line 5, fixed by the merge" : line)).join("\n")}\n`);
    git("add", "matrix.txt");
    git("commit", "-q", "--no-edit");

    assert.equal(droppedBaseWork(dir, git("rev-parse", "HEAD")), null);
  });

  test("a merge that took back one of the base's changes in a file, keeping the others, dropped that file", () => {
    const { dir, git, write } = forkedRepo();
    const long = Array.from({ length: 20 }, (_, i) => `row ${i}`);
    git("switch", "-q", "main");
    write("long.txt", `${long.join("\n")}\n`);
    git("add", "long.txt");
    git("commit", "-q", "-m", "long file");
    git("switch", "-q", "unit");
    git("merge", "-q", "--no-edit", "main");
    const fork = git("rev-parse", "HEAD");
    git("switch", "-q", "main");
    write("long.txt", `${long.map((line, i) => (i === 2 ? "row 2 (base)" : i === 17 ? "row 17 (base)" : line)).join("\n")}\n`);
    git("commit", "-q", "-am", "base changes two far rows");
    git("switch", "-q", "unit");
    git("merge", "-q", "--no-commit", "--no-edit", "main");
    write("long.txt", `${long.map((line, i) => (i === 2 ? "row 2 (base)" : line)).join("\n")}\n`);
    git("add", "long.txt");
    git("commit", "-q", "--no-edit");
    const merge = git("rev-parse", "HEAD");

    const found = droppedBaseWork(dir, merge);

    assert.notEqual(fork, merge);
    assert.deepEqual(found?.files, ["long.txt"]);
  });

  test("a commit that is no merge is never read as one", () => {
    const { dir, git } = forkedRepo();

    assert.equal(droppedBaseWork(dir, git("rev-parse", "HEAD")), null);
  });
});

describe("droppedBaseMerges over the unit's range", () => {
  test("names the dropped merge on HEAD's line past the base the unit forked from", () => {
    const { dir, git, fork } = forkedRepo();
    git("merge", "-q", "-s", "ours", "--no-edit", "main");
    const merge = git("rev-parse", "HEAD");

    const found = droppedBaseMerges(dir, { baseSha: fork });

    assert.deepEqual(found.map(({ sha, count }) => ({ sha, count })), [{ sha: merge, count: 3 }]);
  });

  test("a later commit that restored the dropped files settles it", () => {
    const { dir, git, fork, baseTip } = forkedRepo();
    git("merge", "-q", "-s", "ours", "--no-edit", "main");
    git("checkout", baseTip, "--", "a.txt", "base1.txt", "base2.txt");
    git("commit", "-q", "-m", "restore the base's work");

    assert.deepEqual(droppedBaseMerges(dir, { baseSha: fork }), []);
  });

  test("a good merge in the range names nothing", () => {
    const { dir, git, fork } = forkedRepo();
    git("merge", "-q", "--no-edit", "main");

    assert.deepEqual(droppedBaseMerges(dir, { baseSha: fork }), []);
  });
});
