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

// The live path: t0 goes through RED and GREEN; t1's GREEN is blocked by t1's own test file twice, pb sends it back
// to RED, and the rewritten test passes at once on t0's code. pb keeps t1 as covered, and the stage finishes.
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
      repo.outcomes({ "tests/a.mjs::t0": 0, "tests/a.mjs::t1": 0 });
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
