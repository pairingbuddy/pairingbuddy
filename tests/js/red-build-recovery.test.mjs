import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "./pb-in-process.mjs";
import { join } from "node:path";

import { blockOf, runScript } from "./harness.mjs";
import { CLI, ROOT, STAGE_SCRIPT, agents, git, gitEnv, makeRepo, removeTempDirs, row } from "./real-cli-repo.mjs";
import { updateLedger } from "../../shared-node/ledger.mjs";

// The live run of 2026-12-02, recovered: the build ended "done" with a test red, and the safety net stopped after its
// five fixes all failed on that red. With one go-on (pb stage fail), the session follows pb status --action: the safety
// net finds the suite red before its first fix and sends the run back to the build, the build opens the failing test
// for its GREEN, and the safety net then runs on a green suite and finishes. No human step past the first.
after(removeTempDirs);

const SAFETY_NET_SCRIPT = join(ROOT, "workflows", "code-safety-net.js");
const pb = (repo, ...args) => JSON.parse(execFileSync(process.execPath, [CLI, ...args], { cwd: repo.dir, encoding: "utf8", env: gitEnv() }));
// What the Workflow hook writes as a stage starts: the stage pb status --action named, active at its attempt.
const startNamed = (repo) => {
  const { action } = pb(repo, "status", "--action");
  const named = /pairingbuddy:(\S+) by name with the args \{"attempt":(\d+)/.exec(action);
  assert.ok(named, `pb names a stage to start: ${action}`);
  const [, name, attemptText] = named;
  const attempt = Number(attemptText);
  updateLedger(join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json"), (ledger) => ({ ...ledger, stage: { name, status: "active", runId: `wf_${name}_${attempt}`, attempt, startedAt: null } }));
  return { name, attempt };
};

test("a build that ended red and a safety net out of fixes recover with one go-on", async () => {
  const repo = makeRepo();
  repo.outcomes({ byContent: { t0: ["the change"], t1: ["t1 code"] } });
  const greens = { t0: 0, t1: 0 };
  const order = [];
  const build = (role, key, prompt) => {
    const id = key.split(".")[2];
    order.push(key);
    if (role === "create-test-placeholders") {
      if (key.endsWith(".a1")) repo.write("tests/a.mjs", "placeholder t0\nplaceholder t1\n");
      return { commit_subject: "add placeholders", files_changed: key.endsWith(".a1") ? ["tests/a.mjs"] : [], tests: [row("t0"), row("t1")] };
    }
    if (role === "implement-tests") {
      repo.write("tests/a.mjs", id === "t0" ? "real t0\nplaceholder t1\n" : "real t0\nreal t1\n");
      return { commit_subject: `cover ${id}`, files_changed: ["tests/a.mjs"] };
    }
    if (role === "implement-code") {
      greens[id] += 1;
      if (greens[id] > 1) assert.match(blockOf(prompt, "previous_refusal"), /fails now/, "a reopened GREEN is told why");
      repo.write("src.mjs", "the change\nt1 code\n");
      return { commit_subject: `make ${id} pass`, files_changed: ["src.mjs"] };
    }
    if (role === "verify-test-coverage") return { status: "complete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 2, test_cases_total: 2, gaps: [] };
    if (role === "lens") return { ambiguity: null, not_checked: null, findings: [] };
    if (role === "update-documentation") return { ambiguity: "", notes: "", commit_subject: "docs: nothing", files_changed: [], no_change_reason: "no doc names this" };
    throw new Error(`unexpected agent ${role}`);
  };
  const ledgerPath = join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json");
  const built = await runScript(STAGE_SCRIPT, { args: { attempt: 1, pluginRoot: ROOT, task: { description: "the change" } }, agent: agents(repo, build) });
  assert.equal(built.result.stopReason, null);

  // The live state: a later commit left t0 red, and the safety net stopped at its fix cap.
  repo.write("src.mjs", "t1 code\n");
  git(repo.dir, "commit", "-q", "-am", "refactor: a change that broke t0");
  updateLedger(ledgerPath, (ledger) => ({
    ...ledger,
    stages: [{ name: "intake", status: "done", attempt: 1 }, ...ledger.stages],
    gates: { ...ledger.gates, "G:type": { source: "auto" }, "G:scenarios": { source: "auto" } },
    stage: { name: "code-safety-net", status: "active", runId: "wf_live", attempt: 1, startedAt: null },
    stop: { reason: "attempt-cap: stage code-safety-net rolled back 5 fix attempts, its cap of 5", seq: ledger.seq + 1, code: "attempt-cap" },
  }));

  // The one go-on.
  pb(repo, "stage", "fail");

  // The session follows pb status --action from here, with no human.
  assert.deepEqual(startNamed(repo), { name: "code-safety-net", attempt: 2 });
  const net = await runScript(SAFETY_NET_SCRIPT, { args: { attempt: 2, pluginRoot: ROOT, task: { description: "the change" } }, agent: agents(repo, build) });
  assert.equal(net.result.sentBack, "code-tdd", JSON.stringify(net.result));

  assert.deepEqual(startNamed(repo), { name: "code-tdd", attempt: 2 });
  const rebuilt = await runScript(STAGE_SCRIPT, { args: { attempt: 2, pluginRoot: ROOT, task: { description: "the change" } }, agent: agents(repo, build) });
  assert.equal(rebuilt.result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.equal(greens.t0, 2, "t0's GREEN ran again, told why");
  const reopenedGreen = order.indexOf("code-tdd.implement-code.t0.r1.a2");
  assert.ok(reopenedGreen >= 0, `the build opened t0 as it started, so its cycles built it: ${order.join(", ")}`);
  assert.equal(order.indexOf("code-tdd.verify-test-coverage.-.r1.a2"), -1, "the first pass's coverage check, which found no gap, is carried");

  assert.deepEqual(startNamed(repo), { name: "code-safety-net", attempt: 3 });
  const reviewed = await runScript(SAFETY_NET_SCRIPT, { args: { attempt: 3, pluginRoot: ROOT, task: { description: "the change" } }, agent: agents(repo, build) });
  assert.equal(reviewed.result.sentBack, undefined);
  const ledger = repo.ledger();
  assert.equal(ledger.stop, null, JSON.stringify(ledger.stop));
  assert.equal(ledger.stage.status, "done", "the safety net finished on a green suite");
  assert.equal(ledger.tests.full.passed, true);
});
