// The merge of origin/feature/deterministic-workflows left conflicts in four files. Each resolved file must keep the
// unit's own change and what origin brought in, and no tracked text file may carry a line-start conflict marker.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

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
  const text = repoFile("CHANGELOG.md");
  const start = text.indexOf("## [Unreleased]");
  const end = text.indexOf("\n## [", start + 1);
  const sut = text.slice(start, end);
  const entries = [
    "- A `plan-sequence` stage (`workflows-src/stages/plan-sequence.mjs`)",
    "- The `plan-sequence` fix loop saves the plan",
    "- A `plan-tracers` stage (`workflows-src/stages/plan-tracers.mjs`)",
    "- A plan unit that uses what an earlier unit adds now has to say so.",
    "- `pb human take-base` merges the unit's moved base in mid-task",
  ];

  const headings = text.split("\n").filter((line) => line === "## [Unreleased]");
  const counts = entries.map((entry) => sut.split(entry).length - 1);

  assert.notEqual(start, -1, "CHANGELOG.md has no [Unreleased] section");
  assert.equal(headings.length, 1, "the [Unreleased] heading is duplicated");
  assert.deepEqual(counts, [1, 1, 1, 1, 1], "each side's entry must appear exactly once in [Unreleased]");
});

test("repo-no-markers-anywhere", () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
    .split("\0")
    .filter(Boolean);

  const found = tracked.flatMap((path) => {
    const text = readFileSync(`${root}${path}`).toString("utf8");
    if (text.includes("\0")) return [];
    return markerLines(text).map((line) => `${path}: ${line}`);
  });

  assert.deepEqual(found, [], "tracked files still have conflict marker lines");
});

test("marker-mentions-in-strings-allowed", () => {
  assert.fail("not implemented: files that mention markers mid-line in strings do not trip the marker check");
});
