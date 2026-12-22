// A build that ended green on the task's own tests, then a commit that broke a shared fixture: the live state of
// 2026-12-03, a red full suite whose failing test is outside the task. Shared by the red-suite tests against the real CLI.
import { namedStart } from "./start-args.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./pb-in-process.mjs";
import { join } from "node:path";

import { runScript } from "./harness.mjs";
import { CLI, ROOT, STAGE_SCRIPT, agents, git, gitEnv, makeRepo, row } from "./real-cli-repo.mjs";
import { updateLedger } from "../../shared-node/ledger.mjs";

export const SAFETY_NET_SCRIPT = join(ROOT, "workflows", "code-safety-net.js");
export const pb = (repo, ...args) => JSON.parse(execFileSync(process.execPath, [CLI, ...args], { cwd: repo.dir, encoding: "utf8", env: gitEnv() }));
// A stage start through the real gate hook, as the session's Workflow call reaches it: the hook starts the attempt (and
// puts away what the run left uncommitted) or denies it. Returns { decision, text }.
export function gateStart(repo, name, attempt) {
  // The session's mode as the run already holds it, so a start through the gate keeps the run's gate policy.
  const mode = repo.ledger().policy?.mode || "default";
  const payload = { session_id: "e2e", cwd: repo.dir, tool_name: "Workflow", permission_mode: mode, tool_input: { name: `pairingbuddy:${name}`, args: { attempt, pluginRoot: ROOT, task: { description: "the change" } } } };
  const ran = spawnSync(process.execPath, [join(ROOT, "hooks", "gate-boot.mjs")], { input: JSON.stringify(payload), cwd: repo.dir, env: { ...gitEnv(), CLAUDE_PLUGIN_ROOT: ROOT }, encoding: "utf8" });
  const out = ran.stdout.trim() === "" ? {} : JSON.parse(ran.stdout).hookSpecificOutput ?? {};
  // With a human the start goes on to its prompt ("ask"), on pb's own args: the gate let it through.
  const decision = out.permissionDecision === "ask" && out.updatedInput !== undefined ? "allow" : out.permissionDecision;
  return { decision: decision ?? (ran.status === 0 ? "allow" : "deny"), text: `${out.permissionDecisionReason ?? ""}${ran.stderr}` };
}

// The stage pb status --action names, started through the real gate hook at the attempt it names.
export const startNamed = (repo) => {
  const { action } = pb(repo, "status", "--action");
  const named = namedStart(action, repo.dir);
  assert.ok(named, `pb names a stage to start: ${action}`);
  const { stage: name, args: { attempt } } = named;
  const started = gateStart(repo, name, attempt);
  assert.equal(started.decision, "allow", `the gate starts ${name} at attempt ${attempt}: ${started.text}`);
  updateLedger(join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json"), (ledger) => ({ ...ledger, stage: { ...ledger.stage, runId: `wf_${name}_${attempt}` } }));
  return { name, attempt };
};

export const GOOD = "export const fixture = 'good fixture';\n";
export const BROKEN = "export const fixture = 'rewritten';\n";

// A build that ended green on the task's own tests, then a commit that broke the shared fixture: the live state, a red
// suite whose failing test is outside the task.
export async function builtThenBroken(mend) {
  const repo = makeRepo();
  repo.write("tests/fixture.mjs", GOOD);
  repo.write("tests/b.mjs", 'import { fixture } from "./fixture.mjs";\n');
  git(repo.dir, "add", ".");
  git(repo.dir, "commit", "-q", "-m", "an older test that uses the fixture");
  repo.outcomes({ marks: true, byContent: { t0: ["the change"], t1: ["the change"] }, needsFiles: { "tests/b.mjs::older": [["tests/fixture.mjs", "good fixture"]] } });
  const prompts = [];
  const act = (role, key, prompt) => {
    const id = key.split(".")[2];
    if (role === "create-test-placeholders") {
      if (key.endsWith(".a1")) repo.write("tests/a.mjs", "placeholder t0\nplaceholder t1\n");
      return { commit_subject: "add placeholders", files_changed: key.endsWith(".a1") ? ["tests/a.mjs"] : [], tests: [row("t0"), row("t1")] };
    }
    // A mend: the code first, then the test side when the code left the same tests failing. role says which.
    if ((role === "implement-code" || role === "implement-tests") && id === "-") {
      prompts.push(prompt);
      return mend(repo, prompts.length, role);
    }
    if (role === "implement-tests") {
      repo.write("tests/a.mjs", id === "t0" ? "real t0\nplaceholder t1\n" : "real t0\nreal t1\n");
      return { commit_subject: `cover ${id}`, files_changed: ["tests/a.mjs"] };
    }
    if (role === "implement-code") {
      repo.write("src.mjs", "the change\n");
      return { commit_subject: `make ${id} pass`, files_changed: ["src.mjs"] };
    }
    if (role === "verify-test-coverage") return { status: "complete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 2, test_cases_total: 2, gaps: [] };
    if (role === "lens") return { ambiguity: null, not_checked: null, findings: [] };
    if (role === "update-documentation") return { ambiguity: "", notes: "", commit_subject: "docs: nothing", files_changed: [], no_change_reason: "no doc names this" };
    throw new Error(`unexpected agent ${role} ${key}`);
  };
  const built = await runScript(STAGE_SCRIPT, { args: { attempt: 1, pluginRoot: ROOT, task: { description: "the change" } }, agent: agents(repo, act) });
  assert.equal(built.result.stopReason, null, JSON.stringify(repo.ledger().stop));
  repo.write("tests/fixture.mjs", BROKEN);
  git(repo.dir, "commit", "-q", "-am", "test: a RED that rewrote the shared fixture");
  updateLedger(join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json"), (ledger) => ({
    ...ledger,
    stages: [{ name: "intake", status: "done", attempt: 1 }, ...ledger.stages],
    gates: { ...ledger.gates, "G:type": { source: "auto" }, "G:scenarios": { source: "auto" } },
  }));
  return { repo, act, prompts };
}

export const stageArgs = (attempt) => ({ args: { attempt, pluginRoot: ROOT, task: { description: "the change" } } });

