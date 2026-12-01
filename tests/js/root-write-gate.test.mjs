import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { assertAllowed, fixture, runGate } from "./gate-harness.mjs";
import { makeLedger, makeRepo } from "./workflow-fixture.mjs";

// A run root with an open unit whose worktree is a separate folder, both removed after the test.
function rootWithUnitWorktree(t, ledger = makeLedger()) {
  const repo = makeRepo({ ledger });
  const worktree = realpathSync(mkdtempSync(join(tmpdir(), "gate-worktree-")));
  t.after(() => {
    repo.cleanup();
    rmSync(worktree, { recursive: true, force: true });
  });
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ worktree }));
  mkdirSync(join(repo.dir, "src"), { recursive: true });
  return { root: repo.dir, worktree };
}

// Same as rootWithUnitWorktree, with the run's plan file written in the root checkout.
function rootWithPlanFile(t, content) {
  const planPath = "docs/plans/plan.md";
  const { root, worktree } = rootWithUnitWorktree(t, { ...makeLedger(), plan: { path: planPath, title: "Plan" } });
  mkdirSync(join(root, "docs", "plans"), { recursive: true });
  writeFileSync(join(root, planPath), content);
  return { root, worktree, planPath };
}

const toolCall = (cwd, tool_name, tool_input) => ({ ...fixture("pretooluse-workflow.json"), cwd, tool_name, tool_input });

async function denialOf(call) {
  const result = await runGate(call);
  assert.equal(result.code, 0, `the JSON deny form needs exit 0; stderr: ${result.stderr}`);
  assert.notEqual(result.stdout.trim(), "", `the gate gave a decision for a ${call.tool_name} call`);
  return JSON.parse(result.stdout).hookSpecificOutput;
}

// Scenario root-write-denied: during a run, a write aimed at the root checkout is denied and the reason names the worktree path.
const aimed = (root) => join(root, "src", "app.js");

const deniedRootWrites = [
  { name: "root Write to source file is denied with worktree path", tool: "Write", what: "a Write aimed at the root checkout", input: (root) => ({ file_path: aimed(root), content: "x\n" }) },
  { name: "root Edit to source file is denied with worktree path", tool: "Edit", what: "an Edit aimed at the root checkout", input: (root) => ({ file_path: aimed(root), old_string: "a", new_string: "b" }) },
  { name: "root Bash redirect write is denied with worktree path", tool: "Bash", what: "a Bash redirect into the root checkout", input: (root) => ({ command: `echo x > ${aimed(root)}` }) },
  { name: "root Bash tee write is denied with worktree path", tool: "Bash", what: "a Bash tee into the root checkout", input: (root) => ({ command: `echo x | tee ${aimed(root)}` }) },
  { name: "root Bash sed write is denied with worktree path", tool: "Bash", what: "a Bash sed into the root checkout", input: (root) => ({ command: `sed -i s/a/b/ ${aimed(root)}` }) },
];

for (const { name, tool, what, input } of deniedRootWrites) {
  test(name, async (t) => {
    const { root, worktree } = rootWithUnitWorktree(t);

    const { permissionDecision, permissionDecisionReason } = await denialOf(toolCall(root, tool, input(root)));

    assert.equal(permissionDecision, "deny", `${what} during a run is denied`);
    assert.ok(permissionDecisionReason.includes(worktree), `the reason names the worktree path ${worktree}: ${permissionDecisionReason}`);
  });
}

test("denial offers the worktree counterpart of the aimed path", async (t) => {
  const { root, worktree } = rootWithUnitWorktree(t);
  const counterpart = join(worktree, "src", "app.js");

  const { permissionDecisionReason } = await denialOf(toolCall(root, "Write", { file_path: join(root, "src", "app.js"), content: "x\n" }));

  assert.ok(permissionDecisionReason.includes(counterpart), `the reason offers ${counterpart}, the same path inside the worktree: ${permissionDecisionReason}`);
});

test("root write by a subagent is denied like the main context", async (t) => {
  const { root, worktree } = rootWithUnitWorktree(t);
  const subagentCall = { ...toolCall(root, "Write", { file_path: aimed(root), content: "x\n" }), agent_id: "agent-1", agent_type: "general-purpose" };

  const { permissionDecision, permissionDecisionReason } = await denialOf(subagentCall);

  assert.equal(permissionDecision, "deny", "a subagent's Write aimed at the root checkout during a run is denied");
  assert.ok(permissionDecisionReason.includes(worktree), `the reason names the worktree path ${worktree}: ${permissionDecisionReason}`);
});

// Scenario root-write-exemptions: writes the run needs still pass.
test("pairingbuddy write in root passes", async (t) => {
  const { root } = rootWithUnitWorktree(t);

  const result = await runGate(toolCall(root, "Write", { file_path: join(root, ".pairingbuddy", "human-guidance.json"), content: "{}\n" }));

  assertAllowed(result);
});

test("plan file edit in root passes", async (t) => {
  const { root, planPath } = rootWithPlanFile(t, "# Plan\n\n- [ ] Task 1: first\n  Notes: draft\n");

  const result = await runGate(toolCall(root, "Edit", { file_path: join(root, planPath), old_string: "Notes: draft", new_string: "Notes: final" }));

  assertAllowed(result);
});

test("another file in the plan folder is still denied", async (t) => {
  const { root, worktree, planPath } = rootWithPlanFile(t, "# Plan\n\n- [ ] Task 1: first\n");
  const other = join(root, "docs", "plans", "other.md");

  const { permissionDecision, permissionDecisionReason } = await denialOf(toolCall(root, "Write", { file_path: other, content: "x\n" }));

  assert.notEqual(other, join(root, planPath), "the fixture's other file is not the plan file");
  assert.equal(permissionDecision, "deny", "only the plan file is exempt, not the rest of its folder");
  assert.ok(permissionDecisionReason.includes(worktree), `the reason names the worktree path ${worktree}: ${permissionDecisionReason}`);
});

test("write inside worktree passes", async (t) => {
  const { root, worktree } = rootWithUnitWorktree(t);

  const result = await runGate(toolCall(root, "Write", { file_path: join(worktree, "src", "app.js"), content: "x\n" }));

  assertAllowed(result);
});

test("exempt path still held to existing protections", async (t) => {
  const { root } = rootWithUnitWorktree(t);

  const { permissionDecision, permissionDecisionReason } = await denialOf(
    toolCall(root, "Write", { file_path: join(root, ".pairingbuddy", "run", "task", "ledger.json"), content: "{}\n" }),
  );

  assert.equal(permissionDecision, "deny", "a write under .pairingbuddy/run stays denied although .pairingbuddy/ is exempt from the root-write rule");
  assert.ok(permissionDecisionReason.includes(".pairingbuddy/run"), `the existing run-folder protection speaks: ${permissionDecisionReason}`);
});

// Scenario root-write-rule-scope: the rule applies only while a run is open and a worktree exists.
test("no run open root write not denied", async (t) => {
  const repo = makeRepo({ ledger: null });
  t.after(() => repo.cleanup());
  mkdirSync(join(repo.dir, "src"), { recursive: true });

  const result = await runGate(toolCall(repo.dir, "Write", { file_path: aimed(repo.dir), content: "x\n" }));

  assertAllowed(result);
});

test("unreadable unit.json denies a root write instead of switching the rule off", async (t) => {
  const { root } = rootWithUnitWorktree(t);
  const unitPath = join(root, ".pairingbuddy", "run", "unit.json");
  writeFileSync(unitPath, "{ not json");

  const { permissionDecision, permissionDecisionReason } = await denialOf(toolCall(root, "Write", { file_path: aimed(root), content: "x\n" }));

  assert.equal(permissionDecision, "deny", "a broken unit.json must not let a root write through");
  assert.ok(permissionDecisionReason.includes(unitPath), `the reason names the unreadable file ${unitPath}: ${permissionDecisionReason}`);
});

test("run without separate worktree writes pass", async (t) => {
  const repo = makeRepo({ ledger: makeLedger() });
  t.after(() => repo.cleanup());
  mkdirSync(join(repo.dir, "src"), { recursive: true });
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ worktree: repo.dir }));

  const result = await runGate(toolCall(repo.dir, "Write", { file_path: aimed(repo.dir), content: "x\n" }));

  assertAllowed(result);
});
