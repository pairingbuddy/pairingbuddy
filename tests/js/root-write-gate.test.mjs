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

const writeCall = (cwd, file_path) => ({ ...fixture("pretooluse-workflow.json"), cwd, tool_name: "Write", tool_input: { file_path, content: "x\n" } });

// Scenario root-write-denied: during a run, a write aimed at the root checkout is denied and the reason names the worktree path.
test("root Write to source file is denied with worktree path", async (t) => {
  const { root, worktree } = rootWithUnitWorktree(t);

  const result = await runGate(writeCall(root, join(root, "src", "app.js")));

  assert.equal(result.code, 0, `the JSON deny form needs exit 0; stderr: ${result.stderr}`);
  const { permissionDecision, permissionDecisionReason } = JSON.parse(result.stdout).hookSpecificOutput;
  assert.equal(permissionDecision, "deny", "a Write aimed at the root checkout during a run is denied");
  assert.ok(permissionDecisionReason.includes(worktree), `the reason names the worktree path ${worktree}: ${permissionDecisionReason}`);
});

test("root Edit to source file is denied with worktree path", async (t) => {
  const { root, worktree } = rootWithUnitWorktree(t);
  const edit = { ...writeCall(root, join(root, "src", "app.js")), tool_name: "Edit", tool_input: { file_path: join(root, "src", "app.js"), old_string: "a", new_string: "b" } };

  const result = await runGate(edit);

  assert.equal(result.code, 0, `the JSON deny form needs exit 0; stderr: ${result.stderr}`);
  const { permissionDecision, permissionDecisionReason } = JSON.parse(result.stdout).hookSpecificOutput;
  assert.equal(permissionDecision, "deny", "an Edit aimed at the root checkout during a run is denied");
  assert.ok(permissionDecisionReason.includes(worktree), `the reason names the worktree path ${worktree}: ${permissionDecisionReason}`);
});

const bashCall = (cwd, command) => ({ ...fixture("pretooluse-workflow.json"), cwd, tool_name: "Bash", tool_input: { command } });

async function denialOf(call) {
  const result = await runGate(call);
  assert.equal(result.code, 0, `the JSON deny form needs exit 0; stderr: ${result.stderr}`);
  assert.notEqual(result.stdout.trim(), "", `the gate gave a decision for: ${call.tool_input.command}`);
  return JSON.parse(result.stdout).hookSpecificOutput;
}

test("root Bash write by redirect tee or sed is denied with worktree path", async (t) => {
  const { root, worktree } = rootWithUnitWorktree(t);
  const target = join(root, "src", "app.js");
  const commands = { redirect: `echo x > ${target}`, tee: `echo x | tee ${target}`, sed: `sed -i s/a/b/ ${target}` };

  const denials = {};
  for (const [kind, command] of Object.entries(commands)) denials[kind] = await denialOf(bashCall(root, command));

  for (const [kind, { permissionDecision, permissionDecisionReason }] of Object.entries(denials)) {
    assert.equal(permissionDecision, "deny", `a Bash ${kind} into the root checkout during a run is denied`);
    assert.ok(permissionDecisionReason.includes(worktree), `the ${kind} reason names the worktree path ${worktree}: ${permissionDecisionReason}`);
  }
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
