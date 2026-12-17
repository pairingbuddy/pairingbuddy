// Tests for the workflow sync check and output pruning.
//
// Covers scenario sync-test-detects-drift. The sync test rebuilds to a temp directory
// and compares bytes against the built workflows/*.js, using node via subprocess.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  BUILD_SCRIPT,
  MAX_BUNDLE_LINE,
  REPO_ROOT,
  appendTo,
  assertCleanFailure,
  buildOk,
  runBuild,
  runNode,
  workspace,
} from "./bundler-helpers.mjs";

// The built folder's files by name, with their bytes, to compare before and after a failed build.
function snapshot(out) {
  return Object.fromEntries(readdirSync(out).map((name) => [name, readFileSync(join(out, name)).toString("hex")]));
}

test("sync passes when built files match source", (t) => {
  const { root, out, src } = workspace(t);
  buildOk(root, out);

  const result = runBuild(src, out, root, { check: true });

  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test("sync fails when built file edited", (t) => {
  // test_case_id: sync-fails-when-built-file-edited
  const { root, out, src } = workspace(t);
  buildOk(root, out);
  const builtFile = join(out, "trivial.js");
  writeFileSync(builtFile, readFileSync(builtFile, "utf8").replace("hello", "jello"));
  const editedBytes = readFileSync(builtFile);

  const result = runBuild(src, out, root, { check: true });

  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.ok(readFileSync(builtFile).equals(editedBytes), "--check must leave the edited file untouched");
});

test("sync fails when built file stale", (t) => {
  // test_case_id: sync-fails-when-built-file-stale
  const { root, out, src } = workspace(t);
  buildOk(root, out);
  appendTo(join(src, "shared", "greet.mjs"), "\nconst staleMarker = 1;\n");

  const result = runBuild(src, out, root, { check: true });

  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.ok(result.stderr.includes("differs: trivial.js"), result.stderr);
});

test("sync fails on extra built file", (t) => {
  // test_case_id: sync-fails-on-extra-or-missing-built-file
  const { root, out, src } = workspace(t);
  buildOk(root, out);
  writeFileSync(join(out, "orphan.js"), "// not produced by source\n");

  const result = runBuild(src, out, root, { check: true });

  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.ok(result.stderr.includes("extra: orphan.js"), result.stderr);
});

test("sync fails on missing built file", (t) => {
  // test_case_id: sync-fails-on-extra-or-missing-built-file
  const { root, out, src } = workspace(t);
  buildOk(root, out);
  rmSync(join(out, "trivial.js"));

  const result = runBuild(src, out, root, { check: true });

  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.ok(result.stderr.includes("missing: trivial.js"), result.stderr);
});

test("committed workflows match source", () => {
  // test_case_id: committed-workflows-match-source
  const result = runNode([BUILD_SCRIPT, "--check"]);

  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test("rebuild removes output of deleted stage", (t) => {
  // test_case_id: rebuild-removes-output-of-deleted-stage
  const { root, out, src } = workspace(t);
  buildOk(root, out);
  rmSync(join(src, "stages", "trivial.mjs"));

  const rebuild = runBuild(src, out, root);
  const check = runBuild(src, out, root, { check: true });

  assert.equal(rebuild.status, 0, rebuild.stderr);
  assert.ok(!existsSync(join(out, "trivial.js")), "rebuild must remove the built file of a deleted stage");
  assert.equal(check.status, 0, check.stdout + check.stderr);
});

test("missing explicit src fails and leaves out alone", (t) => {
  // test_case_id: rebuild-fails-on-missing-explicit-src
  const { tmp, root, out } = workspace(t);
  buildOk(root, out);
  const before = snapshot(out);

  const result = runBuild(join(tmp, "does-not-exist"), out, root);

  assertCleanFailure(result, "does-not-exist");
  assert.deepEqual(snapshot(out), before, "a failed build must leave --out unchanged");
});

test("explicit src without stages fails and leaves out alone", (t) => {
  // test_case_id: rebuild-fails-on-explicit-src-without-stages
  const { tmp, root, out } = workspace(t);
  buildOk(root, out);
  const before = snapshot(out);
  const emptySrc = join(tmp, "empty-src");
  mkdirSync(emptySrc);

  const result = runBuild(emptySrc, out, root);

  assertCleanFailure(result, "empty-src");
  assert.deepEqual(snapshot(out), before, "a failed build must leave --out unchanged");
});

test("missing explicit root fails", (t) => {
  // test_case_id: rebuild-fails-on-missing-explicit-root
  const { tmp, out, src } = workspace(t);
  const stage = join(src, "stages", "trivial.mjs");
  writeFileSync(stage, readFileSync(stage, "utf8").replace("// pb-inline ANSWER data/answer.json", ""));

  const result = runBuild(src, out, join(tmp, "no-such-root"));

  assertCleanFailure(result, "no-such-root");
  assert.ok(!existsSync(out), "a failed build must not create --out");
});

test("rebuild leaves non-built file in out", (t) => {
  // test_case_id: rebuild-keeps-non-built-files
  const { root, out } = workspace(t);
  buildOk(root, out);
  writeFileSync(join(out, "keep.js"), "// hand written, not a bundler output\n");

  buildOk(root, out);

  assert.equal(readFileSync(join(out, "keep.js"), "utf8"), "// hand written, not a bundler output\n");
});

test("check reports non-built file left by rebuild as extra", (t) => {
  // test_case_id: rebuild-keeps-non-built-files
  const { root, out, src } = workspace(t);
  buildOk(root, out);
  writeFileSync(join(out, "keep.js"), "// hand written, not a bundler output\n");
  buildOk(root, out);

  const result = runBuild(src, out, root, { check: true });

  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.ok(result.stderr.includes("extra: keep.js"), result.stderr);
});

test("committed workflows have no line over the limit", () => {
  const workflows = join(REPO_ROOT, "workflows");
  const tooLong = [];
  for (const name of readdirSync(workflows).filter((file) => file.endsWith(".js")).sort()) {
    readFileSync(join(workflows, name), "utf8")
      .split(/\r?\n/)
      .forEach((line, index) => {
        if (line.length > MAX_BUNDLE_LINE) tooLong.push(`${name}:${index + 1} (${line.length} chars)`);
      });
  }

  assert.deepEqual(tooLong, [], `lines over ${MAX_BUNDLE_LINE} chars: ${tooLong}`);
});
