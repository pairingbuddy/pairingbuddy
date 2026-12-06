// pb's own checks against this repo's real runners: pytest, node --test and the mod runner (cli/mod-test-one.mjs over
// `claude plugin test`), in the call forms pb hands them for a real change to cli/pb.mjs and shared-node/. Every fake
// runner in the other tests took a list of files, so #139's check shipped calling the mod runner with fifty files, which
// it reads as a file and a test name; pb's own build hit it on its first GREEN that touched cli/ (2026-12-05). This test
// runs each runner for real, in the form pb picks, so a form a real runner does not take fails here first.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { codeDependentTestFiles } from "../../shared-node/dependents.mjs";
import { definesTests, filePlans, fullSuitePlans, isTestFileOf, ranNoTestIn, runPlan } from "../../shared-node/test-run.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");

// This repo's runners, as its .pairingbuddy/test-config.json names them, with in-repo commands.
const CONFIG = {
  source_directory: ".",
  default_runner: "pytest",
  runners: {
    pytest: { name: "pytest", command: "uv run --extra dev pytest", test_directory: "tests", file_pattern: "test_*.py", run_args: ["-q"], selector_template: ["{test_file}::{test_function}"] },
    mod: { name: "mod", command: "node cli/mod-test-one.mjs", test_directory: "mod", file_pattern: "*.test.tsx", run_args: [], selector_template: ["{test_file}", "{test_function}"] },
    node: { name: "node", command: "node --test", test_directory: "tests/js", file_pattern: "*.test.mjs", run_args: [], selector_template: ["--test-name-pattern=^{test_function}$", "{test_file}"] },
  },
};

const CHANGED = ["cli/pb.mjs", "shared-node/labels.mjs"];

function reached() {
  const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard"], { cwd: ROOT, encoding: "utf8" }).split("\n").filter((file) => /\.(?:[cm]?[jt]sx?|py)$/.test(file));
  const readText = (file) => {
    try {
      return statSync(join(ROOT, file)).size <= 1024 * 1024 ? readFileSync(join(ROOT, file), "utf8") : "";
    } catch {
      return "";
    }
  };
  return { ...codeDependentTestFiles({ changed: CHANGED, files, readText, isTestFile: isTestFileOf(CONFIG) }), readText };
}

const hasClaude = () => spawnSync("claude", ["--version"], { encoding: "utf8" }).status === 0;

test("a change to cli/pb.mjs reaches tests of all three runners, and each gets a form it takes", () => {
  const { full, files } = reached();
  assert.equal(full, false);
  const by = (dir) => files.filter((file) => file.startsWith(dir));
  assert.ok(by("mod/").length > 1, "mod tests use the code");
  assert.ok(by("tests/js/").length > 1, "node tests use the code");
  assert.ok(files.some((file) => file.endsWith(".py")), "pytest tests use the code");
  const plans = Object.fromEntries(filePlans(CONFIG, files, ROOT).map((plan) => [plan.runner, plan.argv]));
  const modWhole = fullSuitePlans(CONFIG, ROOT).find(({ runner }) => runner === "mod").argv;
  assert.deepEqual(plans.mod, modWhole, "the mod runner takes a file and a name, so its many files run as its whole run");
  for (const [runner, argv] of Object.entries(plans)) {
    const words = argv.slice(CONFIG.runners[runner].command.split(" ").length);
    if (runner !== "mod") assert.ok(words.length > 1, `${runner} takes its files in one run`);
  }
});

// Bounded: two reached files per runner, so the check stays a check. The mod runner's whole run is the real
// `claude plugin test .`; without claude on PATH that part cannot run here, and says so.
test("each real runner, called in pb's form for files the change reaches, runs their tests and passes", async (t) => {
  const { files, readText } = reached();
  const light = [
    ...files.filter((file) => /^tests\/test_[^/]+\.py$/.test(file)).slice(0, 2),
    ...["tests/js/stop-code-plain-names.test.mjs", "tests/js/plain-names.test.mjs"].filter((file) => files.includes(file)),
    ...files.filter((file) => file.startsWith("mod/")).slice(0, 2),
  ];
  const plans = filePlans(CONFIG, light, ROOT);
  for (const plan of plans) {
    if (plan.runner === "mod" && !hasClaude()) {
      t.diagnostic("claude is not on PATH: the mod runner's whole run is not checked here");
      continue;
    }
    const run = await runPlan({ ...plan, timeoutMs: 540_000 }, ROOT);
    const said = `${plan.argv.join(" ")} exited ${run.exitCode}:\n${run.excerpt.slice(-1500)}`;
    assert.doesNotMatch(run.excerpt, /no test named/, `pb called ${plan.runner} in a form it does not take: ${said}`);
    assert.equal(run.timedOut, false, said);
    assert.equal(run.exitCode, 0, said);
    assert.equal(ranNoTestIn(run, (file) => definesTests(readText(file))), null, said);
  }
});
