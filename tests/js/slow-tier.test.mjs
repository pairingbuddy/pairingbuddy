// Tests for tests/js/slow-tier.mjs: a slow file runs none of its tests without PB_SLOW=1 and all of them with it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const FIXTURE = "tests/fixtures/js_harness/slow_file.fixture.mjs";

function runSlowFixture(slow) {
  const dir = mkdtempSync(join(tmpdir(), "slow-tier-"));
  const log = join(dir, "ran.txt");
  const env = { ...process.env, SLOW_FIXTURE_LOG: log };
  delete env.PB_SLOW;
  delete env.NODE_TEST_CONTEXT;
  if (slow) env.PB_SLOW = "1";
  try {
    const result = spawnSync("node", ["--test", "--test-reporter=tap", FIXTURE], { cwd: ROOT, env, encoding: "utf8" });
    return { status: result.status, output: `${result.stdout}\n${result.stderr}`, ran: existsSync(log) ? readFileSync(log, "utf8") : null };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a slow file run without PB_SLOW runs none of its tests", () => {
  const run = runSlowFixture(false);

  assert.equal(run.ran, null, "no test of a slow file runs in the step suite");
  assert.match(run.output, /slow tier/);
});

test("a slow file run with PB_SLOW runs its tests", () => {
  const run = runSlowFixture(true);

  assert.equal(run.status, 0, run.output);
  assert.equal(run.ran, "ran\n");
});
