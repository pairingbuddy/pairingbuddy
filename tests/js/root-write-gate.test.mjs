import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { fixture, runGate } from "./gate-harness.mjs";
import { makeRepo } from "./workflow-fixture.mjs";

// A run root with an open unit whose worktree is a separate folder, both removed after the test.
function rootWithUnitWorktree(t) {
  const repo = makeRepo();
  const worktree = realpathSync(mkdtempSync(join(tmpdir(), "gate-worktree-")));
  t.after(() => {
    repo.cleanup();
    rmSync(worktree, { recursive: true, force: true });
  });
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ worktree }));
  mkdirSync(join(repo.dir, "src"), { recursive: true });
  return { root: repo.dir, worktree };
}

const toolCall = (cwd, tool_name, tool_input) => ({ ...fixture("pretooluse-workflow.json"), cwd, tool_name, tool_input });

async function denialOf(call) {
  const result = await runGate(call);
  assert.equal(result.code, 0, `the JSON deny form needs exit 0; stderr: ${result.stderr}`);
  assert.notEqual(result.stdout.trim(), "", `the gate gave a decision for a ${call.tool_name} call`);
  return JSON.parse(result.stdout).hookSpecificOutput;
}

// Scenario root-write-denied: during a run, a write aimed at the root checkout is denied and the reason names the worktree path.
test("root Write to source file is denied with worktree path", async (t) => {
  const { root, worktree } = rootWithUnitWorktree(t);

  const { permissionDecision, permissionDecisionReason } = await denialOf(toolCall(root, "Write", { file_path: join(root, "src", "app.js"), content: "x\n" }));

  assert.equal(permissionDecision, "deny", "a Write aimed at the root checkout during a run is denied");
  assert.ok(permissionDecisionReason.includes(worktree), `the reason names the worktree path ${worktree}: ${permissionDecisionReason}`);
});

test("root Edit to source file is denied with worktree path", async (t) => {
  const { root, worktree } = rootWithUnitWorktree(t);

  const { permissionDecision, permissionDecisionReason } = await denialOf(toolCall(root, "Edit", { file_path: join(root, "src", "app.js"), old_string: "a", new_string: "b" }));

  assert.equal(permissionDecision, "deny", "an Edit aimed at the root checkout during a run is denied");
  assert.ok(permissionDecisionReason.includes(worktree), `the reason names the worktree path ${worktree}: ${permissionDecisionReason}`);
});

test("root Bash redirect write is denied with worktree path", async (t) => {
  const { root, worktree } = rootWithUnitWorktree(t);

  const { permissionDecision, permissionDecisionReason } = await denialOf(toolCall(root, "Bash", { command: `echo x > ${join(root, "src", "app.js")}` }));

  assert.equal(permissionDecision, "deny", "a Bash redirect into the root checkout during a run is denied");
  assert.ok(permissionDecisionReason.includes(worktree), `the reason names the worktree path ${worktree}: ${permissionDecisionReason}`);
});

test("root Bash tee write is denied with worktree path", async (t) => {
  const { root, worktree } = rootWithUnitWorktree(t);

  const { permissionDecision, permissionDecisionReason } = await denialOf(toolCall(root, "Bash", { command: `echo x | tee ${join(root, "src", "app.js")}` }));

  assert.equal(permissionDecision, "deny", "a Bash tee into the root checkout during a run is denied");
  assert.ok(permissionDecisionReason.includes(worktree), `the reason names the worktree path ${worktree}: ${permissionDecisionReason}`);
});

test("root Bash sed write is denied with worktree path", async (t) => {
  const { root, worktree } = rootWithUnitWorktree(t);

  const { permissionDecision, permissionDecisionReason } = await denialOf(toolCall(root, "Bash", { command: `sed -i s/a/b/ ${join(root, "src", "app.js")}` }));

  assert.equal(permissionDecision, "deny", "a Bash sed into the root checkout during a run is denied");
  assert.ok(permissionDecisionReason.includes(worktree), `the reason names the worktree path ${worktree}: ${permissionDecisionReason}`);
});

test("denial offers the worktree counterpart of the aimed path", async (t) => {
  const { root, worktree } = rootWithUnitWorktree(t);
  const counterpart = join(worktree, "src", "app.js");

  const { permissionDecisionReason } = await denialOf(toolCall(root, "Write", { file_path: join(root, "src", "app.js"), content: "x\n" }));

  assert.ok(permissionDecisionReason.includes(counterpart), `the reason offers ${counterpart}, the same path inside the worktree: ${permissionDecisionReason}`);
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
