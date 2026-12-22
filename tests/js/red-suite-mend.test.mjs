// The live run of 2026-12-03: a RED sent back from GREEN rewrote a shared fixture, which broke ~30 tests outside the task.
// The safety net found the suite red and sent the run back to the build, whose recheck runs only the task's own tests,
// so it found nothing to open, ended, and the safety net was red again. Now the build that was sent back for a red suite
// ends only on a green full suite: pb hands it the failing tests, outside the task too, and it mends them. The same
// failures twice stop the run in plain words. Against the built stages and the real pb CLI.
import { STALL_AFTER } from "../../shared-node/limits.mjs";
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";

import { blockOf, runScript } from "./harness.mjs";
import { STAGE_SCRIPT, agents, git, removeTempDirs } from "./real-cli-repo.mjs";
import { updateLedger } from "../../shared-node/ledger.mjs";
import { GOOD, SAFETY_NET_SCRIPT, builtThenBroken, pb, stageArgs, startNamed } from "./built-then-broken.mjs";

after(removeTempDirs);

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

test("a mend that leaves the same tests failing in its code and in its tests stops in plain words, with no loop", async () => {
  const roles = [];
  const { repo, act, prompts } = await builtThenBroken((r, n, role) => {
    roles.push(role);
    const file = role === "implement-tests" ? "tests/c.mjs" : "src.mjs";
    r.write(file, `the change\n// try ${n}\n`);
    return { commit_subject: "try to mend", files_changed: [file] };
  });
  const rebuilt = await safetyNetThenBuild(repo, act);
  const { stop } = repo.ledger();
  assert.ok(stop, "the run stopped");
  assert.equal(stop.code, "tests-red");
  assert.match(stop.why, /same tests/, JSON.stringify(stop));
  assert.match(stop.detail, /in its code and in its tests/);
  assert.match(stop.detail, /tests\/b\.mjs::older/);
  assert.deepEqual([...new Set(roles)], ["implement-code", "implement-tests"], "the test side had its turn before the stop");
  assert.ok(prompts.length <= 2 * STALL_AFTER, `each way tries until its tries stall: ${prompts.length}`);
  assert.notEqual(rebuilt.result.stopReason, null);
  assert.equal(git(repo.dir, "show", "HEAD:src.mjs"), "the change", "no failed mend was committed");
  assert.deepEqual(git(repo.dir, "status", "--porcelain", "--untracked-files=all").split("\n").filter((line) => line !== "" && !line.slice(3).startsWith(".pairingbuddy/")), [], "the given-up tries were put away");
});

test("a mend that changes nothing and says why hands the test side its turn, then stops when the same failures come back", async () => {
  const { repo, act, prompts } = await builtThenBroken(() => ({ commit_subject: "nothing", files_changed: [], ambiguity: "the fixture is outside what I may change" }));
  await safetyNetThenBuild(repo, act);
  const { stop } = repo.ledger();
  assert.ok(stop, "the run stopped");
  assert.match(stop.why, /same tests/, JSON.stringify(stop));
  assert.equal(prompts.length, 2, "one mend each way, none for failures that did not move");
});

test("a failure the code mend cannot move is mended on the test side, and the build ends green", async () => {
  const roles = [];
  const { repo, act } = await builtThenBroken((r, n, role) => {
    roles.push(role);
    if (role === "implement-code") return { commit_subject: "nothing", files_changed: [], ambiguity: "the failing test is a fixture, not code" };
    r.write("tests/fixture.mjs", GOOD);
    return { commit_subject: "put the shared fixture back", files_changed: ["tests/fixture.mjs"] };
  });
  const rebuilt = await safetyNetThenBuild(repo, act);
  assert.equal(rebuilt.result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.deepEqual(roles, ["implement-code", "implement-tests"]);
  assert.equal(repo.ledger().tests.full.passed, true);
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
