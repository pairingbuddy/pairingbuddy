import "./isolated-tmpdir.mjs";
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";



import { runScript } from "./harness.mjs";
import { ROOT, STAGE_SCRIPT, agents, makeRepo, removeTempDirs, row } from "./real-cli-repo.mjs";

// The stop family: pb stopped, or asked the human, for something it could recover from itself, and recovery paths broke
// when combined. Each case scripts one step's tries as a queue of outcomes, then the step does its job; the built stage
// runs against the real CLI. The invariant: a step that gets its job done within its tries finishes the stage, and any
// stop is one only the human can clear, said in plain words.
//
// Size: every queue of one and two outcomes for RED and GREEN runs in the normal suite, and a fixed sample of three-outcome
// queues; PB_MATRIX=full runs every three-outcome queue too.
after(removeTempDirs);

const BLOCKER = "the test cannot pass without a change to its own test file, tests/a.mjs: drop the retired option there";

// The fake runner judges t0 by content: it passes when tests/a.mjs holds "real t0" and src.mjs holds "the change". A
// "msg:" line in src.mjs is what a failing run prints, so two failures can look the same (but for a line number) or differ.
const failingCode = (repo, message) => repo.write("src.mjs", `not yet\nmsg: ${message}\n`);

// GREEN outcomes for t0. Each writes the tree and returns what a real implement-code agent would.
const GREEN = {
  failSame: (repo, n) => {
    failingCode(repo, `AssertionError: expected 'worktree' to equal 'root' at tests/a.mjs:${10 + n}:5`);
    return { commit_subject: "make t0 pass", files_changed: ["src.mjs"] };
  },
  failDiff: (repo, n) => {
    failingCode(repo, `TypeError: thing ${n} is not a function`);
    return { commit_subject: "make t0 pass", files_changed: ["src.mjs"] };
  },
  // Names a blocker and changes nothing.
  blocked: () => ({ ambiguity: BLOCKER, commit_subject: "make t0 pass", files_changed: [] }),
  // Edits its test's own file, and says why.
  ownFileSaid: (repo) => {
    repo.write("src.mjs", "the change\n");
    repo.write("tests/a.mjs", "real t0, edited by GREEN\n");
    return { ambiguity: BLOCKER, commit_subject: "make t0 pass", files_changed: ["src.mjs", "tests/a.mjs"] };
  },
  // Edits its test's own file, with no word.
  ownFileQuiet: (repo) => {
    repo.write("src.mjs", "the change\n");
    repo.write("tests/a.mjs", "real t0, edited by GREEN\n");
    return { commit_subject: "make t0 pass", files_changed: ["src.mjs", "tests/a.mjs"] };
  },
  // Does the job, and leaves a file it does not list.
  stray: (repo) => {
    repo.write("src.mjs", "the change\n");
    repo.write("notes.txt", "scratch\n");
    return { commit_subject: "make t0 pass", files_changed: ["src.mjs"] };
  },
  // Changes nothing and says nothing.
  empty: () => ({ commit_subject: "make t0 pass", files_changed: [] }),
  // Comes back with no return.
  none: () => null,
  // Lists a file it did not change.
  unchangedListed: () => ({ commit_subject: "make t0 pass", files_changed: ["src.mjs"] }),
};

const greenDone = (repo) => {
  repo.write("src.mjs", "the change\n");
  return { commit_subject: "make t0 pass", files_changed: ["src.mjs"] };
};

// RED outcomes for t0's first RED.
const RED = {
  // Also changes production code, outside the test directory.
  outsideTests: (repo) => {
    repo.write("tests/a.mjs", "real t0\n");
    repo.write("src.mjs", "early code\n");
    return { commit_subject: "cover t0", files_changed: ["tests/a.mjs", "src.mjs"] };
  },
  blocked: () => ({ ambiguity: "the scenario names a helper that does not exist yet", commit_subject: "cover t0", files_changed: [] }),
  empty: () => ({ commit_subject: "cover t0", files_changed: [] }),
  none: () => null,
  unchangedListed: () => ({ commit_subject: "cover t0", files_changed: ["tests/a.mjs"] }),
  // Leaves a file it does not list.
  stray: (repo) => {
    repo.write("tests/a.mjs", "real t0\n");
    repo.write("tests/scratch.mjs", "scratch\n");
    return { commit_subject: "cover t0", files_changed: ["tests/a.mjs"] };
  },
};

let redRewrites = 0;
const redDone = (repo) => {
  redRewrites += 1;
  repo.write("tests/a.mjs", `real t0 (${redRewrites})\n`);
  return { commit_subject: "cover t0", files_changed: ["tests/a.mjs"] };
};

// Stops only the human can clear, by the queue that led there: a RED that names the same blocker twice (no other step
// can change what it checks against), and three tries in a row of one step that never did the job.
function allowedStop(step, queue, stop) {
  if (stop.code !== "step-failed") return false;
  if (typeof stop.why !== "string" || stop.why.trim() === "") return false;
  if (step === "red" && queue.filter((o) => o === "blocked").length >= 2) return true;
  return queue.length >= 3;
}

async function runCase(step, queue) {
  const repo = makeRepo({ ids: ["t0"] });
  repo.outcomes({ byContent: ["t0"] });
  const left = [...queue];
  let tries = 0;
  const act = (role) => {
    if (role === "create-test-placeholders") {
      repo.write("tests/a.mjs", "placeholder t0\n");
      return { commit_subject: "add placeholders", files_changed: ["tests/a.mjs"], tests: [row("t0")] };
    }
    if (role === "implement-tests") {
      if (step !== "red" || left.length === 0) return redDone(repo);
      tries += 1;
      return RED[left.shift()](repo, tries);
    }
    if (role === "implement-code") {
      if (step !== "green" || left.length === 0) return greenDone(repo);
      tries += 1;
      return GREEN[left.shift()](repo, tries);
    }
    if (role === "verify-test-coverage") return { status: "complete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 1, test_cases_total: 1, gaps: [] };
    throw new Error(`unexpected agent ${role}`);
  };
  const { result } = await runScript(STAGE_SCRIPT, { args: { attempt: 1, pluginRoot: ROOT, task: { description: "the change" } }, agent: agents(repo, act) });
  const ledger = repo.ledger();
  if (ledger.stop !== null) {
    assert.ok(allowedStop(step, queue, ledger.stop), `${step} ${queue.join(",")}: a stop pb could have recovered from: ${JSON.stringify(ledger.stop)}`);
    return;
  }
  assert.equal(result.stopReason, null, `${step} ${queue.join(",")}: the stage stopped with no stop in the ledger`);
  assert.equal(ledger.stage.status, "done", `${step} ${queue.join(",")}: the stage did not finish`);
}

// Every queue of up to `length` outcomes, in a fixed order.
function queuesOf(outcomes, length) {
  if (length === 0) return [[]];
  return queuesOf(outcomes, length - 1).flatMap((queue) => outcomes.map((o) => [...queue, o]));
}

// A fixed sample, so a failure reproduces: every `stride`-th queue.
const sample = (queues, count) => (process.env.PB_MATRIX === "full" ? queues : queues.filter((_, i) => i % Math.ceil(queues.length / count) === 0));

const cases = (step, outcomes) => [
  ...queuesOf(outcomes, 1),
  ...queuesOf(outcomes, 2),
  ...sample(queuesOf(outcomes, 3), 12),
].map((queue) => ({ step, queue }));

describe("the stop family: a step that gets its job done within its tries finishes the stage", { concurrency: 8 }, () => {
  for (const { step, queue } of [...cases("green", Object.keys(GREEN)), ...cases("red", Object.keys(RED))]) {
    test(`${step}: ${queue.join(" → ")} → done`, () => runCase(step, queue));
  }
});

