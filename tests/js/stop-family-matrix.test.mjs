import "./slow-tier.mjs";
import "./isolated-tmpdir.mjs";
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import { runScript } from "./harness.mjs";
import { ROOT, STAGE_SCRIPT, agents, git, makeRepo, removeTempDirs, row } from "./real-cli-repo.mjs";

// The stop family: pb stopped, or asked the human, for something it could recover from itself, and recovery paths broke
// when combined. Each case scripts one step's tries for one test as a queue of outcomes, then the step does its job; the
// built code-tdd stage runs against the real CLI. The invariant: a step that gets its job done within its tries finishes
// the stage, and any stop is one only the human can clear, said in plain words.
//
// The fake runner judges by content: a test passes when tests/a.mjs holds its "real <id>" line and src.mjs holds every
// token the test needs. So undoing a step undoes its outcome, as in a real repo.
//
// Size: every queue of one and two outcomes runs in the normal suite, with a fixed sample of three-outcome queues;
// PB_MATRIX=full runs every three-outcome queue too.
after(removeTempDirs);

const BLOCKER = "the test cannot pass without a change to its own test file, tests/a.mjs: drop the retired option there";

// The world of one case: which tests there are and what each needs in src.mjs.
const WORLDS = {
  // One test.
  one: { ids: ["t0"], needs: { t0: ["the change"] } },
  // Two tests; t1 needs code of its own, so a GREEN for t1 can break t0.
  two: { ids: ["t0", "t1"], needs: { t0: ["the change"], t1: ["t1 code"] } },
  // One test of a new feature: each cycle has its light review and a code fixer for a finding.
  feature: { ids: ["t0"], needs: { t0: ["the change"] }, taskType: "new_feature" },
  // Two tests; t1 passes on t0's code, so its RED ends covered.
  covered: { ids: ["t0", "t1"], needs: { t0: ["the change"], t1: ["the change"] } },
};

function tree(repo) {
  const read = (path) => readFileSync(join(repo.dir, path), "utf8");
  const lines = () => read("tests/a.mjs").split("\n").filter(Boolean);
  return {
    // Sets one test's line in the shared test file, keeping the others.
    testLine: (id, text) => {
      const kept = lines().filter((line) => !line.startsWith(`placeholder ${id}`) && !line.startsWith(`real ${id}`));
      repo.write("tests/a.mjs", `${[...kept, text].sort().join("\n")}\n`);
    },
    // Sets src.mjs to the tokens given, one per line.
    src: (tokens) => repo.write("src.mjs", `${tokens.join("\n")}\n`),
    srcTokens: () => read("src.mjs").split("\n").filter((line) => line !== "" && !line.startsWith("msg:") && line !== "seed" && line !== "not yet"),
  };
}

// What a test's GREEN writes when it does its job: what came before, plus what this test and every earlier one needs,
// so a GREEN after a refused try that broke an earlier test mends it, as the refusal asks.
const doneTokens = (world, id, t) => [...new Set([...t.srcTokens(), ...world.ids.slice(0, world.ids.indexOf(id) + 1).flatMap((each) => world.needs[each])])];

// GREEN outcomes for the test under the queue. Each writes the tree and returns what a real implement-code agent would.
const GREEN = {
  failSame: ({ t, id, n }) => {
    t.src([...t.srcTokens().filter((token) => token !== `${id} code`), "not yet", `msg: AssertionError: expected 'worktree' to equal 'root' at tests/a.mjs:${10 + n}:5`]);
    return { commit_subject: `make ${id} pass`, files_changed: ["src.mjs"] };
  },
  failDiff: ({ t, id, n }) => {
    t.src([...t.srcTokens().filter((token) => token !== `${id} code`), "not yet", `msg: TypeError: thing ${n} is not a function`]);
    return { commit_subject: `make ${id} pass`, files_changed: ["src.mjs"] };
  },
  blocked: ({ id }) => ({ ambiguity: BLOCKER, commit_subject: `make ${id} pass`, files_changed: [] }),
  ownFileSaid: ({ t, id, world }) => {
    t.src(doneTokens(world, id, t));
    t.testLine(id, `real ${id}, edited by GREEN`);
    return { ambiguity: BLOCKER, commit_subject: `make ${id} pass`, files_changed: ["src.mjs", "tests/a.mjs"] };
  },
  ownFileQuiet: ({ t, id, world }) => {
    t.src(doneTokens(world, id, t));
    t.testLine(id, `real ${id}, edited by GREEN`);
    return { commit_subject: `make ${id} pass`, files_changed: ["src.mjs", "tests/a.mjs"] };
  },
  stray: ({ repo, t, id, world }) => {
    t.src(doneTokens(world, id, t));
    repo.write("notes.txt", "scratch\n");
    return { commit_subject: `make ${id} pass`, files_changed: ["src.mjs"] };
  },
  empty: ({ id }) => ({ commit_subject: `make ${id} pass`, files_changed: [] }),
  none: () => null,
  unchangedListed: ({ id }) => ({ commit_subject: `make ${id} pass`, files_changed: ["src.mjs"] }),
  // Makes this test pass and breaks an earlier one (only in a world with one before it).
  breaksEarlier: ({ t, id, world }) => {
    t.src(world.needs[id]);
    return { commit_subject: `make ${id} pass`, files_changed: ["src.mjs"] };
  },
};

// The files a "stray" outcome writes and lists nowhere. pb refuses every step while one is in the tree, and asks it to be
// listed or put back: an outcome that does its job puts back what an earlier try left.
const STRAYS = ["notes.txt", "tests/scratch.mjs"];
const putBackStrays = (repo) => STRAYS.forEach((path) => rmSync(join(repo.dir, path), { force: true }));

const greenDone = ({ repo, t, id, world }) => {
  putBackStrays(repo);
  t.src(doneTokens(world, id, t));
  return { commit_subject: `make ${id} pass`, files_changed: ["src.mjs"] };
};

// RED outcomes for the test under the queue.
const RED = {
  outsideTests: ({ t, id }) => {
    t.testLine(id, `real ${id}`);
    t.src([...t.srcTokens(), "early code"]);
    return { commit_subject: `cover ${id}`, files_changed: ["tests/a.mjs", "src.mjs"] };
  },
  blocked: ({ id }) => ({ ambiguity: "the scenario names a helper that does not exist yet", commit_subject: `cover ${id}`, files_changed: [] }),
  empty: ({ id }) => ({ commit_subject: `cover ${id}`, files_changed: [] }),
  none: () => null,
  unchangedListed: ({ id }) => ({ commit_subject: `cover ${id}`, files_changed: ["tests/a.mjs"] }),
  stray: ({ repo, t, id }) => {
    t.testLine(id, `real ${id}`);
    repo.write("tests/scratch.mjs", "scratch\n");
    return { commit_subject: `cover ${id}`, files_changed: ["tests/a.mjs"] };
  },
  // Writes this test and, through a shared line, breaks an earlier one (only in a world with one before it): the live
  // stop of 2026-12-02, where a RED rewrote a shared fixture.
  breaksEarlier: ({ t, id, world }) => {
    t.testLine(id, `real ${id}`);
    for (const each of world.ids.slice(0, world.ids.indexOf(id))) t.testLine(each, `broken ${each}`);
    return { commit_subject: `cover ${id}`, files_changed: ["tests/a.mjs"] };
  },
};

// What a RED writes when it does its job: its own test, and every earlier test as it was, so a RED after a refused try
// that broke an earlier test mends it, as the refusal asks.
const redDone = ({ repo, t, id, n, world }) => {
  putBackStrays(repo);
  for (const each of world.ids.slice(0, world.ids.indexOf(id))) t.testLine(each, `real ${each}`);
  t.testLine(id, `real ${id} (${n})`);
  return { commit_subject: `cover ${id}`, files_changed: ["tests/a.mjs"] };
};

// Per-cycle refactor-code outcomes for the finding the light review gives.
const REFACTOR = {
  // Tidies and breaks the cycle's test.
  breaksTests: ({ t }) => {
    t.src(["tidied"]);
    return { ambiguity: "", notes: "", approach: "inline the helper", no_change_reason: null, commit_subject: "tidy the change", files_changed: ["src.mjs"] };
  },
  blocked: () => ({ ambiguity: "the finding needs a change to the test, which only the tests fixer may make", notes: "", approach: "", no_change_reason: null, commit_subject: "tidy the change", files_changed: [] }),
  empty: () => ({ ambiguity: "", notes: "", approach: "", no_change_reason: null, commit_subject: "tidy the change", files_changed: [] }),
  none: () => null,
  unchangedListed: () => ({ ambiguity: "", notes: "", approach: "", no_change_reason: null, commit_subject: "tidy the change", files_changed: ["src.mjs"] }),
  stray: ({ repo, t }) => {
    t.src([...t.srcTokens(), "tidied"]);
    repo.write("notes.txt", "scratch\n");
    return { ambiguity: "", notes: "", approach: "rename", no_change_reason: null, commit_subject: "tidy the change", files_changed: ["src.mjs"] };
  },
  // Edits the test file, which a code fixer may not.
  testFile: ({ t }) => {
    t.src([...t.srcTokens(), "tidied"]);
    t.testLine("t0", "real t0, tidied by the code fixer");
    return { ambiguity: "", notes: "", approach: "rename", no_change_reason: null, commit_subject: "tidy the change", files_changed: ["src.mjs", "tests/a.mjs"] };
  },
};

const refactorDone = ({ repo, t }) => {
  putBackStrays(repo);
  t.src([...t.srcTokens(), "tidied"]);
  return { ambiguity: "", notes: "", approach: "rename the helper", no_change_reason: null, commit_subject: "tidy the change", files_changed: ["src.mjs"] };
};

// The light review's outcomes: no return, or no findings array; then a review with one code finding.
const LENS = {
  none: () => null,
  noFindings: ({ key }) => ({ pb_key: key, ambiguity: null, not_checked: "", focus_changes: [] }),
};
const FINDING = { focus: "code-smell", rule: "magic value", severity: "low", kind: "fix-here", title: "A magic value", claim: "src.mjs holds a magic value.", where: "src.mjs" };
const lensDone = () => ({ ambiguity: null, not_checked: "", focus_changes: [], findings: [FINDING] });

// Stops only the human can clear, by the queue that led there: a RED that names the same blocker twice (no other step
// can change what it checks against), and three tries in a row of one step that never did the job.
function allowedStop({ step, queue }, stop) {
  if (stop.code !== "step-failed") return false;
  if (typeof stop.why !== "string" || stop.why.trim() === "") return false;
  if (step === "red" && queue.filter((o) => o === "blocked").length >= 2) return true;
  return queue.length >= 3;
}

const label = ({ world, step, id, queue }) => `${world} ${step} ${id}: ${queue.join(" → ") || "-"}`;

async function runCase(spec) {
  const world = WORLDS[spec.world];
  const repo = makeRepo({ ids: world.ids, taskType: world.taskType });
  repo.outcomes({ byContent: world.needs });
  const t = tree(repo);
  const left = [...spec.queue];
  const tries = { red: 0, green: 0 };
  const act = (role, key) => {
    const id = key.split(".")[2];
    if (role === "create-test-placeholders") {
      repo.write("tests/a.mjs", `${world.ids.map((each) => `placeholder ${each}`).join("\n")}\n`);
      return { commit_subject: "add placeholders", files_changed: ["tests/a.mjs"], tests: world.ids.map((each) => row(each)) };
    }
    const step = role === "implement-tests" ? "red" : role === "implement-code" ? "green" : null;
    if (step !== null) {
      tries[step] += 1;
      const ctx = { repo, t, id, world, n: tries[step] };
      const ours = step === spec.step && id === spec.id && left.length > 0;
      if (!ours) return step === "red" ? redDone(ctx) : greenDone(ctx);
      return (step === "red" ? RED : GREEN)[left.shift()](ctx);
    }
    if (role === "refactor-code" || role === "lens") {
      const step = role === "lens" ? "lens" : "refactor";
      tries[step] = (tries[step] ?? 0) + 1;
      const ctx = { repo, t, id, world, n: tries[step], key };
      const ours = step === spec.step && left.length > 0;
      if (!ours) return step === "lens" ? lensDone(ctx) : refactorDone(ctx);
      return (step === "lens" ? LENS : REFACTOR)[left.shift()](ctx);
    }
    if (role === "verify-test-coverage") return { status: "complete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: world.ids.length, test_cases_total: world.ids.length, gaps: [] };
    throw new Error(`unexpected agent ${role}`);
  };
  const { result } = await runScript(STAGE_SCRIPT, { args: { attempt: 1, pluginRoot: ROOT, task: { description: "the change" } }, agent: agents(repo, act) });
  const ledger = repo.ledger();
  if (ledger.stop !== null) {
    assert.ok(allowedStop(spec, ledger.stop), `${label(spec)}: a stop pb could have recovered from: ${JSON.stringify(ledger.stop)}`);
    return;
  }
  assert.equal(result.stopReason, null, `${label(spec)}: the stage stopped with no stop in the ledger`);
  assert.equal(ledger.stage.status, "done", `${label(spec)}: the stage did not finish`);
  // Done means green: every test the stage built passes at its end (the 2026-12-02 stop ended "done" with tests red).
  const full = spawnSync(process.execPath, ["fake.mjs"], { cwd: repo.dir, encoding: "utf8" });
  assert.equal(full.status, 0, `${label(spec)}: the stage finished with a test failing:\n${full.stdout}`);
  // Done means committed too: no change of the run is left in the tree (Task 115d left tests/js_suite.py uncommitted).
  const uncommitted = git(repo.dir, "status", "--porcelain", "--untracked-files=all").split("\n").filter((line) => line !== "" && !line.slice(3).startsWith(".pairingbuddy/"));
  assert.deepEqual(uncommitted, [], `${label(spec)}: the stage finished with changes uncommitted`);
  if (spec.world === "covered") assert.deepEqual(result.covered, ["t1"], `${label(spec)}: t1 passed at RED on t0's code, so it ends covered`);
}

// Every queue of exactly `length` outcomes, in a fixed order.
function queuesOf(outcomes, length) {
  if (length === 0) return [[]];
  return queuesOf(outcomes, length - 1).flatMap((queue) => outcomes.map((o) => [...queue, o]));
}

// A fixed sample, so a failure reproduces: every n-th queue. Each case runs the whole stage against the real CLI, some
// fifteen CLI and git processes, so the matrix is the suite's heaviest file by CPU. The normal suite takes every
// one-outcome queue and a small fixed sample of the longer ones, about 60 runs; PB_MATRIX=full runs every queue of one
// and two outcomes and a larger sample of three, about 400.
const FULL = process.env.PB_MATRIX === "full";
const sample = (queues, count) => queues.filter((_, i) => i % Math.max(1, Math.floor(queues.length / count)) === 0).slice(0, count);
const queues = (outcomes, twos, threes) => [
  ...queuesOf(outcomes, 1),
  ...(FULL ? queuesOf(outcomes, 2) : sample(queuesOf(outcomes, 2), twos)),
  ...sample(queuesOf(outcomes, 3), FULL ? 4 * threes : threes),
];
const single = Object.keys(GREEN).filter((o) => o !== "breaksEarlier");

const CASES = [
  // One test: GREEN and RED queues.
  ...queues(single, 5, 2).map((queue) => ({ world: "one", step: "green", id: "t0", queue })),
  ...queues(Object.keys(RED).filter((o) => o !== "breaksEarlier"), 3, 1).map((queue) => ({ world: "one", step: "red", id: "t0", queue })),
  // A later test, with an earlier one to keep passing and the earlier commits under it.
  ...queues(Object.keys(GREEN), 3, 0).map((queue) => ({ world: "two", step: "green", id: "t1", queue })),
  ...(FULL ? queuesOf(Object.keys(RED), 1) : sample(queuesOf(Object.keys(RED), 1), 2)).map((queue) => ({ world: "two", step: "red", id: "t1", queue })),
  // A new feature's per-cycle tidy-up: its review and its fixer stumble. A tidy-up is never worth a stop.
  ...queues(Object.keys(REFACTOR), 3, 1).map((queue) => ({ world: "feature", step: "refactor", id: "t0", queue })),
  ...queues(Object.keys(LENS), 1, 0).map((queue) => ({ world: "feature", step: "lens", id: "t0", queue })),
  // A later test's RED breaks the earlier test, alone and with the other ways a RED stumbles, in both worlds: t1 then
  // either goes on to its GREEN (two) or ends covered on t0's code (covered), and the stage must finish green.
  ...["two", "covered"].flatMap((world) => [["breaksEarlier"], ["breaksEarlier", "breaksEarlier"], ...sample(queuesOf(Object.keys(RED), 2).filter((q) => q.includes("breaksEarlier")), FULL ? 20 : 3)].map((queue) => ({ world, step: "red", id: "t1", queue }))),
  // The earlier test's GREEN stumbles, and the later test then passes at RED on its code.
  ...(FULL ? queues(single, 4, 0) : sample(queuesOf(single, 1), 3)).map((queue) => ({ world: "covered", step: "green", id: "t0", queue })),
];

describe("the stop family: a step that gets its job done within its tries finishes the stage", { concurrency: 8 }, () => {
  for (const spec of CASES) test(`${label(spec)} → done`, () => runCase(spec));
});
