// Live (2026-12-25): a verification task's test skips unless an opt-in variable is set and a local service runs. The build
// sent it to RED on every try, planted it again under new names on each coverage round, rebuilt it at the build's end
// until that stalled, and spent 77 agents in 50 minutes before pb cut it and a review found the work missing. pb names
// what such a test lacks on its first try, ends its tries, plants nothing more for it, never rebuilds it, and settles it
// as a doubt pb decided (principle 4) while the rest of the build goes on. A rebuild that brings nothing new is the last.
// Against the built code-tdd stage and the real pb CLI.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { runScript } from "./harness.mjs";
import { ROOT, STAGE_SCRIPT, agents, makeRepo, removeTempDirs, row } from "./real-cli-repo.mjs";

after(removeTempDirs);

const GUARD = "describe.skipIf(!process.env.NEEDS_SERVICE)";
const OUTCOMES = { byContent: { t0: ["the change"], t1: ["the change"] }, skips: { "tests/a.mjs::t0": "NEEDS_SERVICE" } };

function build(repo, { gaps = [] } = {}) {
  const tries = {};
  const act = (role, key) => {
    const id = key.split(".")[2];
    const name = `${role} ${id}`;
    tries[name] = (tries[name] ?? 0) + 1;
    if (role === "create-test-placeholders") {
      repo.write("tests/a.mjs", `${GUARD}\nplaceholder t0\nplaceholder t1\n`);
      return { commit_subject: "add placeholders", files_changed: ["tests/a.mjs"], tests: [row("t0"), row("t1")] };
    }
    if (role === "implement-tests") {
      repo.write("tests/a.mjs", id === "t0" ? `${GUARD}\nreal t0\nplaceholder t1\n` : `${GUARD}\nreal t0\nreal t1\n`);
      return { commit_subject: `cover ${id}`, files_changed: ["tests/a.mjs"] };
    }
    if (role === "implement-code") {
      repo.write("src.mjs", "the change\n");
      return { commit_subject: `make ${id} pass`, files_changed: ["src.mjs"] };
    }
    if (role === "verify-test-coverage") return { status: gaps.length === 0 ? "complete" : "gaps_found", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 2 - gaps.length, test_cases_total: 2, gaps };
    throw new Error(`unexpected agent ${role}`);
  };
  return { act, tries };
}

const run = (repo, stand) => runScript(STAGE_SCRIPT, { args: { attempt: 1, pluginRoot: ROOT, task: { description: "the change" } }, agent: agents(repo, stand.act) });

test("in auto mode a test that skips on a variable no runner gives costs one RED, is planted once, never rebuilt, and is settled as a doubt naming the variable", async () => {
  const repo = makeRepo({ taskType: "bug_fix", policy: { mode: "auto", source: "permission_mode" } });
  repo.outcomes(OUTCOMES);
  const stand = build(repo, { gaps: [{ scenario_id: "s1", test_case_id: "t0", description: "t0 is only a skipped test" }] });

  const { result } = await run(repo, stand);

  const ledger = repo.ledger();
  assert.equal(ledger.stop, null, JSON.stringify(ledger.stop));
  assert.equal(result.stopReason, null);
  assert.equal(stand.tries["implement-tests t0"], 1, "one RED: no new try can set the variable");
  assert.equal(stand.tries["create-test-placeholders -"], 1, "the coverage round plants nothing more for a test that could not run");
  assert.equal(ledger.tests.perTest.t1.green.done, true, "the rest of the build goes on");
  const cut = (ledger.tests.cut ?? []).find(({ id }) => id === "t0");
  assert.equal(cut?.by, "pb", JSON.stringify(ledger.tests.cut));
  assert.match(cut.reason, /NEEDS_SERVICE/);
  assert.match(cut.blocked, /NEEDS_SERVICE/);
  assert.match(cut.kept, /NEEDS_SERVICE/, "the test stays in its file: no cut removal takes it out");
  assert.match(readFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), "utf8"), /NEEDS_SERVICE.*runners\.fake\.full_env/, "a doubt pb decided names the variable and the config that gives it");
});

// A test pb sees skipped at its RED is never deleted silently, whatever the reason: one whose skip pb cannot explain is
// kept in its file when pb cuts it, and the doubt says why.
test("in auto mode a test skipped for a reason pb cannot read is kept in its file when pb cuts it, as a doubt saying it was skipped", async () => {
  const repo = makeRepo({ taskType: "bug_fix", policy: { mode: "auto", source: "permission_mode" } });
  repo.outcomes(OUTCOMES);
  const unguarded = build(repo);
  const act = (role, key) => {
    const done = unguarded.act(role, key);
    repo.write("tests/a.mjs", readFileSync(join(repo.dir, "tests/a.mjs"), "utf8").replace(`${GUARD}\n`, ""));
    return done;
  };

  await run(repo, { act, tries: unguarded.tries });

  const ledger = repo.ledger();
  const cut = (ledger.tests.cut ?? []).find(({ id }) => id === "t0");
  assert.equal(cut?.by, "pb", JSON.stringify({ cut: ledger.tests.cut, stop: ledger.stop }));
  assert.match(cut.kept, /skipped/);
  assert.match(readFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), "utf8"), /t0.*skipped/, "a doubt says the test was skipped and kept");
});

test("outside auto the build stops on such a test at its end, naming the variable, after one RED and no rebuild", async () => {
  const repo = makeRepo({ taskType: "bug_fix" });
  repo.outcomes(OUTCOMES);
  const stand = build(repo);

  await run(repo, stand);

  const { stop } = repo.ledger();
  assert.equal(stop?.code, "tests-not-built", JSON.stringify(stop));
  assert.match(stop.detail, /NEEDS_SERVICE/);
  assert.equal(stand.tries["implement-tests t0"], 1);
});

test("with the variable in full_env and its service started by full_setup_commands, the test is built like any other", async () => {
  const runner = { name: "fake", command: "node fake.mjs", test_directory: "tests", file_pattern: "*.mjs", run_args: [], selector_template: ["{test_file}::{test_function}"], full_env: { NEEDS_SERVICE: "1" }, full_setup_commands: ["node .git/up.mjs"] };
  const repo = makeRepo({ taskType: "bug_fix", runners: { fake: runner } });
  repo.write(".git/up.mjs", 'import { writeFileSync } from "node:fs";\nwriteFileSync(".git/up", "1");\n');
  repo.outcomes(OUTCOMES);
  const stand = build(repo);

  await run(repo, stand);

  const ledger = repo.ledger();
  assert.equal(ledger.tests.perTest.t0?.red?.done, true, JSON.stringify(ledger.stop));
  assert.equal(stand.tries["implement-tests t0"], 1);
  assert.match(readFileSync(join(repo.dir, ".git", "up"), "utf8"), /1/, "pb started the service");
});

// Live (12 build runs looped): the build stopped before any agent ran, as no runner took one test file after the human's
// accepted change removed the runner pb had added for it, so the rework that removed that file could never run either.
// Progress rule 0: such a file sets aside only its own tests, with no agent, and every other test builds; the build's end
// settles them as a doubt naming the file and the runner it lacks. The removal stands.
const ORDERS_FILE = "tools/orders/orders.test.mjs";
function removedOrdersRunner(repo) {
  const removed = { name: "tools-orders", command: "node --test", test_directory: "tools/orders", file_pattern: "*.test.mjs", run_args: [], selector_template: ["{test_file}"] };
  repo.write(".pairingbuddy/run/proposals.json", JSON.stringify({ proposals: [{ kind: "proposal", n: 1, file: "test-config.json", key: "runners.tools-orders", old: removed, new: null, reason: "orders tests run under their own runner", status: "kept", by: "pb", at: "2026-12-31T10:00:00.000Z" }] }));
}

function ordersBuild(repo) {
  const tries = {};
  const act = (role, key) => {
    const id = key.split(".")[2];
    tries[`${role} ${id}`] = (tries[`${role} ${id}`] ?? 0) + 1;
    if (role === "create-test-placeholders") {
      mkdirSync(join(repo.dir, "tools", "orders"), { recursive: true });
      repo.write(ORDERS_FILE, "placeholder t0\n");
      repo.write("tests/a.mjs", "placeholder t1\n");
      return { commit_subject: "add placeholders", files_changed: [ORDERS_FILE, "tests/a.mjs"], tests: [{ ...row("t0"), test_file: ORDERS_FILE }, row("t1")] };
    }
    if (role === "implement-tests") {
      repo.write("tests/a.mjs", "real t1\n");
      return { commit_subject: `cover ${id}`, files_changed: ["tests/a.mjs"] };
    }
    if (role === "implement-code") {
      repo.write("src.mjs", "the change\n");
      return { commit_subject: `make ${id} pass`, files_changed: ["src.mjs"] };
    }
    if (role === "verify-test-coverage") return { status: "complete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 2, test_cases_total: 2, gaps: [] };
    throw new Error(`unexpected agent ${role}`);
  };
  return { act, tries };
}

test("in auto mode a test file no runner takes after an accepted removal sets aside only its tests, the rest builds, and a doubt names the file and the runner", async () => {
  const repo = makeRepo({ taskType: "bug_fix", policy: { mode: "auto", source: "permission_mode" } });
  repo.outcomes({ byContent: { t1: ["the change"] } });
  removedOrdersRunner(repo);
  const stand = ordersBuild(repo);

  const { result } = await run(repo, stand);

  const ledger = repo.ledger();
  assert.equal(ledger.stop, null, JSON.stringify(ledger.stop));
  assert.equal(result.stopReason, null);
  assert.equal(stand.tries["implement-tests t0"], undefined, "no agent for a test no runner can run");
  assert.equal(ledger.tests.perTest.t1.green.done, true, "the rest of the build goes on");
  assert.equal(JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "test-config.json"), "utf8")).runners["tools-orders"], undefined, "the removal stands");
  const cut = (ledger.tests.cut ?? []).find(({ id }) => id === "t0");
  assert.match(cut?.kept ?? "", /tools\/orders\/orders\.test\.mjs/, JSON.stringify(ledger.tests.cut));
  assert.match(readFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), "utf8"), /t0.*no runner.*tools\/orders\/orders\.test\.mjs.*add a runner/, "a doubt names the file and what it lacks");
});

test("outside auto such a file stops the build only at its end, after the rest built, naming the file and the runner it lacks", async () => {
  const repo = makeRepo({ taskType: "bug_fix" });
  repo.outcomes({ byContent: { t1: ["the change"] } });
  removedOrdersRunner(repo);
  const stand = ordersBuild(repo);

  await run(repo, stand);

  const { stop, tests } = repo.ledger();
  assert.equal(stop?.code, "tests-not-built", JSON.stringify(stop));
  assert.match(stop.detail, /t0: no runner in test-config\.json takes its file tools\/orders\/orders\.test\.mjs/);
  assert.equal(tests.perTest.t1.green.done, true, "the rest built first");
  assert.equal(stand.tries["implement-tests t0"], undefined);
});
