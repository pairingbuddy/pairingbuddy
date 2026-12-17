// A suite run never leaves new files in the repo checkout.
//
// Tests that run a script or pb work in a temp folder; a file one leaves behind (an ignored
// `.pairingbuddy/` one too) can break a test that compares snapshots of the checkout.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { CACHES, leakedFiles, untrackedFiles } from "./helpers/checkout-leaks.mjs";
import { tempDir } from "./helpers/sandbox.mjs";

function gitRepo(t) {
  const dir = tempDir(t, "repo-guard-");
  execFileSync("git", ["init", "-q", dir]);
  writeFileSync(join(dir, ".gitignore"), ".pairingbuddy/\n");
  writeFileSync(join(dir, "kept.txt"), "kept\n");
  execFileSync("git", ["-C", dir, "add", "."]);
  return dir;
}

test("lists untracked and ignored files but not tracked ones", (t) => {
  const repo = gitRepo(t);
  mkdirSync(join(repo, ".pairingbuddy"));
  writeFileSync(join(repo, ".pairingbuddy", ".solo-spinner-index"), "1");
  writeFileSync(join(repo, "stray.txt"), "x");

  assert.deepEqual(untrackedFiles(repo), new Set([".pairingbuddy/.solo-spinner-index", "stray.txt"]));
});

test("leaves out caches that any run writes", (t) => {
  const repo = gitRepo(t);
  for (const cache of CACHES) {
    mkdirSync(join(repo, "pkg", cache), { recursive: true });
    writeFileSync(join(repo, "pkg", cache, "file"), "x");
  }

  assert.deepEqual(untrackedFiles(repo), new Set());
});

test("a file that was there before the run is not a leak", () => {
  const before = new Set(["stray.txt"]);
  const after = new Set(["stray.txt", ".pairingbuddy/.solo-spinner-index"]);

  assert.deepEqual(leakedFiles(before, after), [".pairingbuddy/.solo-spinner-index"]);
});
