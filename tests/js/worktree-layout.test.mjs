// A unit with its own worktree: the run's state is in the root checkout and the work is in the worktree. The real-CLI tests
// run again in that layout (PB_FIXTURE_WORKTREE in real-cli-repo.mjs), so every path they take, the recoveries included,
// is shown to do its git work, test runs and file reads in the worktree. They also fail when the root checkout changed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const FILES = ["clean-attempts", "code-tdd-real-cli", "flaky-cli", "given-up-leftovers", "red-build-recovery", "red-suite-mend", "runner-names", "runner-return"];

const runInWorktreeLayout = (name) => new Promise((resolve) => {
  // NODE_TEST_CONTEXT would make the inner run report to this one instead of printing.
  const { NODE_TEST_CONTEXT: _outer, ...env } = process.env;
  const child = spawn(process.execPath, ["--test", "--test-reporter=tap", fileURLToPath(new URL(`./${name}.test.mjs`, import.meta.url))], { env: { ...env, PB_FIXTURE_WORKTREE: "1" } });
  let output = "";
  child.stdout.on("data", (text) => { output += text; });
  child.stderr.on("data", (text) => { output += text; });
  child.on("close", (code) => resolve({ code, output }));
});

for (const name of FILES) {
  test(`${name} holds for a unit whose worktree is apart from the run's state`, { concurrency: true }, async () => {
    const { code, output } = await runInWorktreeLayout(name);

    assert.equal(code, 0, output.split("\n").filter((line) => /^\s*not ok|error:/.test(line)).join("\n") || output.slice(-2000));
    assert.match(output, /^# pass [1-9]/m, "the tests ran");
  });
}
