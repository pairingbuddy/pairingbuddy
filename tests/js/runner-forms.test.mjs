// How pb hands a runner a test file. The live case, 2026-12-05 (Task 115d2): pb ran the mod runner as
// `node mod-test-one.mjs mod/a.test.tsx mod/b.test.tsx ...`. That runner takes one file and a test name, so it read the
// second file as a test name and failed with "no test named ...". pb now hands a runner one test, one test's own file, or
// its whole run, each in a form it takes: what its selector_template says of its words, or its files_form.
import { test } from "node:test";
import assert from "node:assert/strict";

import { TestRunRefused, filesForm, fullSuitePlans, ownFilePlan, runPlan, selectedPlans } from "../../shared-node/test-run.mjs";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const runner = (extra) => ({ name: "r", command: "run-tests", test_directory: "tests", file_pattern: "*.test.x", run_args: [], ...extra });
const config = (runners) => ({ source_directory: ".", runners, default_runner: Object.keys(runners)[0] });

// This repo's own runners, as its test-config.json names them, with in-repo commands.
const PYTEST = runner({ command: "uv run --extra dev pytest", test_directory: "tests", file_pattern: "test_*.py", run_args: ["-v"], selector_template: ["{test_file}::{test_function}"] });
const MOD = runner({ command: "node cli/mod-test-one.mjs", test_directory: "mod", file_pattern: "*.test.tsx", selector_template: ["{test_file}", "{test_function}"] });
const NODE = runner({ command: "node --test", test_directory: "tests/js", file_pattern: "*.test.mjs", selector_template: ["--test-name-pattern=^{test_function}$", "{test_file}"] });

test("a runner's files form is read from its selector_template", () => {
  assert.equal(filesForm(PYTEST), "list", "pytest joins file and name in one word: its words are files");
  assert.equal(filesForm(NODE), "list", "the name goes in a flag: the bare words are files");
  assert.equal(filesForm(MOD), "pair", "a file and a name as two bare words: the second word is a name");
  assert.equal(filesForm(runner({ selector_template: ["{test_file}", "-t", "{test_function}"] })), "list", "vitest/jest -t: the name is a flag's value");
  assert.equal(filesForm(runner({ selector_template: ["-run", "^{test_function}$"] })), "list", "a name in a flag's value leaves the files free");
  assert.equal(filesForm(runner({ selector_template: ["{test_function}"] })), "suite", "a bare name and no file: no word is free for files");
  assert.equal(filesForm(runner({})), "list", "no template: the runner names files only");
});

test("files_form in test-config.json overrides what the template says", () => {
  assert.equal(filesForm(runner({ selector_template: ["{test_file}", "{test_function}"], files_form: "list" })), "list");
  assert.equal(filesForm(runner({ files_form: "file" })), "file");
  assert.equal(filesForm(runner({ files_form: "suite" })), "suite");
  assert.throws(() => ownFilePlan(config({ r: runner({ files_form: "many" }) }), { runner_id: "r", test_file: "tests/a.test.x" }), TestRunRefused);
});

// A test's own file: what pb runs when a run of the test alone cannot be read.
const ownFile = (cfg, id, file) => ownFilePlan(cfg, { runner_id: id, test_file: file }).argv;

test("a test's own file runs alone, in the form each runner takes; a suite-form runner runs whole", () => {
  assert.deepEqual(ownFile(config({ mod: MOD }), "mod", "mod/a.test.tsx"), ["node", "cli/mod-test-one.mjs", "mod/a.test.tsx"], "a pair-form runner gets the file, and nothing in its name slot");
  assert.deepEqual(ownFile(config({ r: runner({ files_form: "file" }) }), "r", "tests/a.test.x"), ["run-tests", "tests/a.test.x"]);
  assert.deepEqual(ownFile(config({ r: runner({ files_form: "suite" }) }), "r", "tests/a.test.x"), ["run-tests", "tests"]);
  assert.deepEqual(ownFile(config({ pytest: PYTEST }), "pytest", "tests/test_a.py"), ["uv", "run", "--extra", "dev", "pytest", "tests/test_a.py", "-v"], "run_args after the file");
  assert.deepEqual(ownFile(config({ node: NODE }), "node", "tests/js/a.test.mjs"), ["node", "--test", "tests/js/a.test.mjs"]);
});

test("the selected tests of a pair-form runner run one by one, never as one argv of every file and name", () => {
  const dir = mkdtempSync(join(tmpdir(), "pb-forms-"));
  mkdirSync(join(dir, "artifacts"));
  const key = "code-tdd.create-test-placeholders.-.r1.a1";
  const row = (id, file) => ({ test_id: id, test_case_id: id, scenario_id: "s1", runner_id: "mod", test_file: file, test_function: id });
  writeFileSync(join(dir, "artifacts", `${key}.json`), JSON.stringify({ pb_key: key, tests: [row("t0", "mod/a.test.tsx"), row("t1", "mod/b.test.tsx")] }));
  const { plans } = selectedPlans(config({ mod: MOD }), join(dir, "artifacts"), { name: "code-tdd", attempt: 1 });
  assert.deepEqual(plans.map(({ argv }) => argv), [["node", "cli/mod-test-one.mjs", "mod/a.test.tsx", "t0"], ["node", "cli/mod-test-one.mjs", "mod/b.test.tsx", "t1"]]);
});

test("a mod suite's failing row is read as a failing test", async () => {
  const lines = ["mod/a.test.tsx:", "(pass) shows the band [12.3ms]", "(fail) hides the band [4.1ms]", " 1 pass", " 1 fail"];
  const run = await runPlan({ runner: "mod", argv: [process.execPath, "-e", `console.log(${JSON.stringify(lines.join("\n"))}); process.exit(1)`], timeoutMs: 30_000 }, process.cwd());
  assert.deepEqual(run.failures, ["(fail) hides the band"]);
});

test("a mod failure line names its test without the reporter's mark, as the flaky list shows it", async () => {
  const { flakyTestName } = await import("../../shared-node/flaky.mjs");
  assert.equal(flakyTestName("(fail) hides the band"), "hides the band");
});

// A monorepo's runners (several packages, several tools), named generically: each gets the form its own words say.
test("a monorepo's runners each get their own form", () => {
  const cfg = config({
    web: runner({ command: "pnpm --filter web exec vitest run", test_directory: "apps/web", file_pattern: "*.test.ts", selector_template: ["{test_file}", "-t", "{test_function}"] }),
    api: runner({ command: "uv run pytest", test_directory: "services/api/tests", file_pattern: "test_*.py", run_args: ["-m", "not slow"], selector_template: ["{test_file}::{test_function}"] }),
    e2e: runner({ command: "npx playwright test", test_directory: "e2e", file_pattern: "*.spec.ts", selector_template: ["{test_file}", "--grep", "{test_function}"] }),
    tool: runner({ command: "scripts/test-one.sh", test_directory: "tools", file_pattern: "*_test.sh", selector_template: ["{test_file}", "{test_function}"] }),
  });
  assert.deepEqual(ownFile(cfg, "web", "apps/web/a.test.ts"), ["pnpm", "--filter", "web", "exec", "vitest", "run", "apps/web/a.test.ts"]);
  assert.deepEqual(ownFile(cfg, "api", "services/api/tests/test_a.py"), ["uv", "run", "pytest", "services/api/tests/test_a.py", "-m", "not slow"]);
  assert.deepEqual(ownFile(cfg, "e2e", "e2e/a.spec.ts"), ["npx", "playwright", "test", "e2e/a.spec.ts"]);
  assert.deepEqual(ownFile(cfg, "tool", "tools/a_test.sh"), ["scripts/test-one.sh", "tools/a_test.sh"], "a file-and-name script gets its one file");
});
