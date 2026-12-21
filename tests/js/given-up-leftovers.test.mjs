// A stage attempt pb gives up on leaves nothing for the next one: every attempt starts from the last commit (the gate's
// start, shared-node/attempt-start.mjs). The live case, Task 115d2 (2026-12-05): an attempt ended with a GREEN's edits to
// cli/pb.mjs and shared-node/unit-worktree.mjs still in the tree; the next attempt ran every test with them there, recorded
// one covered (sha null) on them, and ended stopped asking the human whose they were. Here the attempt ends as a session's
// workflow that died mid-step (a step refused past its tries no longer stops the build). Against the built code-tdd
// stage, the real gate and the real pb CLI.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { runScript } from "./harness.mjs";
import { ROOT, STAGE_SCRIPT, agents, git, makeRepo, removeTempDirs, row } from "./real-cli-repo.mjs";
import { pb, startNamed } from "./built-then-broken.mjs";
import { updateLedger } from "../../shared-node/ledger.mjs";

after(removeTempDirs);

const ledgerPathOf = (repo) => join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json");
const status = (repo) => git(repo.dir, "status", "--porcelain", "--untracked-files=all").split("\n").filter((line) => line !== "" && !line.slice(3).startsWith(".pairingbuddy/"));
const committed = (repo, file) => git(repo.dir, "log", "--format=%H", "--", file) !== "";
const runAttempt = (repo, act, attempt) => runScript(STAGE_SCRIPT, { args: { attempt, pluginRoot: ROOT, task: { description: "the change" } }, agent: agents(repo, act) });

// t1 passes only while helper.mjs holds its helper: a test that can pass on an orphan edit.
function repoFor() {
  const repo = makeRepo({ taskType: "bug_fix" });
  repo.outcomes({ byContent: { t0: ["the change"], t1: ["the change"] }, needsFiles: { "tests/a.mjs::t1": [["tests/a.mjs", "real t1"], ["src.mjs", "the change"], ["helper.mjs", "help"]] } });
  updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, tree: { at: {} }, stages: [{ name: "intake", status: "done", attempt: 1 }, ...ledger.stages], gates: { "G:type": { source: "auto" }, "G:scenarios": { source: "auto" } } }));
  return repo;
}

// t1 may pass at once on t0's code, so its RED names the tiny change that breaks it.
const T1_MUTATION = { file: "src.mjs", diff: "-the change\n+broken\n" };

// The well-behaved build: each step does its job and lists what it changed. hooks change a step.
function stand(repo, hooks = {}) {
  const tries = {};
  const act = (role, key, prompt) => {
    const id = key.split(".")[2];
    const name = `${role} ${id}`;
    tries[name] = (tries[name] ?? 0) + 1;
    const hooked = hooks[role]?.(id, tries[name], key, prompt);
    if (hooked !== undefined) return hooked;
    if (role === "create-test-placeholders") {
      if (!readFileSync(join(repo.dir, "tests/a.mjs"), "utf8").includes("t0")) repo.write("tests/a.mjs", "placeholder t0\nplaceholder t1\n");
      return { commit_subject: "add placeholders", files_changed: ["tests/a.mjs"], tests: [row("t0"), row("t1")] };
    }
    if (role === "implement-tests") {
      repo.write("tests/a.mjs", id === "t0" ? "real t0\nplaceholder t1\n" : "real t0\nreal t1\n");
      return { commit_subject: `cover ${id}`, files_changed: ["tests/a.mjs"], ...(id === "t1" ? { mutation: T1_MUTATION } : {}) };
    }
    if (role === "implement-code") {
      repo.write("src.mjs", "the change\n");
      if (id === "t1") repo.write("helper.mjs", "export const help = 1;\n");
      return { commit_subject: `make ${id} pass`, files_changed: id === "t1" ? ["src.mjs", "helper.mjs"] : ["src.mjs"] };
    }
    if (role === "verify-test-coverage") return { status: "complete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 2, test_cases_total: 2, gaps: [] };
    if (role === "lens") return { ambiguity: null, not_checked: null, findings: [] };
    throw new Error(`unexpected agent ${role} ${key}`);
  };
  return { act, tries };
}

// The build got as far as t0's GREEN, whose agent wrote src.mjs and a helper, and the session's workflow died before the
// GREEN's checkpoint: the stage is active with no stop, and the edits are in the tree.
async function stoppedOnRefusedGreen() {
  const repo = repoFor();
  const s = stand(repo);
  for (const [role, key] of [["create-test-placeholders", "code-tdd.create-test-placeholders.-.r1.a1"], ["implement-tests", "code-tdd.implement-tests.t0.r1.a1"]]) {
    repo.artifact(key, s.act(role, key, ""));
    pb(repo, "checkpoint", "--step", role === "implement-tests" ? "red" : "placeholders", "--from", key);
  }
  repo.write("src.mjs", "msg: try 1 is not it\n");
  repo.write("helper.mjs", "export const help = 1;\n");
  repo.artifact("code-tdd.implement-code.t0.r1.a1", { commit_subject: "make t0 pass", files_changed: ["src.mjs", "helper.mjs"] });
  assert.equal(repo.ledger().stage.status, "active", "the stage is left active, with no stop");
  return repo;
}

// ---------- the case: the next attempt starts from the last commit ----------

test("real CLI: after a GREEN's workflow died with its edits in the tree and pb stage fail, the next attempt starts clean and finishes with nothing left uncommitted", async () => {
  const repo = await stoppedOnRefusedGreen();
  pb(repo, "stage", "fail");
  assert.deepEqual(startNamed(repo), { name: "code-tdd", attempt: 2 });
  assert.deepEqual(status(repo), [], "the start put the refused GREEN's edits away");
  const kept = repo.ledger().leftovers.at(-1);
  assert.deepEqual(kept.paths, ["helper.mjs", "src.mjs"]);
  assert.match(git(repo.dir, "diff", "HEAD", kept.ref, "--", "helper.mjs"), /\+export const help/, "and kept them at the ref");

  const s = stand(repo);
  const second = await runAttempt(repo, s.act, 2);

  assert.equal(second.result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.equal(repo.ledger().stages.at(-1).status, "done");
  assert.equal(s.tries["implement-code t1"], 1, "t1 got its own GREEN: no orphan helper covered it");
  assert.deepEqual(status(repo), []);
  assert.ok(committed(repo, "helper.mjs"), "t1's own GREEN wrote and committed its helper");
});

// An older pb's pb stage fail: the attempt closed as failed, its edits left in the tree.
function failWithoutPuttingAway(repo) {
  updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, stop: null, stages: [...ledger.stages, { name: "code-tdd", status: "failed", attempt: 1 }], stage: { ...ledger.stage, status: "failed" } }));
}

const selector = (id) => { const { runner_id, test_file, test_function } = row(id); return { runner_id, test_file, test_function }; };

// The exact live state: attempt 2 ran with the orphan, t1 was recorded covered with sha null, and the build stopped
// "uncommitted" on the orphan at its end.
function liveState(repo) {
  repo.write("tests/a.mjs", "real t0\nreal t1\n");
  repo.write("src.mjs", "the change\n");
  git(repo.dir, "add", "tests/a.mjs", "src.mjs");
  git(repo.dir, "commit", "-q", "-m", "t0 built");
  const sha = git(repo.dir, "rev-parse", "HEAD");
  repo.artifact("code-tdd.create-test-placeholders.-.r1.a2", { commit_subject: "x", files_changed: [], tests: [row("t0"), row("t1")] });
  repo.artifact("code-tdd.implement-code.t0.r1.a2", { commit_subject: "make t0 pass", files_changed: ["src.mjs"] });
  updateLedger(ledgerPathOf(repo), (ledger) => ({
    ...ledger,
    commits: [...ledger.commits, sha],
    tests: { ...ledger.tests, perTest: {
      t0: { selector: selector("t0"), red: { stage: "code-tdd", attempt: 2, done: true, sha }, green: { stage: "code-tdd", attempt: 2, done: true, sha } },
      t1: { selector: selector("t1"), covered: { stage: "code-tdd", attempt: 2, done: true, exitCodes: [0], timedOut: false, excerpt: "", head: sha, sha: null, after: { test_id: "t0", sha } } },
    } },
    stop: { reason: "uncommitted: build test by test: helper.mjs changed during the run, and no step of this stage listed it", seq: ledger.seq + 1, code: "uncommitted", why: "build test by test: helper.mjs changed during the run, and no step of this stage listed it", detail: "x", options: ["x"] },
  }));
}

test("real CLI: the live state heals on restart: the orphan is put away, the covered record with no commit is dropped, and t1 gets its own GREEN", async () => {
  const repo = await stoppedOnRefusedGreen();
  git(repo.dir, "checkout", "-q", "--", "src.mjs");
  failWithoutPuttingAway(repo);
  startNamed(repo);
  // The live attempt 2 ran under a pb that started it with the orphan still in the tree.
  repo.write("helper.mjs", "export const help = 1;\n");
  liveState(repo);
  assert.deepEqual(status(repo), ["?? helper.mjs"]);

  pb(repo, "stage", "fail");
  assert.deepEqual(startNamed(repo), { name: "code-tdd", attempt: 3 });

  assert.deepEqual(status(repo), [], "the orphan is put away at the start");
  assert.equal(repo.ledger().tests.perTest.t1, undefined, "t1's covered record had no commit, so it did not carry over");
  assert.equal(repo.ledger().tests.perTest.t0.green.done, true, "t0's committed records carried over");
  const s = stand(repo);
  const third = await runAttempt(repo, s.act, 3);

  assert.equal(third.result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.equal(s.tries["implement-code t1"], 1, "t1, covered only on the orphan, got its own GREEN");
  assert.ok(committed(repo, "helper.mjs"));
  assert.deepEqual(status(repo), []);
  assert.equal(repo.ledger().stages.at(-1).status, "done");
});

// ---------- a change no step listed: put away, never committed, never a stop ----------

test("real CLI: a stray file no step listed is put away at the build's end, never committed, and the build finishes", async () => {
  const repo = repoFor();
  const s = stand(repo, {
    "verify-test-coverage": () => {
      repo.write("stray.txt", "someone wrote this\n");
      return { status: "complete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 2, test_cases_total: 2, gaps: [] };
    },
  });
  const first = await runAttempt(repo, s.act, 1);
  assert.equal(first.result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.equal(repo.ledger().stages.at(-1).status, "done");
  assert.equal(committed(repo, "stray.txt"), false);
  assert.deepEqual(status(repo), []);
  assert.ok(repo.ledger().leftovers.some(({ paths }) => paths.includes("stray.txt")));
});

// ---------- no test closes while a change no step listed is in the tree ----------

test("real CLI: a change no step listed is put away before a RED runs, so the test is judged without it and covered", async () => {
  const repo = repoFor();
  repo.outcomes({ byContent: { t0: ["the change"], t1: ["the change"] } });
  const s = stand(repo, {
    "implement-tests": (id, tries) => {
      repo.write("tests/a.mjs", id === "t0" ? "real t0\nplaceholder t1\n" : "real t0\nreal t1\n");
      if (id === "t1" && tries === 1) repo.write("stray.txt", "not listed\n");
      return { commit_subject: `cover ${id}`, files_changed: ["tests/a.mjs"], ...(id === "t1" ? { mutation: T1_MUTATION } : {}) };
    },
  });
  const first = await runAttempt(repo, s.act, 1);
  assert.equal(first.result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.equal(s.tries["implement-tests t1"], 1, "no try spent on it");
  assert.equal(repo.ledger().tests.perTest.t1.covered?.done, true);
  assert.equal(committed(repo, "stray.txt"), false);
  assert.ok(repo.ledger().leftovers.some(({ paths }) => paths.includes("stray.txt")));
});
