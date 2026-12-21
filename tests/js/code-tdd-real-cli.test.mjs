import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { runScript } from "./harness.mjs";
import { ROOT, STAGE_SCRIPT, agents, git, makeRepo, removeTempDirs, row } from "./real-cli-repo.mjs";

// The built code-tdd stage driving the real pb CLI in a scratch repo: the agents are stand-ins that write files and
// their returns, and the runner runs each pb command for real. The control-flow tests stub the CLI's words; this one
// checks the stage and the CLI agree on them, for the path a live run took on 2026-12-01.
after(removeTempDirs);

const BLOCKER = "the test cannot pass without a change to its own test file, tests/a.mjs: drop the retired option there";

// A first GREEN that breaks a test outside the task (a migration that drops a table older code still reads) is caught at
// once: pb runs the full suite right after it, judged as at the end, and the next GREEN is told the failing ids, so the
// fix goes into this task's next step instead of 30 commits later. The suite runs again only once that step claims the
// fix, so the task pays two full runs here and one when the first is green.
test("a first GREEN that breaks an outside test is caught by one full suite, and the next GREEN is told its id", async () => {
  const repo = makeRepo();
  const OUTSIDE = "tests/b.mjs::orders_v2_report";
  repo.write("src.mjs", "widgets table\n");
  repo.write("tests/b.mjs", "an older test that reads widgets\n");
  git(repo.dir, "add", ".");
  git(repo.dir, "commit", "-q", "-m", "older code and its test");
  repo.outcomes({ marks: true, byContent: { t0: ["the change"], t1: ["t1 code"] }, needsFiles: { [OUTSIDE]: [["src.mjs", "widgets table"]] } });
  const greenPrompts = {};
  const act = (role, key, prompt) => {
    const id = key.split(".")[2];
    if (role === "create-test-placeholders") {
      repo.write("tests/a.mjs", "placeholder t0\nplaceholder t1\n");
      return { commit_subject: "add placeholders", files_changed: ["tests/a.mjs"], tests: [row("t0"), row("t1")] };
    }
    if (role === "implement-tests") {
      repo.write("tests/a.mjs", id === "t0" ? "real t0\nplaceholder t1\n" : "real t0\nreal t1\n");
      return { commit_subject: `cover ${id}`, files_changed: ["tests/a.mjs"] };
    }
    if (role === "implement-code") {
      greenPrompts[id] = prompt;
      // t0's GREEN drops the widgets table; t1's, told of the outside failure, puts it back beside its own code.
      repo.write("src.mjs", id === "t0" ? "the change\n" : "the change\nt1 code\nwidgets table\n");
      return { commit_subject: `make ${id} pass`, files_changed: ["src.mjs"] };
    }
    if (role === "verify-test-coverage") return { status: "complete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 2, test_cases_total: 2, gaps: [] };
    throw new Error(`unexpected agent ${role}`);
  };

  const { result } = await runScript(STAGE_SCRIPT, { args: { attempt: 1, pluginRoot: ROOT, task: { description: "the change" } }, agent: agents(repo, act) });

  assert.equal(result.stopReason, null, `no stop: ${JSON.stringify(repo.ledger().stop)}`);
  assert.doesNotMatch(greenPrompts.t0, /orders_v2_report/);
  assert.match(greenPrompts.t1, /<outside_failing>\n\["tests\/b\.mjs::orders_v2_report"\]\n/, "the second test's GREEN learns of the outside failure, and only of it: the task's own unbuilt t1 is no outside failure");
  assert.deepEqual(repo.ledger().tests.early, { runs: 2, outside: [] }, "one run after the first GREEN, one after the claimed fix");
});

test("a first GREEN that breaks nothing outside costs one full suite, and no GREEN is told anything", async () => {
  const repo = makeRepo();
  repo.outcomes({ marks: true, byContent: { t0: ["the change"], t1: ["t1 code"] } });
  const greenPrompts = {};
  const act = (role, key, prompt) => {
    const id = key.split(".")[2];
    if (role === "create-test-placeholders") {
      repo.write("tests/a.mjs", "placeholder t0\nplaceholder t1\n");
      return { commit_subject: "add placeholders", files_changed: ["tests/a.mjs"], tests: [row("t0"), row("t1")] };
    }
    if (role === "implement-tests") {
      repo.write("tests/a.mjs", id === "t0" ? "real t0\nplaceholder t1\n" : "real t0\nreal t1\n");
      return { commit_subject: `cover ${id}`, files_changed: ["tests/a.mjs"] };
    }
    if (role === "implement-code") {
      greenPrompts[id] = prompt;
      repo.write("src.mjs", id === "t0" ? "the change\n" : "the change\nt1 code\n");
      return { commit_subject: `make ${id} pass`, files_changed: ["src.mjs"] };
    }
    if (role === "verify-test-coverage") return { status: "complete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 2, test_cases_total: 2, gaps: [] };
    throw new Error(`unexpected agent ${role}`);
  };

  const { result } = await runScript(STAGE_SCRIPT, { args: { attempt: 1, pluginRoot: ROOT, task: { description: "the change" } }, agent: agents(repo, act) });

  assert.equal(result.stopReason, null, `no stop: ${JSON.stringify(repo.ledger().stop)}`);
  assert.doesNotMatch(greenPrompts.t1, /outside this task/);
  assert.deepEqual(repo.ledger().tests.early, { runs: 1, outside: [] });
});

// pb's hook judges each build agent's return as it lands (hooks/runner-return.mjs), so the build spawns no runner agent
// for a checkpoint: only the stage's own reads and its finish take one.
test("real CLI: every checkpoint runs in pb's hook as its agent returns, and no runner wraps one", async () => {
  const repo = makeRepo();
  repo.outcomes({ marks: true, byContent: { t0: ["the change"], t1: ["t1 code"] } });
  const act = (role, key) => {
    const id = key.split(".")[2];
    if (role === "create-test-placeholders") {
      repo.write("tests/a.mjs", "placeholder t0\nplaceholder t1\n");
      return { commit_subject: "add placeholders", files_changed: ["tests/a.mjs"], tests: [row("t0"), row("t1")] };
    }
    if (role === "implement-tests") {
      repo.write("tests/a.mjs", id === "t0" ? "real t0\nplaceholder t1\n" : "real t0\nreal t1\n");
      return { commit_subject: `cover ${id}`, files_changed: ["tests/a.mjs"] };
    }
    if (role === "implement-code") {
      repo.write("src.mjs", id === "t0" ? "the change\n" : "the change\nt1 code\n");
      return { commit_subject: `make ${id} pass`, files_changed: ["src.mjs"] };
    }
    return { status: "complete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 2, test_cases_total: 2, gaps: [] };
  };

  const { calls, result } = await runScript(STAGE_SCRIPT, { args: { attempt: 1, pluginRoot: ROOT, task: { description: "the change" } }, agent: agents(repo, act) });

  assert.equal(result.stopReason, null, `no stop: ${JSON.stringify(repo.ledger().stop)}`);
  const runners = calls.filter(({ opts }) => opts.agentType === "pairingbuddy:runner").map(({ prompt }) => /<commands>\n\S+ \S+ (\S+ \S+)/.exec(prompt)[1]);
  assert.deepEqual(runners, ["tdd state", "stage finish"]);
  assert.deepEqual(Object.keys(repo.ledger().tests.perTest).sort(), ["t0", "t1"]);
  for (const id of ["t0", "t1"]) assert.equal(repo.ledger().tests.perTest[id].green.done, true, id);
});
// t1 passes on the code t0's GREEN wrote, and fails without it: pb's proof puts src.mjs back as before the task.
const T1_NEEDS_T0_CODE = { "tests/a.mjs::t1": [["src.mjs", "the change"]] };

// The live path: t0 goes through RED and GREEN; t1's GREEN is blocked by t1's own test file twice, pb sends it back
// to RED, and the rewritten test passes at once on t0's code. pb proves it fails without that code, keeps t1 as
// covered, and the stage finishes.
test("a GREEN blocked by its own test file goes back to RED, the rewrite passes on earlier code, and the stage finishes", async () => {
  const repo = makeRepo();
  const greens = { t0: 0, t1: 0 };
  const act = (role, key) => {
    const id = key.split(".")[2];
    if (role === "create-test-placeholders") {
      repo.write("tests/a.mjs", "placeholder t0\nplaceholder t1\n");
      return { commit_subject: "add placeholders", files_changed: ["tests/a.mjs"], tests: [row("t0"), row("t1")] };
    }
    if (role === "implement-tests" && id === "t0") {
      repo.write("tests/a.mjs", "real t0\nplaceholder t1\n");
      return { commit_subject: "cover t0", files_changed: ["tests/a.mjs"] };
    }
    if (role === "implement-tests" && key.includes(".r1.")) {
      repo.write("tests/a.mjs", "real t0\nreal t1 with the retired option\n");
      return { commit_subject: "cover t1", files_changed: ["tests/a.mjs"] };
    }
    if (role === "implement-tests") {
      repo.write("tests/a.mjs", "real t0\nreal t1\n");
      repo.outcomes({ "tests/a.mjs::t0": 0, needsFiles: T1_NEEDS_T0_CODE });
      return { commit_subject: "drop the retired option from t1", files_changed: ["tests/a.mjs"] };
    }
    if (role === "implement-code" && id === "t0") {
      greens.t0 += 1;
      repo.write("src.mjs", "the change\n");
      repo.outcomes({ "tests/a.mjs::t0": 0, "tests/a.mjs::t1": 1 });
      return { commit_subject: "make t0 pass", files_changed: ["src.mjs"] };
    }
    if (role === "implement-code") {
      greens.t1 += 1;
      return { ambiguity: BLOCKER, commit_subject: "make t1 pass", files_changed: [] };
    }
    if (role === "verify-test-coverage") return { status: "complete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 2, test_cases_total: 2, gaps: [] };
    throw new Error(`unexpected agent ${role}`);
  };

  const { result } = await runScript(STAGE_SCRIPT, { args: { attempt: 1, pluginRoot: ROOT, task: { description: "the change" } }, agent: agents(repo, act) });

  assert.equal(result.stopReason, null, `no stop: ${JSON.stringify(repo.ledger().stop)}`);
  assert.deepEqual(result.covered, ["t1"]);
  assert.deepEqual(greens, { t0: 1, t1: 2 }, "t1's GREEN ran twice before the send-back, and never after the covered RED");
  const ledger = repo.ledger();
  assert.equal(ledger.stop, null);
  assert.equal(ledger.stage.status, "done");
  assert.equal(ledger.tests.perTest.t1.covered?.done, true);
});

// The live path of 2026-12-02: t1's GREEN tries write code and edit t1's own file, so pb sends t1 back to RED. RED lists
// every file it finds changed, as its prompt asks. With GREEN's code left in the tree, RED would list it and be refused
// as outside the test directory; pb puts the tries away instead, so the rewrite is RED at once and GREEN writes the code.
test("a send-back RED starts from a clean tree: GREEN's leftovers are put away, RED is accepted at once, and GREEN does the code", async () => {
  const repo = makeRepo();
  const reds = { t1: 0 };
  const greens = { t1: 0 };
  const dirty = () => git(repo.dir, "status", "--porcelain", "--", ".", ":!.pairingbuddy").split("\n").filter(Boolean).map((line) => line.slice(3));
  const t1Passes = () => (readFileSync(join(repo.dir, "src.mjs"), "utf8").includes("t1 code") && !readFileSync(join(repo.dir, "tests", "a.mjs"), "utf8").includes("retired") ? 0 : 1);
  const act = (role, key) => {
    const id = key.split(".")[2];
    if (role === "create-test-placeholders") {
      repo.write("tests/a.mjs", "placeholder t0\nplaceholder t1\n");
      return { commit_subject: "add placeholders", files_changed: ["tests/a.mjs"], tests: [row("t0"), row("t1")] };
    }
    if (role === "implement-tests" && id === "t0") {
      repo.write("tests/a.mjs", "real t0\nplaceholder t1\n");
      return { commit_subject: "cover t0", files_changed: ["tests/a.mjs"] };
    }
    if (role === "implement-code" && id === "t0") {
      repo.write("src.mjs", "the change\n");
      repo.outcomes({ "tests/a.mjs::t0": 0, "tests/a.mjs::t1": 1 });
      return { commit_subject: "make t0 pass", files_changed: ["src.mjs"] };
    }
    if (role === "implement-tests") {
      reds.t1 += 1;
      repo.write("tests/a.mjs", reds.t1 === 1 ? "real t0\nreal t1 with the retired option\n" : "real t0\nreal t1\n");
      repo.outcomes({ "tests/a.mjs::t0": 0, "tests/a.mjs::t1": t1Passes() });
      return { commit_subject: `cover t1 (${reds.t1})`, files_changed: [...new Set(["tests/a.mjs", ...dirty()])] };
    }
    if (role === "implement-code") {
      greens.t1 += 1;
      repo.write("src.mjs", "the change\nt1 code\n");
      if (greens.t1 <= 2) repo.write("tests/a.mjs", "real t0\nreal t1\n");
      repo.outcomes({ "tests/a.mjs::t0": 0, "tests/a.mjs::t1": t1Passes() });
      return { ambiguity: greens.t1 === 2 ? BLOCKER : "", commit_subject: "make t1 pass", files_changed: greens.t1 <= 2 ? ["src.mjs", "tests/a.mjs"] : ["src.mjs"] };
    }
    if (role === "verify-test-coverage") return { status: "complete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 2, test_cases_total: 2, gaps: [] };
    throw new Error(`unexpected agent ${role}`);
  };

  const { result } = await runScript(STAGE_SCRIPT, { args: { attempt: 1, pluginRoot: ROOT, task: { description: "the change" } }, agent: agents(repo, act) });

  assert.equal(result.stopReason, null, `no stop: ${JSON.stringify(repo.ledger().stop)}`);
  assert.deepEqual(reds, { t1: 2 }, "t1's first RED and one rewrite, accepted at once");
  assert.deepEqual(greens, { t1: 3 }, "two GREEN tries before the send-back, one after it");
  const ledger = repo.ledger();
  assert.equal(ledger.stage.status, "done");
  assert.equal(ledger.tests.perTest.t1.green?.done, true, "t1 closed by its own GREEN, not covered by leftovers");
  assert.match(ledger.tests.perTest.t1.sentBackToRed?.undone?.ref ?? "", /^refs\/pairingbuddy\/feature\/rollback\/code-tdd\/\d+$/);
});

// The live path of 2026-12-02, fixed: t1's rewrite passes at once on t0's code (covered), but it also changed a shared
// fixture that breaks t0. pb refuses that RED, naming t0, so the next RED try keeps t0 passing, and the stage finishes
// green, instead of ending "done" with t0 failing.
test("a covered RED that breaks an earlier test is refused, the retry keeps it passing, and the stage finishes green", async () => {
  const repo = makeRepo();
  const reds = { t1: 0 };
  const act = (role, key) => {
    const id = key.split(".")[2];
    if (role === "create-test-placeholders") {
      repo.write("tests/a.mjs", "placeholder t0\nplaceholder t1\n");
      return { commit_subject: "add placeholders", files_changed: ["tests/a.mjs"], tests: [row("t0"), row("t1")] };
    }
    if (role === "implement-tests" && id === "t0") {
      repo.write("tests/a.mjs", "real t0\nplaceholder t1\n");
      return { commit_subject: "cover t0", files_changed: ["tests/a.mjs"] };
    }
    if (role === "implement-code" && id === "t0") {
      repo.write("src.mjs", "the change\n");
      repo.outcomes({ "tests/a.mjs::t0": 0, "tests/a.mjs::t1": 1 });
      return { commit_subject: "make t0 pass", files_changed: ["src.mjs"] };
    }
    if (role === "implement-tests") {
      reds.t1 += 1;
      // The first try rewrites the shared fixture in a way that breaks t0; the retry, told so, keeps t0 working.
      repo.write("tests/fixture.mjs", reds.t1 === 1 ? "fixture that breaks t0\n" : "fixture both tests use\n");
      repo.write("tests/a.mjs", "real t0\nreal t1\n");
      repo.outcomes({ "tests/a.mjs::t0": reds.t1 === 1 ? 1 : 0, needsFiles: T1_NEEDS_T0_CODE });
      return { commit_subject: "cover t1", files_changed: ["tests/a.mjs", "tests/fixture.mjs"] };
    }
    if (role === "verify-test-coverage") return { status: "complete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 2, test_cases_total: 2, gaps: [] };
    throw new Error(`unexpected agent ${role}`);
  };

  const { result } = await runScript(STAGE_SCRIPT, { args: { attempt: 1, pluginRoot: ROOT, task: { description: "the change" } }, agent: agents(repo, act) });

  assert.equal(result.stopReason, null, `no stop: ${JSON.stringify(repo.ledger().stop)}`);
  assert.equal(reds.t1, 2, "the breaking RED was refused once");
  const ledger = repo.ledger();
  assert.equal(ledger.stage.status, "done");
  assert.equal(ledger.tests.perTest.t1.covered?.done, true);
  assert.equal(ledger.tests.recheck.passed, true, "the finish ran the done tests again, and they pass");
});

// A break no step's own check sees (here the coverage step's run leaves t0 failing) is caught at the finish: t0 opens
// again, its GREEN gets the failure, mends it, and the stage finishes. Without the finish's check it ended "done" red.
test("a done test that fails by the finish opens for its GREEN with the failure, and the stage finishes green", async () => {
  const repo = makeRepo();
  const greens = { t0: 0 };
  const act = (role, key) => {
    if (role === "create-test-placeholders") {
      repo.write("tests/a.mjs", "placeholder t0\n");
      return { commit_subject: "add placeholders", files_changed: ["tests/a.mjs"], tests: [row("t0")] };
    }
    if (role === "implement-tests") {
      repo.write("tests/a.mjs", "real t0\n");
      return { commit_subject: "cover t0", files_changed: ["tests/a.mjs"] };
    }
    if (role === "implement-code") {
      greens.t0 += 1;
      repo.write("src.mjs", `the change ${greens.t0}\n`);
      repo.outcomes({ "tests/a.mjs::t0": 0 });
      return { commit_subject: "make t0 pass", files_changed: ["src.mjs"] };
    }
    if (role === "verify-test-coverage") {
      repo.outcomes({ "tests/a.mjs::t0": 1 });
      return { status: "complete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 1, test_cases_total: 1, gaps: [] };
    }
    throw new Error(`unexpected agent ${role}`);
  };

  const { result } = await runScript(STAGE_SCRIPT, { args: { attempt: 1, pluginRoot: ROOT, task: { description: "the change" } }, agent: agents(repo, act) });

  assert.equal(result.stopReason, null, `no stop: ${JSON.stringify(repo.ledger().stop)}`);
  assert.equal(greens.t0, 2, "t0's GREEN ran again after the finish opened it");
  const ledger = repo.ledger();
  assert.equal(ledger.stage.status, "done");
  assert.deepEqual(ledger.tests.reopened.ids, ["t0"]);
  assert.equal(ledger.tests.recheck.passed, true);
});

// A new_feature cycle against the real CLI: the cycle's snapshot runs in its GREEN checkpoint's call, after the commit,
// and pb cuts the cycle's own RED and GREEN for the review as it did in a runner of its own. A review whose one finding
// is low runs no fixer, and pb's finish keeps the finding for the safety net (ledger lenses.deferred).
test("a new_feature cycle snapshots in its GREEN call, and a low finding runs no fixer and is kept for the safety net", async () => {
  const repo = makeRepo({ ids: ["t0"], taskType: "new_feature" });
  const low = { focus: "code-smell", rule: "r", severity: "low", kind: "fix-here", title: "a long name", claim: "the name is long", where: "src.mjs:1" };
  let lensPrompt = null;
  const act = (role, key, prompt) => {
    if (role === "create-test-placeholders") {
      repo.write("tests/a.mjs", "placeholder t0\n");
      return { commit_subject: "add placeholders", files_changed: ["tests/a.mjs"], tests: [row("t0")] };
    }
    if (role === "implement-tests") {
      repo.write("tests/a.mjs", "real t0\n");
      return { commit_subject: "cover t0", files_changed: ["tests/a.mjs"] };
    }
    if (role === "implement-code") {
      repo.write("src.mjs", "the change\n");
      repo.outcomes({ "tests/a.mjs::t0": 0 });
      return { commit_subject: "make t0 pass", files_changed: ["src.mjs"] };
    }
    if (role === "lens") {
      lensPrompt = prompt;
      return { focus_changes: [], findings: [low] };
    }
    if (role === "verify-test-coverage") return { status: "complete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 1, test_cases_total: 1, gaps: [] };
    throw new Error(`unexpected agent ${role}`);
  };
  const real = agents(repo, act);
  const returns = [];
  const agent = async (prompt, opts) => {
    const returned = await real(prompt, opts);
    returns.push({ agentType: opts.agentType, prompt, returned });
    return returned;
  };

  const { calls, result } = await runScript(STAGE_SCRIPT, { args: { attempt: 1, pluginRoot: ROOT, task: { description: "the change" } }, agent });

  assert.equal(result.stopReason, null, `no stop: ${JSON.stringify(repo.ledger().stop)}`);
  const green = returns.find(({ agentType }) => agentType === "pairingbuddy:implement-code").returned.pb_call;
  assert.deepEqual(green.commands, ["checkpoint --step green --from code-tdd.implement-code.t0.r1.a1", "snapshot --cycle t0"], "the snapshot rides after the GREEN checkpoint, in pb's hook");
  assert.equal(green.pb_ran, 2, "pb answered both");
  assert.equal(returns.filter(({ agentType, prompt }) => agentType === "pairingbuddy:runner" && prompt.includes(" snapshot ")).length, 0, "no runner for either");
  assert.match(readFileSync(join(repo.dir, ".pairingbuddy", "run", "subject.diff"), "utf8"), /\+the change/, "pb cut the cycle's GREEN");
  assert.match(lensPrompt, /<corpus>\n(?!none)/, "the review got the snapshot's corpus");
  const ledger = repo.ledger();
  assert.equal(ledger.stage.status, "done");
  assert.equal(ledger.fixes?.untrackedAtStart?.stage, "code-tdd", "the snapshot's own record");
  assert.equal(calls.some(({ opts }) => /refactor-(tests|code)/.test(opts.agentType)), false, "no fixer for a low finding");
  assert.deepEqual(ledger.lenses.deferred, [{ attempt: 1, item: "t0", findings: [{ focus: "code-smell", rule: "r", severity: "low", title: "a long name", claim: "the name is long", where: "src.mjs:1" }] }]);
});
