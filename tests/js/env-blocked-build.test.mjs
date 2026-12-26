// Live (2026-12-25): a verification task's test skips unless an opt-in variable is set and a local service runs. The build
// sent it to RED on every try, planted it again under new names on each coverage round, rebuilt it at the build's end
// until that stalled, and spent 77 agents in 50 minutes before pb cut it and a review found the work missing. pb names
// what such a test lacks on its first try, ends its tries, plants nothing more for it, never rebuilds it, and settles it
// as a doubt pb decided (principle 4) while the rest of the build goes on. A rebuild that brings nothing new is the last.
// Against the built code-tdd stage and the real pb CLI.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
