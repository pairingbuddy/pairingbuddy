// The live run of 2026-12-03: a RED sent back from GREEN rewrote a shared fixture, which broke ~30 tests outside the task.
// The safety net found the suite red and sent the run back to the build, whose recheck runs only the task's own tests,
// so it found nothing to open, ended, and the safety net was red again. Now the build that was sent back for a red suite
// ends only on a green full suite: pb hands it the failing tests, outside the task too, and it mends them. The same
// failures twice stop the run in plain words. Against the built stages and the real pb CLI.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

import { blockOf, runScript } from "./harness.mjs";
import { CLI, ROOT, STAGE_SCRIPT, agents, git, gitEnv, removeTempDirs, makeRepo, row } from "./real-cli-repo.mjs";
import { updateLedger } from "../../shared-node/ledger.mjs";

after(removeTempDirs);

const SAFETY_NET_SCRIPT = join(ROOT, "workflows", "code-safety-net.js");
const pb = (repo, ...args) => JSON.parse(execFileSync(process.execPath, [CLI, ...args], { cwd: repo.dir, encoding: "utf8", env: gitEnv() }));
const startNamed = (repo) => {
  const { action } = pb(repo, "status", "--action");
  const named = /pairingbuddy:(\S+) by name with the args \{"attempt":(\d+)/.exec(action);
  assert.ok(named, `pb names a stage to start: ${action}`);
  const [, name, attemptText] = named;
  const attempt = Number(attemptText);
  updateLedger(join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json"), (ledger) => ({ ...ledger, stage: { name, status: "active", runId: `wf_${name}_${attempt}`, attempt, startedAt: null } }));
  return { name, attempt };
};

const GOOD = "export const fixture = 'good fixture';\n";
const BROKEN = "export const fixture = 'rewritten';\n";

// A build that ended green on the task's own tests, then a commit that broke the shared fixture: the live state, a red
// suite whose failing test is outside the task.
async function builtThenBroken(mend) {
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
    if (role === "implement-tests") {
      repo.write("tests/a.mjs", id === "t0" ? "real t0\nplaceholder t1\n" : "real t0\nreal t1\n");
      return { commit_subject: `cover ${id}`, files_changed: ["tests/a.mjs"] };
    }
    if (role === "implement-code" && id === "-") {
      prompts.push(prompt);
      return mend(repo, prompts.length);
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

const stageArgs = (attempt) => ({ args: { attempt, pluginRoot: ROOT, task: { description: "the change" } } });

async function safetyNetThenBuild(repo, act) {
  assert.deepEqual(startNamed(repo), { name: "code-safety-net", attempt: 1 });
  const net = await runScript(SAFETY_NET_SCRIPT, { ...stageArgs(1), agent: agents(repo, act) });
  assert.equal(net.result.sentBack, "code-tdd", JSON.stringify(net.result));
  assert.deepEqual(startNamed(repo), { name: "code-tdd", attempt: 2 });
  return runScript(STAGE_SCRIPT, { ...stageArgs(2), agent: agents(repo, act) });
}

test("a build sent back for a red suite gets the failing tests outside the task, mends them, and the safety net passes", async () => {
  const { repo, act, prompts } = await builtThenBroken((r) => {
    r.write("tests/fixture.mjs", GOOD);
    return { commit_subject: "put the shared fixture back", files_changed: ["tests/fixture.mjs"] };
  });
  const rebuilt = await safetyNetThenBuild(repo, act);
  assert.equal(rebuilt.result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.equal(prompts.length, 1, "one mend");
  const handed = blockOf(prompts[0], "failing_tests");
  assert.match(handed, /tests\/b\.mjs::older/, "the mend is handed the failing test by name");
  assert.match(git(repo.dir, "log", "-1", "--format=%s"), /^fix: put the shared fixture back$/);
  const ledger = repo.ledger();
  assert.equal(ledger.tests.full.passed, true, "the build ended on a green full suite");
  assert.equal(ledger.tests.full.stage, "code-tdd");

  assert.deepEqual(startNamed(repo), { name: "code-safety-net", attempt: 2 });
  const reviewed = await runScript(SAFETY_NET_SCRIPT, { ...stageArgs(2), agent: agents(repo, act) });
  assert.equal(reviewed.result.sentBack, undefined, JSON.stringify(reviewed.result));
  assert.equal(repo.ledger().stop, null, JSON.stringify(repo.ledger().stop));
  assert.equal(repo.ledger().stage.status, "done");
});

test("a mend that leaves the same tests failing twice stops in plain words, with no loop", async () => {
  const { repo, act, prompts } = await builtThenBroken((r, n) => {
    r.write("src.mjs", `the change\n// try ${n}\n`);
    return { commit_subject: "try to mend", files_changed: ["src.mjs"] };
  });
  const rebuilt = await safetyNetThenBuild(repo, act);
  const { stop } = repo.ledger();
  assert.ok(stop, "the run stopped");
  assert.equal(stop.code, "step-failed");
  assert.match(stop.why, /same tests/, JSON.stringify(stop));
  assert.match(stop.detail, /tests\/b\.mjs::older/);
  assert.ok(prompts.length <= 2, `at most two mend tries: ${prompts.length}`);
  assert.notEqual(rebuilt.result.stopReason, null);
  assert.equal(git(repo.dir, "show", "HEAD:src.mjs"), "the change", "no failed mend was committed");
});

test("a mend that changes nothing and says why stops when the same failures come back", async () => {
  const { repo, act, prompts } = await builtThenBroken(() => ({ commit_subject: "nothing", files_changed: [], ambiguity: "the fixture is outside what I may change" }));
  await safetyNetThenBuild(repo, act);
  const { stop } = repo.ledger();
  assert.ok(stop, "the run stopped");
  assert.match(stop.why, /same tests/, JSON.stringify(stop));
  assert.equal(prompts.length, 1, "no second mend for failures that did not move");
});

test("a build sent back whose full suite is green at finish ends with no mend", async () => {
  // The suite was red when the safety net ran, and the reopened test's GREEN fixed it: pb runs the suite at the build's end.
  const { repo, act, prompts } = await builtThenBroken(() => {
    throw new Error("no mend expected");
  });
  repo.write("tests/fixture.mjs", GOOD);
  git(repo.dir, "commit", "-q", "-am", "the fixture back before the safety net runs again");
  // A red full record at the safety net, on an older tree: the build reruns the suite and finds it green.
  updateLedger(join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json"), (ledger) => ({ ...ledger, stage: { name: "code-safety-net", status: "active", runId: "wf_n", attempt: 1, startedAt: null }, tests: { ...ledger.tests, full: { stage: "code-safety-net", attempt: 1, passed: false, runs: [{ runner: "fake", argv: [], exitCode: 1, timedOut: false, excerpt: "", failures: ["✖ tests/b.mjs::older"] }], head: "0", tree: "0" } } }));
  pb(repo, "stage", "back");
  assert.deepEqual(startNamed(repo), { name: "code-tdd", attempt: 2 });
  const rebuilt = await runScript(STAGE_SCRIPT, { ...stageArgs(2), agent: agents(repo, act) });
  assert.equal(rebuilt.result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.equal(prompts.length, 0);
  assert.equal(repo.ledger().tests.full.passed, true);
  assert.equal(repo.ledger().tests.full.stage, "code-tdd");
});
