// A step that renames or renumbers a file updates every reference to the old path in the same step. Live, 2026-12-25: a
// mend renumbered a decision record from 0030 to 0031 after a base merge brought another 0030, updated the links, and
// missed one test that opened the old path; the suite failed with ENOENT on it. pb now searches the tree for what still
// names the old path where the step pairs the rename (checkpoint.mjs planCommit), and refuses the step until each is
// pointed at the new one. Generic names only.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { CheckpointRefused, planCommit } from "../../shared-node/checkpoint.mjs";
import { conflictMendTask } from "../../shared-node/unit-end.mjs";
import { renamesBetween, renameLeftovers } from "../../shared-node/rename-leftovers.mjs";

const OLD = "docs/decisions/0007-x.md";
const NEW = "docs/decisions/0008-x.md";
const TEST_FILE = "tests/records.test.mjs";
// A record long enough that git pairs it with its renumbered copy, whose title alone changed.
const RECORD = (n) => `# ${n}. X\n\nStatus: accepted\n\n## Context\n\nRecords are kept as they were written.\n\n## Decision\n\nNo record is changed in place.\n`;

function repo(files) {
  const root = mkdtempSync(join(tmpdir(), "pb-rename-leftovers-"));
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("init", "-q", "-b", "feature");
  git("config", "user.name", "t");
  git("config", "user.email", "t@t");
  git("config", "commit.gpgsign", "false");
  for (const [path, text] of Object.entries(files)) write(root, path, text);
  git("add", ".");
  git("commit", "-q", "-m", "start");
  return { root, git };
}

function write(root, path, text) {
  mkdirSync(join(root, path, ".."), { recursive: true });
  writeFileSync(join(root, path), text);
}

function stepReturn(root, files) {
  const artifacts = join(root, ".pairingbuddy", "artifacts");
  mkdirSync(artifacts, { recursive: true });
  writeFileSync(join(artifacts, "k1.json"), JSON.stringify({ pb_key: "k1", files_changed: files, commit_subject: "renumber the record" }));
  return artifacts;
}

// The unit's record, a doc that links to it and a test that opens it by path.
const START = { [OLD]: RECORD(7), "docs/index.md": "- [X](decisions/0007-x.md)\n", [TEST_FILE]: `readFileSync("${OLD}");\n` };

function renumbered(root) {
  rmSync(join(root, OLD));
  write(root, NEW, RECORD(8));
}

test("a mend that renumbers a file and leaves a test on the old path is refused, naming the line and the new path", () => {
  const { root } = repo(START);
  renumbered(root);
  write(root, "docs/index.md", "- [X](decisions/0008-x.md)\n");
  const artifacts = stepReturn(root, [NEW, "docs/index.md"]);

  assert.throws(() => planCommit(root, artifacts, "mend", "k1"), (e) => e instanceof CheckpointRefused && e.message.includes(`${TEST_FILE}:1`) && e.message.includes(NEW) && e.message.includes(OLD) && !e.message.includes("docs/index.md:"));
});

test("the same renumber with every reference updated commits the new name, the old one and the updated files", () => {
  const { root } = repo(START);
  renumbered(root);
  write(root, "docs/index.md", "- [X](decisions/0008-x.md)\n");
  write(root, TEST_FILE, `readFileSync("${NEW}");\n`);
  const artifacts = stepReturn(root, [NEW, "docs/index.md", TEST_FILE]);

  const plan = planCommit(root, artifacts, "mend", "k1");

  assert.deepEqual([...plan.paths].sort(), [OLD, NEW, "docs/index.md", TEST_FILE].sort());
});

test("a line that names the old path beside the new one (a changelog's note of the rename) is no leftover", () => {
  const { root } = repo({ ...START, "CHANGELOG.md": "# Changelog\n" });
  renumbered(root);
  write(root, "docs/index.md", "- [X](decisions/0008-x.md)\n");
  write(root, TEST_FILE, `readFileSync("${NEW}");\n`);
  write(root, "CHANGELOG.md", "# Changelog\n- Renumber 0007-x.md to 0008-x.md\n");
  const artifacts = stepReturn(root, [NEW, "docs/index.md", TEST_FILE, "CHANGELOG.md"]);

  assert.ok(planCommit(root, artifacts, "mend", "k1").paths.includes(OLD));
});

test("a rename whose old name another file still has is not judged: a reference may be to that one", () => {
  const { root } = repo({ "docs/a/index.md": "a\n", "docs/b/index.md": "b\n", "docs/links.md": "see a/index.md\n" });
  rmSync(join(root, "docs/a/index.md"));
  write(root, "docs/c/index.md", "a\n");
  const artifacts = stepReturn(root, ["docs/c/index.md"]);

  assert.ok(planCommit(root, artifacts, "mend", "k1").paths.includes("docs/a/index.md"));
});

test("a step that may change only tests is not refused for a leftover it cannot reach", () => {
  const { root } = repo({ ...START, "tests/old-name.test.mjs": "x\n", "docs/tests.md": "run tests/old-name.test.mjs\n" });
  rmSync(join(root, "tests/old-name.test.mjs"));
  write(root, "tests/new-name.test.mjs", "x\n");
  const artifacts = stepReturn(root, ["tests/new-name.test.mjs"]);

  const plan = planCommit(root, artifacts, "refactor-step", "k1", { scope: { testDirectories: ["tests"], role: "refactor-tests" } });

  assert.ok(plan.paths.includes("tests/old-name.test.mjs"));
});

test("the renames a merge brought, and what still names their old paths, are read from git", () => {
  const { root, git } = repo(START);
  const before = git("rev-parse", "HEAD");
  git("mv", OLD, NEW);
  git("commit", "-q", "-m", "renumber");

  const renames = renamesBetween(root, before, "HEAD");

  assert.deepEqual(renames, [{ from: OLD, to: NEW }]);
  assert.deepEqual(renameLeftovers(root, renames), [{ from: OLD, to: NEW, lines: ["docs/index.md:1", `${TEST_FILE}:1`] }]);
});

test("a merge's Mend task names the renames it brought whose old paths are still named, and says to update them", () => {
  const { text } = conflictMendTask("U1", 1, { sha: "abcdef1234", target: "main", files: ["a.md"], renamed: [{ from: OLD, to: NEW, lines: [`${TEST_FILE}:1`] }] });

  assert.match(text, /0007-x\.md → docs\/decisions\/0008-x\.md/);
  assert.match(text, /tests\/records\.test\.mjs:1/);
  assert.match(text, /No line still names an old path/);
});

test("every Mend task says that a file it renames or renumbers takes every reference to its old path with it", () => {
  const { text } = conflictMendTask("U1", 1, { sha: "abcdef1234", target: "main", files: ["a.md"] });

  assert.match(text, /renames or renumbers takes every reference to its old path with it/);
});
