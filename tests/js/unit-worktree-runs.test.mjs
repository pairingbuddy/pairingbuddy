import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
  const withoutUnit = mkdtempSync(join(tmpdir(), "pb-unit-worktree-"));
  t.after(() => rmSync(withoutUnit, { recursive: true, force: true }));
  const withBrokenUnit = mkdtempSync(join(tmpdir(), "pb-unit-worktree-"));
  t.after(() => rmSync(withBrokenUnit, { recursive: true, force: true }));
  mkdirSync(join(withBrokenUnit, ".pairingbuddy", "run"), { recursive: true });
  writeFileSync(join(withBrokenUnit, ".pairingbuddy", "run", "unit.json"), "{ not json");

  const noUnitDirectory = resolveRunDirectory(withoutUnit);
  const brokenUnitDirectory = resolveRunDirectory(withBrokenUnit);

  assert.equal(noUnitDirectory, withoutUnit, "with no open unit the resolver returns the run root");
  assert.equal(brokenUnitDirectory, withBrokenUnit, "with an unreadable unit record the resolver returns the run root");
});

test("resolve-from-worktree-cwd", () => {
  assert.fail(PLACEHOLDER);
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
