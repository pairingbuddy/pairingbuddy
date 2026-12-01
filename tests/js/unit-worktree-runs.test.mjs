import { test } from "node:test";
import assert from "node:assert/strict";

// Placeholders created from the code scenarios artifact. Each one fails
// until its implementation exists. Never use { skip } here: the JS suite
// treats skipped tests as failures.

const PLACEHOLDER = "placeholder: not implemented";

// Scenario: resolve-unit-worktree

test("resolve-returns-open-unit-worktree", () => {
  assert.fail(PLACEHOLDER);
});

test("resolve-legacy-unit-uses-root", () => {
  assert.fail(PLACEHOLDER);
});

test("resolve-no-unit-uses-root", () => {
  assert.fail(PLACEHOLDER);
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
