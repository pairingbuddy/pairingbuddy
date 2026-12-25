// One rule for stage attempts: every attempt starts from the last commit with a clean tree, and only committed cycle
// records carry over to it. Whatever the run left uncommitted (a refused try's code, a crashed step's edit, a change no
// step listed) is put away under a rollback ref when the next attempt starts; the human's own changes from before the run
// are never touched. A record carries over only with its commit still in the branch; everything else an attempt kept
// (counts, send-backs, covered records with no commit) starts again. Through the real gate hook and the real pb CLI.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { git, makeRepo, removeTempDirs } from "./real-cli-repo.mjs";
import { gateStart, pb } from "./built-then-broken.mjs";
import { updateLedger } from "../../shared-node/ledger.mjs";
import { dirtyOids } from "../../shared-node/leftovers.mjs";

after(removeTempDirs);

const ledgerPathOf = (repo) => join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json");
const status = (repo) => git(repo.dir, "status", "--porcelain", "--untracked-files=all").split("\n").filter((line) => line !== "" && !line.slice(3).startsWith(".pairingbuddy/"));

// A build at attempt 1 that pb gave up on (stopped, then failed): the tree as the run found it is tree.at.
function failedBuild({ before = () => {} } = {}) {
  const repo = makeRepo({ taskType: "bug_fix" });
  before(repo);
  updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, tree: { at: dirtyOids(repo.dir) }, stages: [{ name: "intake", status: "done", attempt: 1 }, ...ledger.stages], gates: { "G:type": { source: "auto" }, "G:scenarios": { source: "auto" } } }));
  return repo;
}

const stopAndFail = (repo) => {
  updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, stop: { reason: "step-failed: a GREEN was refused 3 times", seq: ledger.seq + 1, code: "step-failed" } }));
  return pb(repo, "stage", "fail");
};

test("real gate: the next attempt starts from the last commit, with what the run left uncommitted kept under a rollback ref", () => {
  const repo = failedBuild();
  // A refused GREEN's code (listed by its step) and an edit no step listed, both left by attempt 1.
  repo.write("src.mjs", "a refused try\n");
  repo.write("helper.mjs", "export const help = 1;\n");
  repo.artifact("code-tdd.implement-code.t0.r3.a1", { commit_subject: "make t0 pass", files_changed: ["src.mjs", "helper.mjs"] });
  repo.write("tests/a.mjs", "an edit no step listed\n");
  stopAndFail(repo);

  const started = gateStart(repo, "code-tdd", 2);

  assert.equal(started.decision, "allow", started.text);
  assert.deepEqual(status(repo), [], "the attempt starts on a clean tree");
  const kept = repo.ledger().leftovers.at(-1);
  assert.equal(kept.stage, "code-tdd");
  assert.equal(kept.attempt, 2);
  assert.deepEqual(kept.paths, ["helper.mjs", "src.mjs", "tests/a.mjs"]);
  assert.match(kept.ref, /^refs\/pairingbuddy\/feature\/rollback\/code-tdd\/\d+$/);
  assert.match(git(repo.dir, "diff", "HEAD", kept.ref, "--", "helper.mjs"), /\+export const help = 1;/, "the edits stay reachable at the ref");
  assert.match(pb(repo, "status").putAway ?? "", /helper\.mjs/, "pb status says what was put away and where");
});

test("real gate: the human's own changes from before the run are never put away, even when they changed again since", () => {
  const repo = failedBuild({
    before: (r) => {
      r.write("notes.txt", "the human's notes\n");
      r.write("src.mjs", "the human's edit\n");
    },
  });
  repo.write("src.mjs", "the human's edit, changed again\n");
  repo.write("helper.mjs", "left by the run\n");
  stopAndFail(repo);

  gateStart(repo, "code-tdd", 2);

  assert.equal(readFileSync(join(repo.dir, "notes.txt"), "utf8"), "the human's notes\n");
  assert.equal(readFileSync(join(repo.dir, "src.mjs"), "utf8"), "the human's edit, changed again\n");
  assert.ok(!existsSync(join(repo.dir, "helper.mjs")), "what the run left goes");
  assert.deepEqual(repo.ledger().leftovers.at(-1).paths, ["helper.mjs"]);
});

test("real gate: only committed cycle records carry over to the next attempt; the rest of what an attempt kept starts again", () => {
  const repo = failedBuild();
  repo.write("tests/a.mjs", "real t0\n");
  git(repo.dir, "add", "tests/a.mjs");
  git(repo.dir, "commit", "-q", "-m", "t0 built");
  const sha = git(repo.dir, "rev-parse", "HEAD");
  const selector = { runner_id: "fake", test_file: "tests/a.mjs", test_function: "t0" };
  updateLedger(ledgerPathOf(repo), (ledger) => ({
    ...ledger,
    tests: {
      ...ledger.tests,
      perTest: {
        t0: { selector, humanAsked: true, prePasses: 2, ownFileRefused: { stage: "code-tdd", attempt: 1 }, reopened: { stage: "code-tdd", attempt: 1, seq: 3 }, red: { done: true, sha }, green: { done: true, sha } },
        t1: { covered: { done: true, sha: null } },
        t2: { red: { done: true, sha: "0123456789abcdef0123456789abcdef01234567" } },
        t3: { red: { done: true, sha }, sentBackToRed: { count: 1, seq: 4 } },
      },
    },
  }));
  stopAndFail(repo);

  gateStart(repo, "code-tdd", 2);

  const { perTest } = repo.ledger().tests;
  assert.deepEqual(perTest.t0, { selector, humanAsked: true, red: { done: true, sha }, green: { done: true, sha } }, "committed RED and GREEN carry over, with the test's selector and the human's answer");
  assert.equal(perTest.t1, undefined, "a covered record with no commit does not carry over");
  assert.equal(perTest.t2, undefined, "a record whose commit left the branch does not carry over");
  assert.deepEqual(perTest.t3, { red: { done: true, sha } }, "a committed RED carries over, its send-back count does not");
});

// Live, build unit T14 Task 139 attempt 3: the RED committed nothing (its test was already written), its GREEN committed,
// and the carry-over dropped the RED alone, so the RED gate refused the rebuild ("its GREEN is done") until the task stopped.
test("real gate: a RED that committed nothing carries over on its committed GREEN while HEAD declares the test", () => {
  const repo = failedBuild();
  repo.write("tests/a.mjs", 'test("t0", () => {});\n');
  git(repo.dir, "add", "tests/a.mjs");
  git(repo.dir, "commit", "-q", "-m", "t0 written");
  const head = git(repo.dir, "rev-parse", "HEAD");
  repo.write("src.mjs", "export const t0 = 1;\n");
  git(repo.dir, "add", "src.mjs");
  git(repo.dir, "commit", "-q", "-m", "t0 passes");
  const sha = git(repo.dir, "rev-parse", "HEAD");
  const selector = { runner_id: "fake", test_file: "tests/a.mjs", test_function: "t0" };
  const t0 = { selector, red: { done: true, sha: null, head }, green: { done: true, sha } };
  updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, tests: { ...ledger.tests, perTest: { t0 } } }));
  stopAndFail(repo);

  gateStart(repo, "code-tdd", 2);

  assert.deepEqual(repo.ledger().tests.perTest.t0, t0, "the test is done: its commits prove it");
});

test("real gate: a generator's outputs the run left alone are never put away; with a refused try's edit they go with it", () => {
  const repo = failedBuild();
  repo.write(".pairingbuddy/git-config.json", JSON.stringify({ generated: [{ command: "node build.mjs", outputs: ["bundle-*.js"] }] }));
  repo.write("bundle-intake.js", "rebuilt from what is committed\n");
  stopAndFail(repo);

  gateStart(repo, "code-tdd", 2);

  assert.equal(readFileSync(join(repo.dir, "bundle-intake.js"), "utf8"), "rebuilt from what is committed\n");
  assert.equal(repo.ledger().leftovers, undefined, "nothing was put away");

  repo.write("helper.mjs", "a refused try's edit\n");
  stopAndFail(repo);
  gateStart(repo, "code-tdd", 3);

  assert.deepEqual(repo.ledger().leftovers.at(-1).paths, ["bundle-intake.js", "helper.mjs"]);
});

test("real gate: a start the gate refuses puts nothing away", () => {
  const repo = failedBuild();
  stopAndFail(repo);
  // Left after the stopped stage was failed (whose own leftovers pb stage fail put away), before any start.
  repo.write("helper.mjs", "left by the run\n");

  const refused = gateStart(repo, "code-safety-net", 1);

  assert.equal(refused.decision, "deny", refused.text);
  assert.ok(existsSync(join(repo.dir, "helper.mjs")));
  assert.equal(repo.ledger().leftovers, undefined);
});

// Live (an older pb): a session stopped a stage mid-way and a fixer's uncommitted edit to a test file (a large diff) stayed
// in the worktree until the next attempt's start, so the session found a dirty tree and asked the human what to do. pb puts
// its own leftovers away itself the moment a stopped stage is failed or taken over, kept under a rollback ref so nothing is
// lost, and the rerun redoes the work. The human's own changes from before the run are never touched.
test("pb stage fail puts away at once what the stopped stage left uncommitted, under a rollback ref, the human's files untouched", () => {
  const repo = failedBuild({ before: (r) => r.write("notes.txt", "the human's notes\n") });
  repo.write("tests/a.mjs", `${"a fixer's half-done edit\n".repeat(200)}`);

  stopAndFail(repo);

  assert.deepEqual(status(repo), ["?? notes.txt"], "only the human's own file is left");
  const kept = repo.ledger().leftovers.at(-1);
  assert.deepEqual(kept.paths, ["tests/a.mjs"]);
  assert.match(kept.ref, /^refs\/pairingbuddy\/feature\/rollback\/code-tdd\/\d+$/);
  assert.match(git(repo.dir, "diff", "HEAD", kept.ref, "--", "tests/a.mjs"), /\+a fixer's half-done edit/, "the edit stays reachable at the ref");
});

test("a stage whose session was interrupted (no stop, no verb) is put away when the run is taken over", () => {
  const repo = failedBuild();
  updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, owner: { sessionId: "gone", lastSeen: "2026-01-01T00:00:00.000Z" } }));
  repo.write("helper.mjs", "an edit the interrupted step made\n");

  pb(repo, "human", "adopt", "--force");

  assert.deepEqual(status(repo), []);
  assert.deepEqual(repo.ledger().leftovers.at(-1).paths, ["helper.mjs"]);
});
