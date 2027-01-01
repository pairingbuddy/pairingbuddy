// A RED counts only when its test fails for the right reason: the runner names the test as failing. A run that fails
// naming no test (its file does not load, a syntax error, a call the runner does not take) proves nothing about the
// missing behaviour, and GREEN would chase it. pb runs the test's own file to tell the two apart: the file naming the test
// means pb's call of the test alone went wrong, and the file's run judges the step (no stop, no try spent); else the test
// is broken and RED is refused with the error, so its next try mends it. A pass counts only when the test ran: a runner
// that passes saying it ran no test passes nothing. Against the built code-tdd stage and the real pb CLI.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";

import { runScript } from "./harness.mjs";
import { ROOT, STAGE_SCRIPT, agents, git, makeRepo, removeTempDirs, row } from "./real-cli-repo.mjs";

after(removeTempDirs);

const OUTCOMES = { byContent: { t0: ["the change"], t1: ["the change"] } };

function build(repo, hooks = {}) {
  const tries = {};
  const refusals = [];
  const act = (role, key, prompt) => {
    const id = key.split(".")[2];
    const name = `${role} ${id}`;
    tries[name] = (tries[name] ?? 0) + 1;
    if (prompt.includes("<previous_refusal>")) refusals.push({ name, text: prompt.slice(prompt.indexOf("<previous_refusal>")) });
    const hooked = hooks[role]?.(id, tries[name]);
    if (hooked !== undefined) return hooked;
    if (role === "create-test-placeholders") {
      repo.write("tests/a.mjs", "placeholder t0\nplaceholder t1\n");
      return { commit_subject: "add placeholders", files_changed: ["tests/a.mjs"], tests: [row("t0"), row("t1")] };
    }
    if (role === "implement-tests") {
      repo.write("tests/a.mjs", id === "t0" ? "real t0\nplaceholder t1\n" : "real t0\nreal t1\n");
      return { commit_subject: `cover ${id}`, files_changed: ["tests/a.mjs"] };
    }
    if (role === "implement-code") {
      repo.write("src.mjs", "the change\n");
      return { commit_subject: `make ${id} pass`, files_changed: ["src.mjs"] };
    }
    if (role === "verify-test-coverage") return { status: "complete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 2, test_cases_total: 2, gaps: [] };
    throw new Error(`unexpected agent ${role}`);
  };
  return { act, tries, refusals };
}

function repoWith(outcomes = OUTCOMES) {
  const repo = makeRepo({ taskType: "bug_fix" });
  repo.outcomes(outcomes);
  return repo;
}

const run = (repo, stand) => runScript(STAGE_SCRIPT, { args: { attempt: 1, pluginRoot: ROOT, task: { description: "the change" } }, agent: agents(repo, stand.act) });

test("a RED whose test file does not load is refused as failing for the wrong reason, with the error, and its next try that mends the test stands", async () => {
  const repo = repoWith();
  const stand = build(repo, {
    "implement-tests": (id, tries) => {
      if (id !== "t0") return undefined;
      repo.write("tests/a.mjs", tries === 1 ? "real t0 BROKEN\nplaceholder t1\n" : "real t0\nplaceholder t1\n");
      return { commit_subject: "cover t0", files_changed: ["tests/a.mjs"] };
    },
  });
  const { result } = await run(repo, stand);
  assert.equal(result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.equal(stand.tries["implement-tests t0"], 2);
  const refused = stand.refusals.find(({ name }) => name === "implement-tests t0");
  assert.match(refused.text, /fails for the wrong reason/);
  assert.match(refused.text, /SyntaxError/, "the refusal carries the error");
  assert.equal(repo.ledger().tests.perTest.t0.red.done, true);
});

test("a RED whose test file never loads is never a valid RED: the build's end leaves it to the human, and GREEN never chases it", async () => {
  const repo = repoWith();
  const stand = build(repo, {
    "implement-tests": (id) => {
      if (id !== "t0") return undefined;
      repo.write("tests/a.mjs", "real t0 BROKEN\nplaceholder t1\n");
      return { commit_subject: "cover t0", files_changed: ["tests/a.mjs"] };
    },
  });
  await run(repo, stand);
  assert.equal(repo.ledger().stop?.code, "tests-not-built", JSON.stringify(repo.ledger().stop));
  assert.ok((repo.ledger().advice ?? []).some(({ step, item, text }) => step === "skip" && item === "t0" && /wrong reason/.test(text)), "the advice keeps why");
  assert.notEqual(repo.ledger().tests.perTest.t0?.red?.done, true, "no RED is recorded");
  assert.equal(stand.tries["implement-code t0"], undefined, "GREEN never chased it");
  // A rebuild must bring something new (live, 2026-12-25): the one rebuild landed no commit and left the same test open,
  // so there is no second.
  assert.deepEqual(repo.ledger().tests.rebuilds, [1], "one rebuild, then the stop");
});

// In auto mode no human answers, so the test the rebuilds could not close is no stop: pb cuts it, records why (the report
// lists the cut as a check a person still runs, and the human can bring the test back at the end review), and goes on.
test("in auto mode a test whose rebuilds stalled is cut by pb, recorded, and the build goes on", async () => {
  const repo = makeRepo({ taskType: "bug_fix", policy: { mode: "auto", source: "permission_mode" } });
  repo.outcomes(OUTCOMES);
  const stand = build(repo, {
    "implement-tests": (id) => {
      if (id !== "t0") return undefined;
      repo.write("tests/a.mjs", "real t0 BROKEN\nplaceholder t1\n");
      return { commit_subject: "cover t0", files_changed: ["tests/a.mjs"] };
    },
  });
  await run(repo, stand);
  const ledger = repo.ledger();
  assert.equal(ledger.stop, null, JSON.stringify(ledger.stop));
  const cut = (ledger.tests.cut ?? []).find(({ id }) => id === "t0");
  assert.equal(cut?.by, "pb", JSON.stringify(ledger.tests.cut));
  assert.match(cut.reason, /stopped making progress/);
});

test("a RED whose run of the test alone exits outside the failure codes naming nothing, while its file names it failing, stands on the file's run: no stop, no try spent", async () => {
  // marks: the runner names each test it ran, "✔ name" or "✖ name", as node --test does, so its file's run speaks for t0.
  const repo = repoWith({ ...OUTCOMES, marks: true, selectedExit: 3 });
  const stand = build(repo);
  const { result } = await run(repo, stand);
  const { stop, tests } = repo.ledger();
  assert.equal(stop, null, JSON.stringify(stop));
  assert.equal(result.stopReason, null);
  assert.equal(stand.tries["implement-tests t0"], 1, "no retry: the step is not at fault");
  assert.equal(tests.perTest.t0.red.done, true);
  assert.match(tests.perTest.t0.red.excerpt ?? "", /a run of its file/);
});

test("a RED whose run of the test alone fails naming nothing, while a run of its file names it passing, is a test that passes at once: with no mutation, asked once, then taken with a doubt", async () => {
  // marks: the runner names each test it ran, "✔ name" or "✖ name", as node --test does.
  const repo = repoWith({ byContent: { t0: [""] }, marks: true, selectedExit: 1 });
  const stand = build(repo);
  await run(repo, stand);
  const { stop, tests } = repo.ledger();
  assert.equal(stop?.code === "check-failed", false, JSON.stringify(stop));
  assert.equal(stand.refusals.filter(({ name, text }) => name === "implement-tests t0" && /names no mutation/.test(text)).length, 1, "asked for a mutation once");
  assert.match(tests.perTest.t0.covered.doubt, /test t0 passes at once, and pb could not see it fail: its return names no mutation/);
});

// pb's proof runs the test under the tiny mutation RED's return names. When the run of the test alone does not speak for
// it (it exits naming nothing, whatever the code), that run would "fail" with or without the mutation; the proof reads the
// file's run instead, as the RED did, and the test counts as failing only when that run names it failing.
const withMutation = (repo) => ({
  "implement-tests": (id) => {
    if (id !== "t1") return undefined;
    repo.write("tests/a.mjs", "real t0\nreal t1\n");
    return { commit_subject: "cover t1", files_changed: ["tests/a.mjs"], mutation: { file: "src.mjs", diff: "@@ -1 +1 @@\n-the change\n+broken\n" } };
  },
});

test("a pass at once that its file's run names failing under its mutation is proven, though the run of it alone fails", async () => {
  // t1 checks the task's code: it passes while src.mjs holds the change t0's GREEN wrote.
  const repo = repoWith({ byContent: { t0: ["the change"], t1: ["the change"] }, marks: true, selectedExit: 3 });
  const stand = build(repo, withMutation(repo));
  await run(repo, stand);
  assert.equal(stand.refusals.find(({ name }) => name === "implement-tests t1"), undefined, "never sent back");
  assert.equal(repo.ledger().tests.perTest.t1?.covered?.proof?.file, "src.mjs");
});

test("a pass at once that its file's run still names passing under its mutation goes back to RED once, then is taken with a doubt", async () => {
  // t1 needs nothing of the task's code: it passes whatever src.mjs holds.
  const repo = repoWith({ byContent: { t0: ["the change"], t1: [""] }, marks: true, selectedExit: 3 });
  const stand = build(repo, withMutation(repo));
  await run(repo, stand);
  assert.match(stand.refusals.find(({ name }) => name === "implement-tests t1")?.text ?? "", /does not check the code it claims to/);
  assert.match(repo.ledger().tests.perTest.t1?.covered?.doubt ?? "", /test t1 passes at once and still passes with src\.mjs changed by its mutation/);
});

test("a GREEN whose run of the test alone exits outside the failure codes naming nothing, while its file names it passing, stands on the file's run", async () => {
  const repo = repoWith();
  const stand = build(repo, {
    "implement-code": (id) => {
      repo.write("src.mjs", "the change\n");
      // marks: a failing test prints "✖ name", as node --test does, so the file's run names t1 (still a placeholder).
      if (id === "t0") repo.outcomes({ ...OUTCOMES, marks: true, selectedExit: 3 });
      return { commit_subject: `make ${id} pass`, files_changed: ["src.mjs"] };
    },
  });
  await run(repo, stand);
  const { stop, tests } = repo.ledger();
  assert.equal(stop?.code === "check-failed", false, JSON.stringify(stop));
  assert.equal(stand.tries["implement-code t0"], 1, "no retry of GREEN");
  assert.equal(tests.perTest.t0.green.done, true);
});

test("a GREEN whose runner passes saying it ran no test is not GREEN: the refusal says the test did not run", async () => {
  const repo = repoWith();
  const stand = build(repo, {
    "implement-code": (id, tries) => {
      repo.write("src.mjs", "the change\n");
      if (id === "t0") repo.outcomes(tries === 1 ? { ...OUTCOMES, zeroSelected: true } : OUTCOMES);
      return { commit_subject: `make ${id} pass`, files_changed: ["src.mjs"] };
    },
  });
  const { result } = await run(repo, stand);
  assert.equal(result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.equal(stand.tries["implement-code t0"], 2, "the pass that ran nothing was refused");
  assert.match(stand.refusals.find(({ name }) => name === "implement-code t0").text, /ran no test/);
});

test("a closed test whose runner passes saying it ran nothing fails the recheck at the build's end", async () => {
  const repo = repoWith();
  const stand = build(repo, {
    "verify-test-coverage": () => {
      repo.outcomes({ ...OUTCOMES, zeroSelected: true });
      return { status: "complete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 2, test_cases_total: 2, gaps: [] };
    },
  });
  const { result } = await run(repo, stand);
  const { stop, stage, advice } = repo.ledger();
  assert.notEqual(result.stopReason ?? null, null, "the build does not end green on runs that ran nothing");
  assert.notEqual(stage.status, "done");
  assert.equal(stop?.code, "tests-not-built", JSON.stringify(stop));
  assert.match(JSON.stringify(advice), /ran no test/, "the advice says why");
});

// Live (80 minutes, no commit): every test of a task started a program the machine lacked. Each case ran RED and two
// GREENs, each agent said it could not judge, and pb skipped the case and rolled back its code, case after case. A missing
// program is a fact of the machine, found once: the first test's work is kept, the other test that runs it gets no agent,
// and in auto mode both are cut as doubts that name the program, and the build goes on.
test("a task whose tests start a program the machine lacks finds it once, keeps the work, and sets the rest aside", async () => {
  const repo = makeRepo({ taskType: "bug_fix", policy: { mode: "auto", source: "permission_mode" } });
  repo.write("src.mjs", "msg: Error: spawnSync widgetctl ENOENT\n");
  git(repo.dir, "commit", "-q", "-am", "a program the tests start");
  repo.outcomes({ byContent: { t0: ["widgets listed"], t1: ["widgets listed"] } });
  const stand = build(repo, {
    "implement-tests": (id) => {
      repo.write("tests/a.mjs", id === "t0" ? "real t0 runs widgetctl\nplaceholder t1\n" : "real t0 runs widgetctl\nreal t1 runs widgetctl\n");
      return { commit_subject: `cover ${id}`, files_changed: ["tests/a.mjs"] };
    },
  });
  await run(repo, stand);
  const { tests, advice } = repo.ledger();
  assert.equal(stand.tries["implement-tests t0"], 1, "one try: the machine decides, not the agent");
  assert.equal(stand.tries["implement-tests t1"], undefined, "the other test that runs it gets no agent");
  assert.equal(stand.tries["implement-code t0"], undefined);
  assert.match(git(repo.dir, "show", "HEAD:tests/a.mjs"), /real t0 runs widgetctl/, "the work is kept");
  assert.equal((advice ?? []).some(({ text }) => /put back to the last commit/.test(text)), false, "nothing rolled back");
  assert.deepEqual((tests.cut ?? []).map(({ id, blocked }) => [id, /widgetctl/.test(blocked)]), [["t0", true], ["t1", true]]);
});
