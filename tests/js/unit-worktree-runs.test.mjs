import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bindSession, findSessionRoot, sessionsDirectory } from "../../shared-node/run-root.mjs";
import { resolveRunDirectory } from "../../shared-node/unit-worktree.mjs";

// Placeholders created from the code scenarios artifact. Each one fails
// until its implementation exists. Never use { skip } here: the JS suite
// treats skipped tests as failures.

const PLACEHOLDER = "placeholder: not implemented";

// A run root whose run/unit.json holds the given record, removed after the test.
const rootWithUnit = (t, record) => {
  const root = mkdtempSync(join(tmpdir(), "pb-unit-worktree-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, ".pairingbuddy", "run"), { recursive: true });
  writeFileSync(join(root, ".pairingbuddy", "run", "unit.json"), JSON.stringify(record));
  return root;
};

// Scenario: resolve-unit-worktree

test("resolve-returns-open-unit-worktree", (t) => {
  const worktree = join(tmpdir(), "pb-worktrees", "feat", "my-slug");
  const root = rootWithUnit(t, { unit: "x", branch: "feat/my-slug", worktree });

  const directory = resolveRunDirectory(root);

  assert.equal(directory, worktree, "the resolver returns the worktree path the open unit records, not the run root");
});

test("resolve-legacy-unit-uses-root", (t) => {
  const root = rootWithUnit(t, { unit: "x", branch: "feat/my-slug" });

  const directory = resolveRunDirectory(root);

  assert.equal(directory, root, "a unit opened the old way records no worktree, so the resolver returns the run root");
});

test("resolve-no-unit-uses-root", (t) => {
  const root = mkdtempSync(join(tmpdir(), "pb-unit-worktree-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const directory = resolveRunDirectory(root);

  assert.equal(directory, root, "with no open unit the resolver returns the run root");
});

test("resolve-unreadable-unit-uses-root", (t) => {
  const root = rootWithUnit(t, {});
  writeFileSync(join(root, ".pairingbuddy", "run", "unit.json"), "{ not json");

  const directory = resolveRunDirectory(root);

  assert.equal(directory, root, "with an unreadable unit record the resolver returns the run root");
});

test("resolve-from-worktree-cwd", (t) => {
  const worktree = mkdtempSync(join(tmpdir(), "pb-unit-worktree-top-"));
  t.after(() => rmSync(worktree, { recursive: true, force: true }));
  writeFileSync(join(worktree, ".git"), "gitdir: /repo/.git/worktrees/my-slug\n");
  const cwd = join(worktree, "src", "deep");
  mkdirSync(cwd, { recursive: true });
  const root = rootWithUnit(t, { unit: "x", branch: "feat/my-slug", worktree });
  const sessionId = `pb-test-${process.pid}-${Date.now()}`;
  t.after(() => rmSync(join(sessionsDirectory(), sessionId), { force: true }));
  bindSession(sessionId, root);

  const foundRoot = findSessionRoot(cwd, sessionId);
  const directory = resolveRunDirectory(foundRoot);

  assert.equal(foundRoot, root, "a verb run from inside the worktree finds the run root its session is bound to, not null");
  assert.equal(directory, worktree, "from that root the resolver gives the same worktree the cwd is in");
});

// Scenario: pb-commands-in-worktree

test("test-run-cwd-is-worktree", () => {
  assert.fail(PLACEHOLDER);
});

test("commit-runs-in-worktree", () => {
  assert.fail(PLACEHOLDER);
});

test("snapshot-and-checkpoint-in-worktree", () => {
  assert.fail(PLACEHOLDER);
});

test("legacy-unit-commands-in-root", () => {
  assert.fail(PLACEHOLDER);
});

// Scenario: state-stays-in-root

test("state-files-written-in-root", () => {
  assert.fail(PLACEHOLDER);
});

test("no-pairingbuddy-dir-in-worktree", () => {
  assert.fail(PLACEHOLDER);
});

// Scenario: workflows-spawn-in-worktree

test("agent-spawn-cwd-is-worktree", () => {
  assert.fail(PLACEHOLDER);
});

test("paths-root-is-worktree", () => {
  assert.fail(PLACEHOLDER);
});

test("workflow-legacy-unit-uses-root", () => {
  assert.fail(PLACEHOLDER);
});

// Scenario: setup-commands

test("setup-commands-run-in-new-worktree", () => {
  assert.fail(PLACEHOLDER);
});

test("setup-commands-run-once", () => {
  assert.fail(PLACEHOLDER);
});

test("setup-commands-absent-ok", () => {
  assert.fail(PLACEHOLDER);
});

test("setup-commands-config-validated", () => {
  assert.fail(PLACEHOLDER);
});

// Scenario: end-to-end-in-worktree

test("run-writes-only-in-worktree", () => {
  assert.fail(PLACEHOLDER);
});
