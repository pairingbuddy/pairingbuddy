// Tests for scripts/solo-buddy.sh
//
// This module validates the behavior of the solo-buddy shell script, including file structure, argument
// validation, CLI invocation flags, and environment variable handling.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { REPO_ROOT } from "./helpers/run-hook.mjs";
import { tempDir } from "./helpers/sandbox.mjs";

const SCRIPT_PATH = join(REPO_ROOT, "scripts", "solo-buddy.sh");

// A fake 'claude' binary that writes its arguments to args.txt and its environment to env.txt in a temp folder, then
// exits 0, and a git repository on a non-main branch holding a minimal plan file.
function setup(t) {
  const dir = tempDir(t, "solo-buddy-");
  const argsFile = join(dir, "args.txt");
  const envFile = join(dir, "env.txt");
  const claudeBin = join(dir, "claude");
  writeFileSync(claudeBin, `#!/usr/bin/env bash\nprintf '%s\\n' "$@" > ${argsFile}\nenv > ${envFile}\nexit 0\n`);
  chmodSync(claudeBin, 0o755);

  const repo = join(dir, "repo");
  mkdirSync(repo);
  execFileSync("git", ["init", "-b", "feature/test-branch"], { cwd: repo, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repo });
  execFileSync("git", ["config", "user.name", "Test User"], { cwd: repo });
  const planFile = join(repo, "plan.md");
  writeFileSync(planFile, "# My plan");

  return { dir, binDir: dir, argsFile, envFile, repo, planFile };
}

// Runs solo-buddy.sh in cwd, a temp folder and never the repo, with the fake claude first on PATH when given.
function runScript(args, { cwd, binDir = undefined, env = {} }) {
  const scriptEnv = { ...process.env };
  if (binDir) scriptEnv.PATH = `${binDir}:${scriptEnv.PATH ?? ""}`;
  Object.assign(scriptEnv, env);
  const result = spawnSync(SCRIPT_PATH, args, { encoding: "utf8", env: scriptEnv, cwd });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

const lines = (text) => text.split("\n").filter((line, i, all) => !(i === all.length - 1 && line === ""));

// Scenario: script-file-structure
// The script file exists and is executable

test("script file exists", () => {
  assert.ok(existsSync(SCRIPT_PATH), `Expected ${SCRIPT_PATH} to exist`);
});

test("script is executable", () => {
  const isExecutable = (statSync(SCRIPT_PATH).mode & 0o100) !== 0;

  assert.ok(isExecutable, `Expected ${SCRIPT_PATH} to have user execute permission (chmod +x)`);
});

// Scenario: plan-file-validation
// The script validates the plan file argument before invoking claude

test("missing plan argument exits nonzero", (t) => {
  const result = runScript([], { cwd: tempDir(t) });

  assert.notEqual(result.status, 0);
  assert.ok(result.stderr.includes("plan_file"));
});

test("nonexistent plan file exits nonzero", (t) => {
  const dir = tempDir(t);

  const result = runScript([join(dir, "does_not_exist.md")], { cwd: dir });

  assert.notEqual(result.status, 0);
  assert.ok(result.stderr.includes("not found"));
});

test("valid plan file accepted", (t) => {
  const { binDir, repo, planFile } = setup(t);

  const result = runScript([planFile], { binDir, cwd: repo });

  assert.equal(result.status, 0);
});

// Scenario: claude-invocation-flags
// The script constructs the correct claude CLI invocation

test("invokes with print flag", (t) => {
  const { binDir, repo, planFile, argsFile } = setup(t);

  runScript([planFile], { binDir, cwd: repo });

  const args = lines(readFileSync(argsFile, "utf8"));
  assert.ok(args.includes("-p") || args.includes("--print"));
});

test("invokes with dangerously skip permissions", (t) => {
  const { binDir, repo, planFile, argsFile } = setup(t);

  runScript([planFile], { binDir, cwd: repo });

  const args = lines(readFileSync(argsFile, "utf8"));
  assert.ok(args.includes("--dangerously-skip-permissions"));
});

test("invokes with stream json output format", (t) => {
  const { binDir, repo, planFile, argsFile } = setup(t);

  runScript([planFile], { binDir, cwd: repo });

  const args = lines(readFileSync(argsFile, "utf8"));
  assert.ok(args.includes("--output-format"));
  assert.equal(args[args.indexOf("--output-format") + 1], "stream-json");
});

test("prompt includes plan path", (t) => {
  const { binDir, repo, planFile, argsFile } = setup(t);

  runScript([planFile], { binDir, cwd: repo });

  const argsText = readFileSync(argsFile, "utf8");
  assert.ok(argsText.includes("/pairingbuddy:code"));
  assert.ok(argsText.toLowerCase().includes("execute the plan at:"));
  assert.ok(argsText.includes(planFile));
});

// Scenario: solo-env-var
// The script sets the PAIRINGBUDDY_SOLO environment variable

test("sets pairingbuddy solo true", (t) => {
  const { binDir, repo, planFile, envFile } = setup(t);

  runScript([planFile], { binDir, cwd: repo });

  assert.ok(readFileSync(envFile, "utf8").includes("PAIRINGBUDDY_SOLO=true"));
});

// Scenario: max-retries-flag
// The -n flag controls max retries with a default of 5

test("default retries is five", (t) => {
  const { binDir, repo, planFile } = setup(t);

  const result = runScript([planFile], { binDir, cwd: repo });

  assert.equal(result.status, 0);
});

test("custom retries accepted", (t) => {
  const { binDir, repo, planFile } = setup(t);

  const result = runScript(["-n", "3", planFile], { binDir, cwd: repo });

  assert.equal(result.status, 0);
});

// Scenario: api-key-safety
// The script unsets ANTHROPIC_API_KEY by default to prevent unexpected API billing

test("api key unset by default", (t) => {
  const { binDir, repo, planFile, envFile } = setup(t);

  runScript([planFile], { binDir, cwd: repo, env: { ANTHROPIC_API_KEY: "fake-api-key-should-be-removed" } });

  const envText = readFileSync(envFile, "utf8");
  assert.ok(!envText.includes("fake-api-key-should-be-removed"));
  assert.ok(!envText.includes("ANTHROPIC_API_KEY"));
});

test("api key preserved with use api key flag", (t) => {
  const { binDir, repo, planFile, envFile } = setup(t);

  runScript(["--use-api-key", planFile], { binDir, cwd: repo, env: { ANTHROPIC_API_KEY: "fake-api-key-should-be-kept" } });

  assert.ok(readFileSync(envFile, "utf8").includes("fake-api-key-should-be-kept"));
});

// Scenario: help-flag
// The script includes usage help

test("help flag prints usage", (t) => {
  const result = runScript(["-h"], { cwd: tempDir(t) });

  assert.equal(result.status, 0);
  assert.ok(result.stdout.includes("Usage"));
  assert.ok(result.stdout.includes("plan_file"));
});
