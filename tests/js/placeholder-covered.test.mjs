// pb's own build, Task 115d2 (2026-12-07): a test was recorded covered by existing tests (sha null) in one attempt. The
// next attempt's placeholders step moved its row to a new file, tests/js/reports-kept-tap.test.mjs, holding its
// placeholder, and left that file out of the suite list a pytest test guards. The covered record stood, so the build never
// wrote the test; the full suite failed on the placeholder and on the unlisted file at the very end, where the mend (code
// only) could fix neither, and the run stopped "the same tests still fail". Now a record holds only for the row it was
// made on, at a commit still in the branch; pb drops the rest and the test goes back to its RED; a new test file is
// checked by the tests that list its folder at the step that made it; and the mend gets a test-side turn. Against the
// built code-tdd stage and the real pb CLI.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";

import { runScript } from "./harness.mjs";
import { ROOT, STAGE_SCRIPT, agents, git, makeRepo, removeTempDirs, row } from "./real-cli-repo.mjs";
import { pb, startNamed } from "./built-then-broken.mjs";
import { updateLedger } from "../../shared-node/ledger.mjs";

after(removeTempDirs);

const ledgerPathOf = (repo) => join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json");
const status = (repo) => git(repo.dir, "status", "--porcelain", "--untracked-files=all").split("\n").filter((line) => line !== "" && !line.slice(3).startsWith(".pairingbuddy/"));
const runAttempt = (repo, act, attempt) => runScript(STAGE_SCRIPT, { args: { attempt, pluginRoot: ROOT, task: { description: "the change" } }, agent: agents(repo, act) });
const selectorOf = ({ runner_id, test_file, test_function }) => ({ runner_id, test_file, test_function });
const moved = { ...row("t1"), test_file: "tests/c.mjs" };
const REGISTRY = { test: "tests/registry.mjs::every_file_listed", dir: "tests", list: "tests/registry.txt" };
const GUARD = 'import { readdirSync } from "node:fs";\ntest("every_file_listed", () => {\n  const files = readdirSync("tests");\n});\n';

// t0 is built; t1 needs "t1 code" in src.mjs, lives in tests/c.mjs once moved, and a registry test lists tests/.
function repoWithRegistry() {
  const repo = makeRepo({ taskType: "bug_fix" });
  repo.write("tests/registry.mjs", GUARD);
  repo.write("tests/registry.txt", "tests/a.mjs\ntests/registry.mjs\n");
  git(repo.dir, "add", ".");
  git(repo.dir, "commit", "-q", "-m", "a guard that every test file is listed");
  repo.outcomes({ marks: true, byContent: { t0: ["the change"], t1: ["the change", "t1 code"] }, inFile: { t1: "tests/c.mjs" }, registry: REGISTRY });
  updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, tree: { at: {} }, stages: [{ name: "intake", status: "done", attempt: 1 }, ...ledger.stages], gates: { "G:type": { source: "auto" }, "G:scenarios": { source: "auto" } } }));
  return repo;
}

// The well-behaved build: each step does its job and lists what it changed. RED lists a new test file in the registry
// only once a refusal names it, as the live agent did not.
function stand(repo, { listsNewFile = "after-refusal" } = {}) {
  const tries = {};
  const prompts = {};
  const act = (role, key, prompt) => {
    const id = key.split(".")[2];
    const name = `${role} ${id}`;
    tries[name] = (tries[name] ?? 0) + 1;
    prompts[name] = [...(prompts[name] ?? []), prompt];
    if (role === "create-test-placeholders") return { commit_subject: "keep the rows", files_changed: [], tests: [row("t0"), moved] };
    if (role === "implement-tests") {
      repo.write("tests/c.mjs", "real t1\n");
      const list = listsNewFile === "always" || (listsNewFile === "after-refusal" && /registry\.txt/.test(prompt));
      if (list) repo.write("tests/registry.txt", "tests/a.mjs\ntests/c.mjs\ntests/registry.mjs\n");
      return { commit_subject: `cover ${id}`, files_changed: list ? ["tests/c.mjs", "tests/registry.txt"] : ["tests/c.mjs"] };
    }
    if (role === "implement-code") {
      repo.write("src.mjs", "the change\nt1 code\n");
      return { commit_subject: `make ${id} pass`, files_changed: ["src.mjs"] };
    }
    if (role === "verify-test-coverage") return { status: "complete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 2, test_cases_total: 2, gaps: [] };
    if (role === "lens") return { ambiguity: null, not_checked: null, findings: [] };
    throw new Error(`unexpected agent ${role} ${key}`);
  };
  return { act, tries, prompts };
}

// The exact live state at the stop: t0 built; t1 recorded covered by existing tests (sha null) on its old row in
// tests/a.mjs; then the placeholders step of attempt 2 moved its row to tests/c.mjs with its placeholder and left the
// file out of the registry; the build was sent back for a red suite and stopped "the same tests still fail".
function liveState(repo) {
  const base = git(repo.dir, "rev-parse", "HEAD");
  repo.write("tests/a.mjs", "real t0\n");
  repo.write("src.mjs", "the change\n");
  git(repo.dir, "add", "tests/a.mjs", "src.mjs");
  git(repo.dir, "commit", "-q", "-m", "t0 built");
  const t0 = git(repo.dir, "rev-parse", "HEAD");
  repo.write("tests/c.mjs", "placeholder t1\n");
  git(repo.dir, "add", "tests/c.mjs");
  git(repo.dir, "commit", "-q", "-m", "test: placeholder for t1");
  const placeholders = git(repo.dir, "rev-parse", "HEAD");
  repo.artifact("code-tdd.create-test-placeholders.-.r1.a2", { commit_subject: "test: placeholder for t1", files_changed: ["tests/c.mjs"], tests: [row("t0"), moved] });
  updateLedger(ledgerPathOf(repo), (ledger) => ({
    ...ledger,
    stage: { ...ledger.stage, attempt: 2 },
    sentBack: [{ from: "code-safety-net", to: "code-tdd", seq: 1 }],
    commits: [t0, placeholders],
    checkpoints: [{ step: "placeholders", key: "code-tdd.create-test-placeholders.-.r1.a2", committed: true, sha: placeholders, base }],
    tests: { ...ledger.tests, perTest: {
      t0: { selector: selectorOf(row("t0")), red: { stage: "code-tdd", attempt: 1, done: true, sha: t0 }, green: { stage: "code-tdd", attempt: 1, done: true, sha: t0 } },
      t1: { selector: selectorOf(row("t1")), red: { stage: "code-tdd", attempt: 1, done: false, sha: null, passed: true }, covered: { stage: "code-tdd", attempt: 1, done: true, exitCodes: [0], timedOut: false, excerpt: "", head: t0, sha: null, after: null, guard: "existing", existing: [{ test_file: "tests/a.mjs", test_function: "t0" }], reason: "t0 checks it" } },
    } },
    stop: { reason: "step-failed: the same tests still fail", seq: ledger.seq + 1, code: "step-failed", why: "build test by test: the same tests still fail", detail: "x", options: ["x"] },
  }));
}

test("real CLI: the live state heals on restart: the covered test on a moved row is rebuilt, its file gets listed, and the build finishes green with no question", async () => {
  const repo = repoWithRegistry();
  liveState(repo);

  pb(repo, "stage", "fail");
  assert.deepEqual(startNamed(repo), { name: "code-tdd", attempt: 3 });
  const state = pb(repo, "tdd", "state");
  assert.deepEqual(state.covered, [], "the record with no commit did not carry over to the attempt");
  const healed = repo.ledger().tests.healed.find(({ id }) => id === "t1");
  assert.match(healed.why, /covered record did not carry over to the attempt: it was recorded with no commit/);

  const s = stand(repo);
  const third = await runAttempt(repo, s.act, 3);

  assert.equal(third.result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.equal(repo.ledger().stop, null);
  assert.equal(s.tries["implement-tests t1"], 2, "RED wrote t1, was refused for the unlisted file, and listed it");
  assert.match(s.prompts["implement-tests t1"][1], /tests\/registry\.mjs/, "the refusal names the check that lists the folder");
  assert.match(git(repo.dir, "show", "HEAD:tests/registry.txt"), /tests\/c\.mjs/);
  assert.equal(repo.ledger().tests.perTest.t1.green.done, true, "t1 got its own GREEN");
  assert.equal(repo.ledger().tests.full.passed, true, "the build ended on a green full suite");
  assert.deepEqual(status(repo), []);
});

// ---------- the record paths: a record holds only for its row, at a commit in the branch ----------

function closedThenMoved(repo, covered) {
  repo.write("tests/a.mjs", "real t0\n");
  git(repo.dir, "commit", "-q", "-am", "t0 built");
  const t0 = git(repo.dir, "rev-parse", "HEAD");
  repo.artifact("code-tdd.create-test-placeholders.-.r1.a1", { commit_subject: "x", files_changed: [], tests: [row("t0"), moved] });
  updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, commits: [t0], tests: { ...ledger.tests, perTest: {
    t0: { selector: selectorOf(row("t0")), red: { done: true, sha: t0 }, green: { done: true, sha: t0 } },
    t1: { selector: selectorOf(row("t1")), covered: { done: true, sha: t0, ...covered } },
  } } }));
  return t0;
}

test("real CLI: pb tdd state drops a covered record made on a row the placeholders step has since moved", () => {
  const repo = repoWithRegistry();
  closedThenMoved(repo, {});

  const state = pb(repo, "tdd", "state");

  assert.deepEqual(state.covered, []);
  assert.deepEqual(state.healed.map(({ id }) => id), ["t1"]);
  assert.equal(repo.ledger().tests.perTest.t1.covered, undefined);
  assert.deepEqual(repo.ledger().tests.perTest.t0.green.done, true, "a record that holds stays");
  assert.equal(repo.ledger().tests.healed[0].why, state.healed[0].why, "why is kept in the ledger for the report");
});

test("real CLI: a test covered by existing tests whose own file now holds it (its placeholder) is dropped", () => {
  const repo = repoWithRegistry();
  const t0 = closedThenMoved(repo, { guard: "existing", existing: [{ test_file: "tests/a.mjs", test_function: "t0" }] });
  repo.artifact("code-tdd.create-test-placeholders.-.r1.a1", { commit_subject: "x", files_changed: [], tests: [row("t0"), row("t1")] });
  repo.write("tests/a.mjs", "real t0\nplaceholder t1\n");
  git(repo.dir, "commit", "-q", "-am", "the placeholder is back");
  assert.ok(t0);

  const state = pb(repo, "tdd", "state");

  assert.deepEqual(state.covered, []);
  assert.match(state.healed[0].why, /tests\/a\.mjs now holds t1 \(its placeholder, or a test of its own\)/);
});

// A record from an earlier attempt reaches the next only with its commit still in the branch (shared-node/attempt-start.mjs).
const failAndRestart = (repo) => {
  updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, stop: { reason: "step-failed: x", seq: ledger.seq + 1, code: "step-failed" } }));
  pb(repo, "stage", "fail");
  return startNamed(repo);
};

test("real CLI: a covered record with no commit on record does not carry over to the next attempt, so the test passes its RED again before it counts", () => {
  const repo = repoWithRegistry();
  closedThenMoved(repo, { sha: null });
  repo.artifact("code-tdd.create-test-placeholders.-.r1.a1", { commit_subject: "x", files_changed: [], tests: [row("t0"), row("t1")] });

  assert.deepEqual(failAndRestart(repo), { name: "code-tdd", attempt: 2 });

  assert.deepEqual(pb(repo, "tdd", "state").covered, []);
  assert.match(repo.ledger().tests.healed.at(-1).why, /recorded with no commit/);
});

test("real CLI: a GREEN whose commit is no longer in the branch does not carry over to the next attempt, and its RED does", () => {
  const repo = repoWithRegistry();
  repo.write("tests/a.mjs", "real t0\n");
  git(repo.dir, "commit", "-q", "-am", "t0 RED");
  const red = git(repo.dir, "rev-parse", "HEAD");
  repo.write("src.mjs", "the change\n");
  git(repo.dir, "commit", "-q", "-am", "t0 GREEN");
  const green = git(repo.dir, "rev-parse", "HEAD");
  git(repo.dir, "reset", "-q", "--hard", red);
  repo.artifact("code-tdd.create-test-placeholders.-.r1.a1", { commit_subject: "x", files_changed: [], tests: [row("t0")] });
  updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, commits: [red], tests: { ...ledger.tests, perTest: { t0: { selector: selectorOf(row("t0")), red: { done: true, sha: red }, green: { done: true, sha: green } } } } }));

  failAndRestart(repo);

  const state = pb(repo, "tdd", "state");
  assert.deepEqual(state.green, []);
  assert.deepEqual(state.red, ["t0"]);
  assert.match(repo.ledger().tests.healed.at(-1).why, new RegExp(`GREEN record did not carry over to the attempt: its commit ${green.slice(0, 12)} is no longer in the branch`));
});

test("real CLI: a RED that passes after an earlier GREEN and changes nothing is recorded covered on the commit it passed on, never with no sha", async () => {
  const repo = makeRepo({ taskType: "bug_fix" });
  repo.outcomes({ byContent: { t0: ["the change"], t1: ["the change"] } });
  updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, tree: { at: {} }, stages: [{ name: "intake", status: "done", attempt: 1 }, ...ledger.stages], gates: { "G:type": { source: "auto" }, "G:scenarios": { source: "auto" } } }));
  const s = stand(repo);
  const run = await runAttempt(repo, (role, key, prompt) => {
    const id = key.split(".")[2];
    if (role === "create-test-placeholders") {
      repo.write("tests/a.mjs", "placeholder t0\nplaceholder t1\n");
      return { commit_subject: "add placeholders", files_changed: ["tests/a.mjs"], tests: [row("t0"), row("t1")] };
    }
    // t0's RED writes both tests, so t1's RED has nothing left to write and passes on t0's GREEN.
    if (role === "implement-tests" && id === "t0") {
      repo.write("tests/a.mjs", "real t0\nreal t1\n");
      return { commit_subject: "cover t0", files_changed: ["tests/a.mjs"] };
    }
    if (role === "implement-tests") return { commit_subject: "nothing to write", files_changed: [], no_change_reason: "written already" };
    if (role === "implement-code") {
      repo.write("src.mjs", "the change\n");
      return { commit_subject: "make t0 pass", files_changed: ["src.mjs"] };
    }
    return s.act(role, key, prompt);
  }, 1);

  assert.equal(run.result.stopReason, null, JSON.stringify(repo.ledger().stop));
  const { covered } = repo.ledger().tests.perTest.t1;
  assert.equal(covered.done, true);
  assert.equal(covered.sha, git(repo.dir, "rev-parse", "HEAD"), "a covered test names the commit it passed on");
});

// ---------- the family: a RED of a rebuilt test never stands on its placeholder ----------

test("real CLI: a rebuilt test still at its placeholder is refused at a RED that changed nothing: a placeholder never stands as a written test", async () => {
  const repo = repoWithRegistry();
  liveState(repo);
  pb(repo, "stage", "fail");
  startNamed(repo);
  pb(repo, "tdd", "state");
  const s = stand(repo);
  const lazy = await runAttempt(repo, (role, key, prompt) => (role === "implement-tests" ? { commit_subject: "nothing", files_changed: [], no_change_reason: "the test is there" } : s.act(role, key, prompt)), 3);

  assert.equal(lazy.result.stopReason, "step-failed");
  assert.match(repo.ledger().stop.detail, /changed nothing at RED, so it is still the placeholder/);
});

// ---------- point 3: a new test file is checked by the tests that list its folder ----------

function newFileRepo() {
  const repo = repoWithRegistry();
  repo.artifact("code-tdd.create-test-placeholders.-.r1.a1", { commit_subject: "x", files_changed: [], tests: [] });
  return repo;
}

test("real CLI: the placeholders step that makes a test file the registry does not list is refused, naming the check", () => {
  const repo = newFileRepo();
  repo.write("tests/c.mjs", "placeholder t1\n");
  const key = "code-tdd.create-test-placeholders.-.r2.a1";
  repo.artifact(key, { commit_subject: "test: placeholder for t1", files_changed: ["tests/c.mjs"], tests: [row("t0"), moved] });

  const refused = pbFails(repo, "checkpoint", "--step", "placeholders", "--from", key);

  assert.match(refused, /new test file tests\/c\.mjs, which tests\/registry\.mjs checks by listing its folder/);
  assert.match(refused, /add these to tests\/registry\.txt: tests\/c\.mjs/);
  assert.match(refused, /add it there in this same step/);
  assert.equal(git(repo.dir, "log", "-1", "--format=%s"), "a guard that every test file is listed", "nothing was committed");
});

test("real CLI: the same placeholders step that lists its new file passes the registry check and commits", () => {
  const repo = newFileRepo();
  repo.write("tests/c.mjs", "placeholder t1\n");
  repo.write("tests/registry.txt", "tests/a.mjs\ntests/c.mjs\ntests/registry.mjs\n");
  const key = "code-tdd.create-test-placeholders.-.r2.a1";
  repo.artifact(key, { commit_subject: "test: placeholder for t1", files_changed: ["tests/c.mjs", "tests/registry.txt"], tests: [row("t0"), moved] });

  const done = pb(repo, "checkpoint", "--step", "placeholders", "--from", key);

  assert.equal(done.committed, true);
  assert.deepEqual(repo.ledger().tests.shared.guards, [{ file: "tests/registry.mjs", tests: ["every_file_listed"] }], "the check that lists the folder ran");
});

function pbFails(repo, ...args) {
  try {
    pb(repo, ...args);
  } catch (e) {
    return String(e.stderr ?? e.message);
  }
  assert.fail(`pb ${args.join(" ")} passed`);
}
