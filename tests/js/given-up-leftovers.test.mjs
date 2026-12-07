// A stage attempt pb gives up on leaves nothing in the tree for the next one. The live case, Task 115d2 (2026-12-05): a
// GREEN refused three times stopped the build as step-failed, with its edits to cli/pb.mjs and shared-node/unit-worktree.mjs
// still in the tree. pb stage fail put nothing away, so the next attempt ran every test with them there: one test was
// recorded covered (sha null) while the orphan sat in the tree, and the build ended stopped as "uncommitted" on a file no
// step of that attempt had listed, asking the human whose it was. pb knew: its own given-up attempt had listed it.
// Against the built code-tdd stage and the real pb CLI.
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
      return { commit_subject: `cover ${id}`, files_changed: ["tests/a.mjs"] };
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

// A GREEN for t0 that never passes, each try another way, and leaves src.mjs and a helper behind: refused past its tries.
const refusedGreen = (repo) => ({
  "implement-code": (id, tries) => {
    if (id !== "t0") return undefined;
    repo.write("src.mjs", `msg: try ${tries} is not it\n`);
    repo.write("helper.mjs", "export const help = 1;\n");
    return { commit_subject: "make t0 pass", files_changed: ["src.mjs", "helper.mjs"] };
  },
});

async function stoppedOnRefusedGreen() {
  const repo = repoFor();
  const first = await runAttempt(repo, stand(repo, refusedGreen(repo)).act, 1);
  assert.equal(first.result.stopReason, "step-failed", JSON.stringify(repo.ledger().stop));
  assert.ok(existsSync(join(repo.dir, "helper.mjs")), "the refused GREEN left its helper in the tree");
  return repo;
}

// ---------- the case: pb stage fail puts the given-up attempt's edits away ----------

test("real CLI: pb stage fail after a GREEN refused past its tries puts its edits away under a rollback ref and leaves the tree clean", async () => {
  const repo = await stoppedOnRefusedGreen();

  const failed = pb(repo, "stage", "fail");

  assert.deepEqual(failed.putAway?.paths, ["helper.mjs", "src.mjs"], JSON.stringify(failed));
  assert.match(failed.putAway.ref, /rollback\/code-tdd\//);
  assert.deepEqual(status(repo), [], "the tree is clean");
  assert.match(git(repo.dir, "diff", "HEAD", failed.putAway.ref, "--", "helper.mjs"), /\+export const help/, "and the edits are kept at the ref");
});

test("real CLI: after pb stage fail the next attempt builds from a clean tree and finishes with nothing left uncommitted", async () => {
  const repo = await stoppedOnRefusedGreen();
  pb(repo, "stage", "fail");
  assert.deepEqual(startNamed(repo), { name: "code-tdd", attempt: 2 });

  const second = await runAttempt(repo, stand(repo).act, 2);

  assert.equal(second.result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.equal(repo.ledger().stages.at(-1).status, "done");
  assert.deepEqual(status(repo), []);
  assert.ok(committed(repo, "helper.mjs"), "t1's own GREEN wrote and committed its helper");
});

// ---------- the family: a leftover pb's given-up attempt listed is pb's to put away, wherever it is met ----------

// An older pb's pb stage fail: the attempt closed as failed, its edits left in the tree.
function failWithoutPuttingAway(repo) {
  updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, stop: null, stages: [...ledger.stages, { name: "code-tdd", status: "failed", attempt: 1 }], stage: { ...ledger.stage, status: "failed" } }));
}

test("real CLI: a leftover only a given-up attempt listed is put away at the next attempt's first step, and no test passes on it", async () => {
  const repo = await stoppedOnRefusedGreen();
  failWithoutPuttingAway(repo);
  assert.deepEqual(startNamed(repo), { name: "code-tdd", attempt: 2 });

  const s = stand(repo);
  const second = await runAttempt(repo, s.act, 2);

  assert.equal(second.result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.equal(s.tries["implement-code t1"], 1, "t1 got its own GREEN: it was not covered by the orphan helper");
  assert.equal(repo.ledger().tests.perTest.t1.covered, undefined, "t1 is not recorded covered");
  assert.deepEqual(status(repo), []);
  const putAway = repo.ledger().leftovers ?? [];
  assert.ok(putAway.some(({ paths }) => paths.includes("helper.mjs")), `pb records what it put away: ${JSON.stringify(putAway)}`);
});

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

test("real CLI: the live state heals on restart: pb stage fail puts the orphan away, and the next attempt checks the covered test again", async () => {
  const repo = await stoppedOnRefusedGreen();
  git(repo.dir, "checkout", "-q", "--", "src.mjs");
  failWithoutPuttingAway(repo);
  startNamed(repo);
  liveState(repo);
  assert.deepEqual(status(repo), ["?? helper.mjs"]);

  const failed = pb(repo, "stage", "fail");

  assert.deepEqual(failed.putAway?.paths, ["helper.mjs"], JSON.stringify(failed));
  assert.deepEqual(status(repo), []);
  assert.deepEqual(startNamed(repo), { name: "code-tdd", attempt: 3 });
  assert.equal(pb(repo, "tdd", "state").recheckFirst, true, "the tests closed while the orphan was there run again first");

  const s = stand(repo);
  const third = await runAttempt(repo, s.act, 3);

  assert.equal(third.result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.equal(s.tries["implement-code t1"], 1, "t1, covered only on the orphan, opened again for its GREEN");
  assert.ok(committed(repo, "helper.mjs"));
  assert.deepEqual(status(repo), []);
  assert.equal(repo.ledger().stages.at(-1).status, "done");
});

// ---------- the uncommitted stop asks only when pb cannot know ----------

test("real CLI: a stray file no step listed still stops the build at its end, saying no step of the run listed it and that the next attempt rechecks", async () => {
  const repo = repoFor();
  const s = stand(repo, {
    "verify-test-coverage": () => {
      repo.write("stray.txt", "someone wrote this\n");
      return { status: "complete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 2, test_cases_total: 2, gaps: [] };
    },
  });
  const first = await runAttempt(repo, s.act, 1);
  const { stop } = repo.ledger();
  assert.equal(stop?.code, "uncommitted", JSON.stringify(first.result).slice(0, 300));
  assert.match(stop.detail, /no step of the run listed/);
  assert.match(stop.detail, /closed no test while/);
  assert.match(stop.detail, /next attempt runs every test already done again first/);
  assert.equal(committed(repo, "stray.txt"), false);
  git(repo.dir, "clean", "-q", "-f", "--", "stray.txt");
  pb(repo, "stage", "fail");
  startNamed(repo);
  assert.equal(pb(repo, "tdd", "state").recheckFirst, true);
});

test("real CLI: pb stage fail puts away what an attempt an older pb failed left, itself, with no stop for the human", async () => {
  const repo = await stoppedOnRefusedGreen();
  failWithoutPuttingAway(repo);
  startNamed(repo);

  const failed = pb(repo, "stage", "fail");

  assert.deepEqual(failed.putAway?.paths, ["helper.mjs", "src.mjs"], JSON.stringify(failed));
  assert.match(failed.said, /put away/);
  assert.equal(repo.ledger().stop, null);
  assert.deepEqual(status(repo), []);
});

// ---------- no test closes while a change no step listed is in the tree ----------

test("real CLI: a RED that would pass as covered is refused while a change no step listed is in the tree, and is covered once it is gone", async () => {
  const repo = repoFor();
  repo.outcomes({ byContent: { t0: ["the change"], t1: ["the change"] } });
  const s = stand(repo, {
    "implement-tests": (id, tries) => {
      repo.write("tests/a.mjs", id === "t0" ? "real t0\nplaceholder t1\n" : "real t0\nreal t1\n");
      if (id === "t1" && tries === 1) repo.write("stray.txt", "not listed\n");
      if (id === "t1" && tries === 2) git(repo.dir, "clean", "-q", "-f", "--", "stray.txt");
      return { commit_subject: `cover ${id}`, files_changed: ["tests/a.mjs"] };
    },
  });
  const first = await runAttempt(repo, s.act, 1);
  assert.equal(first.result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.equal(s.tries["implement-tests t1"], 2, "the try with the stray in the tree was refused");
  assert.equal(repo.ledger().tests.perTest.t1.covered?.done, true, "covered once the tree held nothing unlisted");
  assert.equal(committed(repo, "stray.txt"), false);
});

// ---------- the uncommitted stop names whose a file is ----------

test("real CLI: the uncommitted stop names the step of another standing attempt that listed the file", async () => {
  const repo = repoFor();
  repo.artifact("code-scenarios.enumerate-scenarios-and-test-cases.-.r1.a1", { scenarios: [{ scenario_id: "s1", description: "the change", test_cases: [{ test_case_id: "t0", description: "t0" }, { test_case_id: "t1", description: "t1" }] }], family: [], family_none_reason: "no other place shares the mechanism", files_changed: ["notes.md"] });
  const s = stand(repo, {
    "verify-test-coverage": () => {
      repo.write("notes.md", "the scenarios step wrote this\n");
      return { status: "complete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 2, test_cases_total: 2, gaps: [] };
    },
  });
  await runAttempt(repo, s.act, 1);
  const { stop } = repo.ledger();
  assert.equal(stop?.code, "uncommitted", JSON.stringify(stop));
  assert.match(stop.detail, /notes\.md was listed by enumerate-scenarios-and-test-cases in .* attempt 1/);
});
