// Shared helpers for the workflow bundler tests.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { REPO_ROOT } from "../helpers/run-hook.mjs";
import { tempDir } from "../helpers/sandbox.mjs";

export { REPO_ROOT };
export const BUILD_SCRIPT = join(REPO_ROOT, "scripts", "build-workflows.mjs");
export const FIXTURE_ROOT = join(REPO_ROOT, "tests", "fixtures", "workflow_bundler");
const NODE_TIMEOUT_MS = 10_000;

// Claude Code's workflow approval dialog refuses a script with a line it must cut (~4064)
export const MAX_BUNDLE_LINE = 2000;

// A temp workspace holding a copy of the fixture source tree (root), safe to extend or break per test, and a
// sibling path for the build output (out), which the build creates.
export function workspace(t) {
  const tmp = tempDir(t, "bundler-");
  const root = join(tmp, "root");
  cpSync(FIXTURE_ROOT, root, { recursive: true });
  return { tmp, root, out: join(tmp, "out"), src: join(root, "workflows-src") };
}

// Runs node with the given arguments and returns { status, stdout, stderr }.
export function runNode(args) {
  const result = spawnSync("node", args.map(String), { encoding: "utf8", timeout: NODE_TIMEOUT_MS });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

// Runs the bundler via node (with --check when asked).
export function runBuild(src, out, root, { check = false } = {}) {
  const args = [BUILD_SCRIPT];
  if (check) args.push("--check");
  args.push("--src", src, "--out", out, "--root", root);
  return runNode(args);
}

// Builds the fixture tree into out, asserts the build succeeded, and returns the result.
export function buildOk(root, out) {
  const result = runBuild(join(root, "workflows-src"), out, root);
  assert.equal(result.status, 0, result.stderr);
  return result;
}

// Asserts a failed build that names `named` in a clean message with no stack trace.
export function assertCleanFailure(result, named) {
  assert.notEqual(result.status, 0, result.stdout + result.stderr);
  assert.ok(result.stderr.includes(named), `the message must name ${named}: ${result.stderr}`);
  assert.ok(!result.stderr.includes("\n    at "), "the failure must be a clean message, no stack trace");
}

// Asserts the output directory is absent or empty.
export function assertNothingWritten(out) {
  assert.ok(!existsSync(out) || readdirSync(out).length === 0, "no output may be written on failure");
}

export function appendTo(path, text) {
  writeFileSync(path, readFileSync(path, "utf8") + text);
}
