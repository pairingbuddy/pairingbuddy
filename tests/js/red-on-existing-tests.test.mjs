// A task whose test cases change older tests can get past RED. pb's own build, Rework 1 in T11w (2026-12-08): the human
// answered "move worktree_root into DEFAULTS and update the two older tests to expect it". The placeholders step could
// list only tests it created, so the two older tests were no test of the task; RED for the one new test also rewrote both
// older tests (one of them another test case), they failed until GREEN as they should, and pb refused the RED three times
// for breaking tests that were not the task's, the JS suite's pytest wrapper failing with them. Now an older test a test
// case changes is a row of the task ("existing": true), its RED changes it and it may fail until GREEN; a RED changes only
// its own test; a test the task did not name is still guarded; and a wrapper's failure stands for the failures it ran.
// Against the built code-tdd stage and the real pb CLI.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { blockOf, runScript } from "./harness.mjs";
import { ROOT, STAGE_SCRIPT, agents, git, makeRepo, removeTempDirs, row } from "./real-cli-repo.mjs";
import { pb, startNamed } from "./built-then-broken.mjs";
import { updateLedger } from "../../shared-node/ledger.mjs";

after(removeTempDirs);

const SCENARIOS_KEY = "code-scenarios.enumerate-scenarios-and-test-cases.-.r1.a1";
const ledgerPathOf = (repo) => join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json");
const status = (repo) => git(repo.dir, "status", "--porcelain", "--untracked-files=all").split("\n").filter((line) => line !== "" && !line.slice(3).startsWith(".pairingbuddy/"));
const runAttempt = (repo, act, attempt = 1) => runScript(STAGE_SCRIPT, { args: { attempt, pluginRoot: ROOT, task: { description: "the change" } }, agent: agents(repo, act) });
const read = (repo, file) => readFileSync(join(repo.dir, file), "utf8");

const OLD = (version) => `test("old", () => {\nreal old ${version}\n});\n`;
const OTHER = (version) => `test("other", () => {\nreal other ${version}\n});\n`;
const oldRow = { test_id: "old-updated", test_case_id: "old-updated", scenario_id: "s1", runner_id: "fake", test_file: "tests/b.mjs", test_function: "old", existing: true };

// An older test "old" in tests/b.mjs pins the old behaviour; the task changes it (v2 passes only with the change), and
// adds t0. A second older test "other" in the same file is no test of the task.
function repoWithOlderTest({ withOther = false } = {}) {
  const repo = makeRepo({ ids: ["t0"], taskType: "new_feature" });
  repo.write("tests/b.mjs", OLD("v1") + (withOther ? OTHER("v1") : ""));
  git(repo.dir, "add", ".");
  git(repo.dir, "commit", "-q", "-m", "an older test that pins the old behaviour");
  repo.outcomes({ marks: true, byContent: { t0: ["the change", "t0 code"] }, versions: { "tests/b.mjs::old": { "real old v1": [], "real old v2": ["the change"] }, ...(withOther ? { "tests/b.mjs::other": { "real other v1": [] } } : {}) } });
  repo.artifact(SCENARIOS_KEY, { scenarios: [{ scenario_id: "s1", description: "the change", test_cases: [{ test_case_id: "old-updated", description: "The older test old expects the change" }, { test_case_id: "t0", description: "t0" }] }] });
  updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, tree: { at: {} }, stages: [{ name: "intake", status: "done", attempt: 1 }, ...ledger.stages], gates: { "G:type": { source: "auto" }, "G:scenarios": { source: "auto" } } }));
  return repo;
}

// The well-behaved build. hooks change a step on a given try; refusals keeps what each retry was told.
function stand(repo, { rows = [oldRow, row("t0")], hooks = {} } = {}) {
  const tries = {};
  const refusals = {};
  const act = (role, key, prompt) => {
    const id = key.split(".")[2];
    const name = `${role} ${id}`;
    tries[name] = (tries[name] ?? 0) + 1;
    if (prompt.includes("<previous_refusal>")) refusals[name] = [...(refusals[name] ?? []), blockOf(prompt, "previous_refusal")];
    const hooked = hooks[role]?.(id, tries[name]);
    if (hooked !== undefined) return hooked;
    if (role === "create-test-placeholders") {
      if (!read(repo, "tests/a.mjs").includes("t0")) repo.write("tests/a.mjs", "placeholder t0\n");
      return { commit_subject: "add placeholders", files_changed: ["tests/a.mjs"], tests: rows };
    }
    if (role === "implement-tests" && id === "old-updated") {
      repo.write("tests/b.mjs", read(repo, "tests/b.mjs").replace("real old v1", "real old v2"));
      return { commit_subject: "the older test expects the change", files_changed: ["tests/b.mjs"] };
    }
    if (role === "implement-tests") {
      repo.write("tests/a.mjs", "real t0\n");
      return { commit_subject: `cover ${id}`, files_changed: ["tests/a.mjs"] };
    }
    if (role === "implement-code") {
      repo.write("src.mjs", id === "t0" ? "the change\nt0 code\n" : "the change\n");
      return { commit_subject: `make ${id} pass`, files_changed: ["src.mjs"] };
    }
    if (role === "verify-test-coverage") return { status: "complete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 2, test_cases_total: 2, gaps: [] };
    if (role === "lens") return { ambiguity: null, not_checked: null, findings: [] };
    throw new Error(`unexpected agent ${role} ${key}`);
  };
  return { act, tries, refusals };
}

// ---------- the case: an older test a test case changes goes red, then green ----------

test("real CLI: a test case that changes an older test is a row of the task: its RED changes the older test, fails, and GREEN closes it", async () => {
  const repo = repoWithOlderTest();
  const s = stand(repo);

  const { result } = await runAttempt(repo, s.act);

  assert.equal(result.stopReason, null, JSON.stringify({ stop: repo.ledger().stop, refusals: s.refusals }));
  assert.equal(s.tries["implement-tests old-updated"], 1, "the RED that changed the older test went through at once");
  const old = repo.ledger().tests.perTest["old-updated"];
  assert.equal(old.red.done, true);
  assert.equal(old.red.passed, true, "the changed older test failed at RED, as it should");
  assert.equal(old.green.done, true);
  assert.match(git(repo.dir, "show", "HEAD:tests/b.mjs"), /real old v2/);
  assert.deepEqual(status(repo), []);
});

test("real CLI: a placeholders return that leaves out an older test the scenarios name is refused, and its retry lists it", async () => {
  const repo = repoWithOlderTest();
  const s = stand(repo, { hooks: { "create-test-placeholders": (_id, tries) => {
    if (tries > 1) return undefined;
    repo.write("tests/a.mjs", "placeholder t0\n");
    return { commit_subject: "add placeholders", files_changed: ["tests/a.mjs"], tests: [row("t0")] };
  } } });

  const { result } = await runAttempt(repo, s.act);

  assert.equal(result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.equal(s.tries["create-test-placeholders -"], 2);
  const told = s.refusals["create-test-placeholders -"][0];
  assert.match(told, /test case old-updated changes the older test old in tests\/b\.mjs/);
  assert.match(told, /"existing": true/);
});

test("real CLI: a row that says existing for a test its file did not hold before the task is refused", async () => {
  const repo = repoWithOlderTest();
  const s = stand(repo, { hooks: { "create-test-placeholders": (_id, tries) => {
    if (tries > 1) return undefined;
    repo.write("tests/a.mjs", "placeholder t0\n");
    return { commit_subject: "add placeholders", files_changed: ["tests/a.mjs"], tests: [oldRow, { ...row("t0"), existing: true }] };
  } } });

  const { result } = await runAttempt(repo, s.act);

  assert.equal(result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.match(s.refusals["create-test-placeholders -"][0], /test t0 says existing, but tests\/a\.mjs had no test t0/);
});

// ---------- the family ----------

test("real CLI: a RED that also changes another test of the task still waiting for its RED is refused, and its retry keeps to its own test", async () => {
  const repo = repoWithOlderTest();
  const s = stand(repo, { rows: [row("t0"), oldRow], hooks: { "implement-tests": (id, tries) => {
    if (id !== "t0" || tries > 1) return undefined;
    repo.write("tests/a.mjs", "real t0\n");
    repo.write("tests/b.mjs", OLD("v2"));
    return { commit_subject: "cover t0", files_changed: ["tests/a.mjs", "tests/b.mjs"] };
  } } });

  const { result } = await runAttempt(repo, s.act);

  assert.equal(result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.match(s.refusals["implement-tests t0"][0], /also changed test old-updated \(old in tests\/b\.mjs\)/);
  const old = repo.ledger().tests.perTest["old-updated"];
  assert.ok(old.red?.done === true || old.covered?.done === true, "the older test got its own RED (or passed there on t0's GREEN)");
  assert.match(git(repo.dir, "log", "--format=%s", "--", "tests/b.mjs"), /the older test expects the change/, "and its own RED changed it");
});

test("real CLI: a RED that breaks an older test the task did not name is still refused", async () => {
  const repo = repoWithOlderTest({ withOther: true });
  const s = stand(repo, { hooks: { "implement-tests": (id, tries) => {
    if (id !== "old-updated") return undefined;
    repo.write("tests/b.mjs", OLD("v2") + OTHER(tries === 1 ? "broken" : "v1"));
    return { commit_subject: "the older test expects the change", files_changed: ["tests/b.mjs"] };
  } } });

  const { result } = await runAttempt(repo, s.act);

  assert.equal(result.stopReason, null, JSON.stringify(repo.ledger().stop));
  const told = s.refusals["implement-tests old-updated"][0];
  assert.match(told, /tests\/b\.mjs::other/, "the refusal names the test the task did not name");
  assert.equal(s.tries["implement-tests old-updated"], 2, "the retry that left the other test alone went through, though the task's own older test still failed");
  assert.match(git(repo.dir, "show", "HEAD:tests/b.mjs"), /real other v1/);
});

test("real CLI: a suite wrapper that fails only on the task's own waiting tests does not refuse a step, and one that fails on another test does", async () => {
  const repo = makeRepo({ ids: ["t0", "t1"], taskType: "new_feature" });
  repo.write("tests/b.mjs", OTHER("v1"));
  repo.write("tests/suite.mjs", [
    'import { spawnSync } from "node:child_process";',
    'const LISTED = ["tests/a.mjs", "tests/b.mjs"];',
    'test("all_pass", () => {',
    '  const r = spawnSync(process.execPath, ["--test", ...LISTED]);',
    '  assert.ok(LISTED.includes("tests/a.mjs"));',
    "});",
    "",
  ].join("\n"));
  repo.write("tests/tsconfig.json", "{}\n");
  git(repo.dir, "add", ".");
  git(repo.dir, "commit", "-q", "-m", "a suite wrapper and an older test");
  const wrapped = { test: "tests/suite.mjs::all_pass", files: ["tests/a.mjs", "tests/b.mjs"] };
  repo.outcomes({ marks: true, byContent: { t0: ["the change"], t1: ["the change", "t1 code"] }, versions: { "tests/b.mjs::other": { "real other v1": [] } }, wrapper: wrapped });
  updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, tree: { at: {} }, stages: [{ name: "intake", status: "done", attempt: 1 }, ...ledger.stages], gates: { "G:type": { source: "auto" }, "G:scenarios": { source: "auto" } } }));
  // RED for t0 also touches tests/tsconfig.json, setup pb cannot trace, so the whole suite runs, the wrapper with it.
  const tries = {};
  const refusals = [];
  const act = (role, key, prompt) => {
    const id = key.split(".")[2];
    tries[`${role} ${id}`] = (tries[`${role} ${id}`] ?? 0) + 1;
    if (prompt.includes("<previous_refusal>")) refusals.push(blockOf(prompt, "previous_refusal"));
    if (role === "create-test-placeholders") {
      repo.write("tests/a.mjs", "placeholder t0\nplaceholder t1\n");
      return { commit_subject: "add placeholders", files_changed: ["tests/a.mjs"], tests: [row("t0"), row("t1")] };
    }
    if (role === "implement-tests" && id === "t0") {
      const first = tries[`${role} ${id}`] === 1;
      repo.write("tests/a.mjs", "real t0\nplaceholder t1\n");
      repo.write("tests/tsconfig.json", '{"compilerOptions":{}}\n');
      // The first try also breaks the older test, which the wrapper runs; the retry puts it back.
      repo.write("tests/b.mjs", OTHER(first ? "broken" : "v1"));
      return { commit_subject: "cover t0", files_changed: ["tests/a.mjs", "tests/tsconfig.json", "tests/b.mjs"] };
    }
    if (role === "implement-tests") {
      repo.write("tests/a.mjs", "real t0\nreal t1\n");
      return { commit_subject: `cover ${id}`, files_changed: ["tests/a.mjs"] };
    }
    if (role === "implement-code") {
      repo.write("src.mjs", id === "t0" ? "the change\n" : "the change\nt1 code\n");
      return { commit_subject: `make ${id} pass`, files_changed: ["src.mjs"] };
    }
    if (role === "verify-test-coverage") return { status: "complete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 2, test_cases_total: 2, gaps: [] };
    if (role === "lens") return { ambiguity: null, not_checked: null, findings: [] };
    throw new Error(`unexpected agent ${role} ${key}`);
  };

  const { result } = await runAttempt(repo, act);

  assert.equal(result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.equal(tries["implement-tests t0"], 2, "the try that broke the older test was refused, the next went through");
  assert.match(refusals[0], /tests\/b\.mjs::other/);
  assert.ok(repo.ledger().tests.perTest.t0.red.done);
});

// ---------- the live state heals on restart ----------

// Rework 1's exact state: the scenarios name two older tests (old in tests/a.mjs, other in tests/b.mjs) and a new test
// nt; attempt 1's placeholders listed only nt; its RED rewrote both older tests and was refused three times, leaving its
// edits uncommitted; the stage stopped step-failed.
function liveState() {
  const repo = makeRepo({ ids: ["nt"], taskType: "new_feature" });
  repo.write("tests/a.mjs", OLD("v1"));
  repo.write("tests/b.mjs", OTHER("v1"));
  git(repo.dir, "add", ".");
  git(repo.dir, "commit", "-q", "-m", "older tests that pin the old behaviour");
  const base = git(repo.dir, "rev-parse", "HEAD");
  repo.outcomes({ marks: true, byContent: { nt: ["the change", "nt code"] }, versions: { "tests/a.mjs::old": { "real old v1": [], "real old v2": ["the change"] }, "tests/b.mjs::other": { "real other v1": [], "real other v2": ["the change"] } } });
  repo.artifact(SCENARIOS_KEY, { scenarios: [
    { scenario_id: "s1", description: "one defaults table", test_cases: [{ test_case_id: "old-with-root", description: "The older test old expects the change" }, { test_case_id: "nt", description: "no second table" }] },
    { scenario_id: "s2", description: "schema", test_cases: [{ test_case_id: "other-with-root", description: "The older test other: the schema accepts the change" }] },
  ] });
  repo.write("tests/a.mjs", `${OLD("v1")}placeholder nt\n`);
  git(repo.dir, "add", "tests/a.mjs");
  git(repo.dir, "commit", "-q", "-m", "test: placeholder for nt");
  const placeholders = git(repo.dir, "rev-parse", "HEAD");
  repo.artifact("code-tdd.create-test-placeholders.-.r1.a1", { commit_subject: "test: placeholder for nt", files_changed: ["tests/a.mjs"], tests: [{ ...row("nt"), scenario_id: "s1" }] });
  for (const round of [1, 2, 3]) repo.artifact(`code-tdd.implement-tests.nt.r${round}.a1`, { commit_subject: "cover nt", files_changed: ["tests/a.mjs", "tests/b.mjs"] });
  repo.write("tests/a.mjs", `${OLD("v2")}real nt\n`);
  repo.write("tests/b.mjs", OTHER("v2"));
  updateLedger(ledgerPathOf(repo), (ledger) => ({
    ...ledger,
    tree: { at: {} },
    stages: [{ name: "intake", status: "done", attempt: 1 }, ...ledger.stages],
    gates: { "G:type": { source: "auto" }, "G:scenarios": { source: "auto" } },
    commits: [placeholders],
    checkpoints: [{ step: "placeholders", key: "code-tdd.create-test-placeholders.-.r1.a1", committed: true, sha: placeholders, base }],
    stop: { reason: "step-failed: a step of the stage failed past its retries", seq: ledger.seq + 1, code: "step-failed", why: "build test by test: RED for nt was refused 3 times", detail: "x", options: ["x"] },
  }));
  return repo;
}

test("real CLI: Rework 1's stopped state heals on restart: the leftovers are put away, the older tests become rows, and the build finishes with no question", async () => {
  const repo = liveState();

  pb(repo, "stage", "fail");
  assert.deepEqual(startNamed(repo), { name: "code-tdd", attempt: 2 });
  assert.deepEqual(repo.ledger().leftovers.at(-1).paths, ["tests/a.mjs", "tests/b.mjs"]);
  assert.deepEqual(status(repo), [], "the next attempt starts with the refused RED's edits put away");

  const rows = [
    { test_id: "old-with-root", test_case_id: "old-with-root", scenario_id: "s1", runner_id: "fake", test_file: "tests/a.mjs", test_function: "old", existing: true },
    { ...row("nt"), scenario_id: "s1" },
    { test_id: "other-with-root", test_case_id: "other-with-root", scenario_id: "s2", runner_id: "fake", test_file: "tests/b.mjs", test_function: "other", existing: true },
  ];
  const tries = {};
  const refusals = {};
  const act = (role, key, prompt) => {
    const id = key.split(".")[2];
    const name = `${role} ${id}`;
    tries[name] = (tries[name] ?? 0) + 1;
    if (prompt.includes("<previous_refusal>")) refusals[name] = blockOf(prompt, "previous_refusal");
    // As the live agent did: the first try keeps the one row it had.
    if (role === "create-test-placeholders") return { commit_subject: "keep the rows", files_changed: [], tests: tries[name] === 1 ? [rows[1]] : rows };
    if (role === "implement-tests" && id === "old-with-root") {
      repo.write("tests/a.mjs", read(repo, "tests/a.mjs").replace("real old v1", "real old v2"));
      return { commit_subject: "old expects the change", files_changed: ["tests/a.mjs"] };
    }
    if (role === "implement-tests" && id === "other-with-root") {
      repo.write("tests/b.mjs", OTHER("v2"));
      return { commit_subject: "other expects the change", files_changed: ["tests/b.mjs"] };
    }
    if (role === "implement-tests") {
      repo.write("tests/a.mjs", read(repo, "tests/a.mjs").replace("placeholder nt", "real nt"));
      return { commit_subject: "cover nt", files_changed: ["tests/a.mjs"] };
    }
    if (role === "implement-code") {
      repo.write("src.mjs", id === "nt" ? "the change\nnt code\n" : "the change\n");
      return { commit_subject: `make ${id} pass`, files_changed: ["src.mjs"] };
    }
    if (role === "verify-test-coverage") return { status: "complete", scenarios_covered: 2, scenarios_total: 2, test_cases_covered: 3, test_cases_total: 3, gaps: [] };
    if (role === "lens") return { ambiguity: null, not_checked: null, findings: [] };
    throw new Error(`unexpected agent ${role} ${key}`);
  };

  const second = await runAttempt(repo, act, 2);

  assert.equal(second.result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.equal(repo.ledger().stop, null);
  assert.match(refusals["create-test-placeholders -"], /older test old in tests\/a\.mjs/);
  assert.match(refusals["create-test-placeholders -"], /older test other in tests\/b\.mjs/);
  const perTest = repo.ledger().tests.perTest;
  assert.equal(perTest["old-with-root"].green.done, true, "the older test went red, then green");
  assert.ok(perTest["other-with-root"].covered?.done || perTest["other-with-root"].green?.done, "the second older test closed");
  assert.equal(perTest.nt.green.done, true);
  assert.match(git(repo.dir, "show", "HEAD:tests/b.mjs"), /real other v2/);
  assert.deepEqual(status(repo), []);
});

// ---------- a cut older test is put back, not taken out ----------

test("real CLI: an older test the human cuts after its RED is put back as it was before the task, and the build finishes without it", async () => {
  const repo = repoWithOlderTest();
  // Attempt 1: the older test's RED lands, then its GREEN never gets through.
  const first = stand(repo, { hooks: { "implement-code": (id, tries) => {
    if (id !== "old-updated") return undefined;
    repo.write("src.mjs", `msg: try ${tries}\n`);
    return { commit_subject: "try", files_changed: ["src.mjs"] };
  } } });
  const one = await runAttempt(repo, first.act);
  assert.equal(one.result.stopReason, "step-failed");
  assert.match(git(repo.dir, "show", "HEAD:tests/b.mjs"), /real old v2/, "the older test's RED was committed");

  pb(repo, "human", "cut-test", "old-updated", "--reason", "keep the older test as it is");
  pb(repo, "stage", "fail");
  assert.deepEqual(startNamed(repo), { name: "code-tdd", attempt: 2 });
  const state = pb(repo, "tdd", "state");
  assert.deepEqual(state.cutPresent, [{ id: "old-updated", test_file: "tests/b.mjs", test_function: "old", restore: true }]);

  const prompts = [];
  const second = stand(repo, { rows: [row("t0")], hooks: { "create-test-placeholders": (_id, tries) => {
    if (tries > 1) return undefined;
    repo.write("tests/b.mjs", OLD("v1"));
    return { commit_subject: "put the older test back", files_changed: ["tests/b.mjs"], tests: [row("t0")] };
  }, "implement-code": (id) => {
    if (id !== "t0") return undefined;
    repo.write("src.mjs", "the change\nt0 code\n");
    return { commit_subject: "make t0 pass", files_changed: ["src.mjs"] };
  } } });
  const two = await runAttempt(repo, (role, key, prompt) => {
    prompts.push(prompt);
    return second.act(role, key, prompt);
  }, 2);

  assert.equal(two.result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.ok(prompts.some((prompt) => /marked restore is an older test/.test(prompt)), "the placeholders step was told to put it back");
  assert.match(git(repo.dir, "show", "HEAD:tests/b.mjs"), /real old v1/, "the older test is as it was before the task");
  assert.deepEqual(status(repo), []);
});
