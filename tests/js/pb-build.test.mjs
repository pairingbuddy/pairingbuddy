// pb's build is the code that runs: the plugin folder's own commit when it is a checkout of its own, else a hash of pb's own
// files. Never a version string two different builds share, and never anything that moves as pb runs (its state, the
// project around it), so the same code is the same build and a parked unit is never taken up for a change that is none.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { pbBuild } from "../../shared-node/pb-build.mjs";

function pluginCopy(dir, { code = "export const x = 1;\n", version = "1.0.0" } = {}) {
  mkdirSync(join(dir, ".claude-plugin"), { recursive: true });
  writeFileSync(join(dir, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "pairingbuddy", version }));
  mkdirSync(join(dir, "shared-node"));
  writeFileSync(join(dir, "shared-node", "a.mjs"), code);
  return dir;
}

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), "pb-build-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("a plugin copy that is no checkout of its own is named by its files, not its version", (t) => {
  const one = pluginCopy(tempDir(t));
  const same = pluginCopy(tempDir(t));
  const changed = pluginCopy(tempDir(t), { code: "export const x = 2;\n" });
  assert.equal(pbBuild(one), pbBuild(same), "the same code is the same build");
  assert.notEqual(pbBuild(one), pbBuild(changed), "other code under the same version is another build");
  assert.notEqual(pbBuild(one), "v1.0.0");
});

test("what pb writes as it runs, and the project around the plugin, never change its build", (t) => {
  const project = tempDir(t);
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd: project, encoding: "utf8" }).trim();
  git("init", "-q");
  const dir = pluginCopy(join(project, "plugin"));
  git("add", "-A");
  git("commit", "-q", "-m", "one");
  const before = pbBuild(dir);
  assert.notEqual(before, git("rev-parse", "HEAD"), "the project's HEAD is no build of pb's");
  mkdirSync(join(dir, ".pairingbuddy", "run"), { recursive: true });
  writeFileSync(join(dir, ".pairingbuddy", "run", "unit.json"), "{}");
  mkdirSync(join(dir, "node_modules"));
  writeFileSync(join(dir, "node_modules", "dep.js"), "1");
  writeFileSync(join(project, "app.js"), "1");
  git("add", "app.js");
  git("commit", "-q", "-m", "two");
  assert.equal(pbBuild(dir), before);
});

// The mod reads the build from the same rule, by running this file: one rule names pb's build for the CLI and the pane.
test("run on its own, the build file prints the build pb names in process", () => {
  const env = { ...process.env };
  delete env.PB_BUILD;
  const printed = execFileSync(process.execPath, [new URL("../../shared-node/pb-build.mjs", import.meta.url).pathname], { encoding: "utf8", env }).trim();
  assert.equal(printed, pbBuild());
});
