import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

// Scenario root-write-denied: during a run, a write aimed at the root checkout is denied and the reason names the worktree path.
test("root Write to source file is denied with worktree path", () => {
  assert.fail("not implemented");
});

test("root Edit to source file is denied with worktree path", () => {
  assert.fail("not implemented");
});

test("root Bash write by redirect tee or sed is denied with worktree path", () => {
  assert.fail("not implemented");
});

test("denial offers the worktree counterpart of the aimed path", () => {
  assert.fail("not implemented");
});

test("root write by a subagent is denied like the main context", () => {
  assert.fail("not implemented");
});

// Scenario root-write-exemptions: writes the run needs still pass.
test("pairingbuddy write in root passes", () => {
  assert.fail("not implemented");
});

test("plan tick in root plan file passes", () => {
  assert.fail("not implemented");
});

test("write inside worktree passes", () => {
  assert.fail("not implemented");
});

test("exempt path still held to existing protections", () => {
  assert.fail("not implemented");
});

// Scenario root-write-rule-scope: the rule applies only while a run is open and a worktree exists.
test("no run open root write not denied", () => {
  assert.fail("not implemented");
});

test("run without separate worktree writes pass", () => {
  assert.fail("not implemented");
});
