// The merge of origin/feature/deterministic-workflows left conflicts in four files. Each resolved file must keep the
// unit's own change and what origin brought in, and no tracked text file may carry a line-start conflict marker.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const repoFile = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const markerLines = (text) =>
  text.split("\n").filter((line) => /^(<{7}( |$)|={7}$|>{7}( |$))/.test(line));

test("changelog-no-markers", () => {
  const sut = repoFile("CHANGELOG.md");

  const found = markerLines(sut);

  assert.deepEqual(found, [], "CHANGELOG.md still has conflict marker lines");
});

test("cli-pb-no-markers", () => {
  const sut = repoFile("cli/pb.mjs");

  const found = markerLines(sut);

  assert.deepEqual(found, [], "cli/pb.mjs still has conflict marker lines");
});

test("shared-verbs-no-markers", () => {
  const sut = repoFile("shared-node/verbs.mjs");

  const found = markerLines(sut);

  assert.deepEqual(found, [], "shared-node/verbs.mjs still has conflict marker lines");
});

test("verbs-test-no-markers", () => {
  const sut = repoFile("tests/js/verbs.test.mjs");

  const found = markerLines(sut);

  assert.deepEqual(found, [], "tests/js/verbs.test.mjs still has conflict marker lines");
});

test("changelog-keeps-both-sides", () => {
  assert.fail("not implemented: CHANGELOG.md [Unreleased] keeps both sides' entries with no duplicated heading");
});

test("verbs-keeps-both-sides", () => {
  assert.fail("not implemented: shared-node/verbs.mjs and cli/pb.mjs keep both sets of verbs, and the modules import");
});

test("repo-no-markers-anywhere", () => {
  assert.fail("not implemented: no tracked text file has a line starting with a conflict marker");
});

test("marker-mentions-in-strings-allowed", () => {
  assert.fail("not implemented: files that mention markers mid-line in strings do not trip the marker check");
});
