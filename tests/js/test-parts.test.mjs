// Tests for tests/js/test-parts.mjs: a run with PB_TEST_PART=<i>/<n> keeps every n-th test of a file, so the parts together run each test once.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const FIXTURE = "tests/fixtures/js_harness/five_parts.test.mjs";

function runFixture(part) {
  const env = { ...process.env };
  delete env.PB_TEST_PART;
  delete env.NODE_TEST_CONTEXT;
  if (part !== undefined) env.PB_TEST_PART = part;
  const result = spawnSync("node", ["--test", "--test-reporter=tap", FIXTURE], { cwd: ROOT, env, encoding: "utf8" });
  const names = [...result.stdout.matchAll(/^ok \d+ - (part fixture test \d)$/gm)].map((m) => m[1]).sort();
  return { status: result.status, names, output: `${result.stdout}\n${result.stderr}` };
}

test("the parts of a file run each of its tests exactly once", () => {
  const seen = ["1/2", "2/2"].map((part) => {
    const run = runFixture(part);
    assert.equal(run.status, 0, run.output);
    return run.names;
  });

  assert.ok(seen[0].length > 0 && seen[1].length > 0, "each part runs some tests");
  assert.deepEqual(seen[0].filter((name) => seen[1].includes(name)), [], "no test runs in two parts");
  assert.deepEqual([...seen[0], ...seen[1]].sort(), [1, 2, 3, 4, 5].map((n) => `part fixture test ${n}`));
});

test("without a part a split file runs all its tests", () => {
  const run = runFixture(undefined);

  assert.equal(run.status, 0, run.output);
  assert.equal(run.names.length, 5);
});

for (const part of ["0/2", "3/2", "2", "a/b"]) {
  test(`a malformed part ${part} fails the file`, () => {
    const run = runFixture(part);

    assert.notEqual(run.status, 0, `PB_TEST_PART=${part} must not pass:\n${run.output}`);
  });
}
