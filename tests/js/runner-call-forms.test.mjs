// A build step's check of the test files that use its change calls each runner in a form it takes, and a check pb itself
// got wrong never refuses the step. The live case, 2026-12-05 (Task 115d2): GREEN changed cli/pb.mjs, about 50 mod test
// files use it, and pb ran the mod runner (`mod-test-one.mjs <file> <name>`) with all 50 files. The runner read the second
// file as a test name, failed with "no test named ...", and pb refused a GREEN whose every test passed, three times, so
// the build stopped as step-failed. Against the built code-tdd stage and the real pb CLI.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { blockOf, runScript } from "./harness.mjs";
import { ROOT, STAGE_SCRIPT, agents, git, makeRepo, removeTempDirs, row } from "./real-cli-repo.mjs";

after(removeTempDirs);

// A runner like the mod's: `<file> <name>` speaks for one test; a file alone, a folder or nothing is its whole run. A
// second word that is no test name is a usage error, as mod-test-one.mjs says it. Its whole run passes while src.mjs keeps
// its line. mode "usage": it refuses more than one path (exit 2, no failing test named), as a runner that takes one does.
// mode "mute": it fails with exit 1 and names no test while src.mjs lacks its line. mode "slow": a run of named files
// hangs. mode "odd": every failing run exits 3 and names no test.
const OTHER_RUNNER = `
import { appendFileSync, readFileSync } from "node:fs";
const args = process.argv.slice(2);
appendFileSync(".git/other-runs.log", JSON.stringify(args) + "\\n");
const mode = process.env.OTHER_MODE ?? readFileSync(".git/other-mode", "utf8").trim();
const good = readFileSync("src.mjs", "utf8").includes("keeps older");
if (mode === "pair") {
  const [file, name] = args;
  if (name !== undefined && !name.startsWith("older")) { console.log("no test named " + JSON.stringify(name) + " in " + file); process.exit(1); }
  console.log(good ? "(pass) older [1ms]" : "(fail) older [1ms]");
  process.exit(good ? 0 : 1);
}
if (mode === "usage") {
  if (args.length > 1) { console.log("usage: other takes one path"); process.exit(2); }
  process.exit(good ? 0 : 1);
}
if (mode === "mute") process.exit(good ? 0 : 1);
if (mode === "slow") { if (args.some((arg) => arg.endsWith(".check.mjs"))) setTimeout(() => {}, 60_000); else process.exit(0); }
if (mode === "odd") process.exit(good ? 0 : 3);
// "deselect": its run_args leave out every test of a named file (a marker, a tag), so a run of named files runs none,
// as node --test reports it; its whole run runs the rest and passes.
if (mode === "deselect") {
  if (args.some((arg) => arg.endsWith(".check.mjs"))) { for (const arg of args) console.log("✔ " + arg + " (1ms)"); console.log("ℹ tests " + args.length); process.exit(0); }
  console.log(good ? "(pass) older [1ms]" : "(fail) older [1ms]");
  process.exit(good ? 0 : 1);
}
`;

const OTHER = { name: "other", command: "node other.mjs", test_directory: "other", file_pattern: "*.check.mjs", run_args: [], selector_template: ["{test_file}", "{test_function}"] };

// A repo whose GREEN changes src.mjs, which two test files of the other runner use, beside the fake runner's tests.
function repoWithOtherRunner(mode, runner = OTHER) {
  const repo = makeRepo({ taskType: "bug_fix", runners: { other: runner } });
  repo.write("other.mjs", OTHER_RUNNER);
  repo.write("src.mjs", "seed\nkeeps older\n");
  mkdirSync(join(repo.dir, "other"));
  repo.write("other/x.check.mjs", 'import "../src.mjs";\ntest("older", () => {});\n');
  repo.write("other/y.check.mjs", 'import "../src.mjs";\ntest("older too", () => {});\n');
  repo.write(".git/other-mode", `${mode}\n`);
  git(repo.dir, "add", ".");
  git(repo.dir, "commit", "-q", "-m", "another runner whose tests use the code");
  repo.outcomes({ byContent: { t0: ["the change"], t1: ["the change"] } });
  return repo;
}

const otherRuns = (repo) => {
  const log = join(repo.dir, ".git", "other-runs.log");
  return existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
};

// The stand-in build: placeholders, RED and GREEN for t0 and t1. code(id, tries) is what GREEN writes to src.mjs.
function build(repo, code = () => "the change\nkeeps older\n") {
  const tries = {};
  const refusals = [];
  const act = (role, key, prompt) => {
    const id = key.split(".")[2];
    const name = `${role} ${id}`;
    tries[name] = (tries[name] ?? 0) + 1;
    if (prompt.includes("<previous_refusal>")) refusals.push({ name, refusal: blockOf(prompt, "previous_refusal") });
    if (role === "create-test-placeholders") {
      repo.write("tests/a.mjs", "placeholder t0\nplaceholder t1\n");
      return { commit_subject: "add placeholders", files_changed: ["tests/a.mjs"], tests: [row("t0"), row("t1")] };
    }
    if (role === "implement-tests") {
      repo.write("tests/a.mjs", id === "t0" ? "real t0\nplaceholder t1\n" : "real t0\nreal t1\n");
      return { commit_subject: `cover ${id}`, files_changed: ["tests/a.mjs"] };
    }
    if (role === "implement-code") {
      repo.write("src.mjs", code(id, tries[name]));
      return { commit_subject: `make ${id} pass`, files_changed: ["src.mjs"] };
    }
    if (role === "verify-test-coverage") return { status: "complete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 2, test_cases_total: 2, gaps: [] };
    if (role === "lens") return { ambiguity: null, not_checked: null, findings: [] };
    throw new Error(`unexpected agent ${role}`);
  };
  return { act, tries, refusals };
}

const runBuild = (repo, stand) => runScript(STAGE_SCRIPT, { args: { attempt: 1, pluginRoot: ROOT, task: { description: "the change" } }, agent: agents(repo, stand.act) });

test("a runner that takes a file and a test name is never handed several files: it runs whole, and a green GREEN commits", async () => {
  const repo = repoWithOtherRunner("pair");
  const stand = build(repo);
  const { result } = await runBuild(repo, stand);
  assert.equal(result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.equal(stand.tries["implement-code t0"], 1, JSON.stringify(stand.refusals));
  const runs = otherRuns(repo);
  assert.ok(runs.length > 0, "pb ran the other runner's tests that use the code");
  for (const args of runs) assert.ok(args.length <= 1 || !args[1].endsWith(".check.mjs"), `no file in the name slot: ${JSON.stringify(args)}`);
});

test("a runner that takes a file and a test name still refuses a GREEN that breaks its tests, naming the failing test", async () => {
  const repo = repoWithOtherRunner("pair");
  const stand = build(repo, (id, tries) => (id === "t0" && tries === 1 ? "the change\n" : "the change\nkeeps older\n"));
  const { result } = await runBuild(repo, stand);
  assert.equal(result.stopReason, null, JSON.stringify(repo.ledger().stop));
  const refused = stand.refusals.find(({ name }) => name === "implement-code t0");
  assert.ok(refused, JSON.stringify(stand.tries));
  assert.match(refused.refusal, /\(fail\) older/);
});

test("a run of named files pb cannot read, whose whole run passes, refuses nothing and is recorded as pb's own fault", async () => {
  const repo = repoWithOtherRunner("usage", { ...OTHER, selector_template: ["{test_file}::{test_function}"] });
  const stand = build(repo);
  const { result } = await runBuild(repo, stand);
  assert.equal(result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.equal(stand.tries["implement-code t0"], 1, JSON.stringify(stand.refusals));
  assert.ok(otherRuns(repo).some((args) => args.length === 1 && args[0] === "other"), "pb fell back to the runner's whole run");
  assert.match(JSON.stringify(repo.ledger().tests.shared?.checkFault ?? ""), /other/, "the record says pb's call was wrong");
});

test("a run of named files that ran no test, as the runner's own args leave them out, refuses nothing when its whole run passes", async () => {
  const repo = repoWithOtherRunner("deselect", { ...OTHER, selector_template: ["{test_file}::{test_function}"] });
  const stand = build(repo);
  const { result } = await runBuild(repo, stand);
  assert.equal(result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.equal(stand.tries["implement-code t0"], 1, JSON.stringify(stand.refusals));
  assert.match(JSON.stringify(repo.ledger().tests.shared?.checkFault ?? ""), /ran no test/);
});

test("a run that fails with the runner's failure code and names no test still refuses the GREEN", async () => {
  const repo = repoWithOtherRunner("mute", { ...OTHER, selector_template: ["{test_file}::{test_function}"] });
  const stand = build(repo, (id, tries) => (id === "t0" && tries === 1 ? "the change\n" : "the change\nkeeps older\n"));
  const { result } = await runBuild(repo, stand);
  assert.equal(result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.ok(stand.refusals.some(({ name }) => name === "implement-code t0"), JSON.stringify(stand.tries));
});

// pb's own check failed: nothing the step can change mends it, so no try is spent and the run stops at once, plainly.
for (const [mode, runner, why] of [
  ["gone", { ...OTHER, command: "no-such-runner-for-pb-tests" }, /cannot run/],
  ["slow", { ...OTHER, selector_template: ["{test_file}::{test_function}"], timeout_seconds: 1 }, /timed out/],
  ["odd", { ...OTHER, selector_template: ["{test_file}::{test_function}"] }, /exit code 3/],
]) {
  test(`pb's own check that fails (${mode}) stops the run as check-failed at once, spending no try`, async () => {
    const repo = repoWithOtherRunner(mode, runner);
    const stand = build(repo, () => (mode === "odd" ? "the change\n" : "the change\nkeeps older\n"));
    const { result } = await runBuild(repo, stand);
    const { stop } = repo.ledger();
    assert.equal(stop?.code, "check-failed", JSON.stringify(stop));
    assert.notEqual(result.stopReason, "step-failed");
    assert.equal(stand.tries["implement-code t0"], 1, "no retry of the step: the step is not at fault");
    assert.match(stop.detail, /pb's own check/);
    assert.match(stop.detail, why);
    assert.ok(Array.isArray(stop.options) && stop.options.length > 0);
  });
}
