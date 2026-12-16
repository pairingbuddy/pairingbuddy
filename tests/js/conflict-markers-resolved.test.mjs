// The merge of origin/feature/deterministic-workflows left conflicts in four files. Each resolved file must keep the
// unit's own change and what origin brought in, and no tracked text file may carry a line-start conflict marker.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const repoFile = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
// A bare seven-"=" line is also a markdown setext underline, so it counts as a marker only in a file that has an
// opening or closing marker too: a real conflict always carries one.
const markerLines = (text) => {
  const lines = text.split("\n");
  const edges = lines.filter((line) => /^(<{7}|>{7})( |$)/.test(line));
  const separators = edges.length > 0 ? lines.filter((line) => /^={7}$/.test(line)) : [];
  return [...edges, ...separators];
};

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
    "- `sequence-tasks` no longer has Step 3 (the self-review of the plan it wrote)",
    "- What waits for you is in your face.",
    "- The publish question no longer says a comment was posted before it was.",
    "- The PR drafter drafts a comment only when the human wants one",
    "- A PR redraft works from the current diff",
  ];

  const headings = text.split("\n").filter((line) => line === "## [Unreleased]");
  const counts = entries.map((entry) => sut.split(entry).length - 1);

  assert.notEqual(start, -1, "CHANGELOG.md has no [Unreleased] section");
  assert.equal(headings.length, 1, "the [Unreleased] heading is duplicated");
  assert.deepEqual(counts, entries.map(() => 1),"each side's entry must appear exactly once in [Unreleased]");
});

test("repo-no-markers-anywhere", () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const skipped = new Set([".git", "node_modules", ".venv", ".pairingbuddy"]);
  const walk = (dir) =>
    readdirSync(`${root}${dir}`, { withFileTypes: true }).flatMap((entry) => {
      if (skipped.has(entry.name)) return [];
      const path = `${dir}${entry.name}`;
      return entry.isDirectory() ? walk(`${path}/`) : entry.isFile() ? [path] : [];
    });
  const listFiles = () => {
    try {
      return execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] })
        .split("\0")
        .filter(Boolean);
    } catch {
      return walk("");
    }
  };
  const tracked = listFiles().filter((path) => existsSync(`${root}${path}`));

  const found = tracked.flatMap((path) => {
    const text = readFileSync(`${root}${path}`).toString("utf8");
    if (text.includes("\0")) return [];
    return markerLines(text).map((line) => `${path}: ${line}`);
  });

  assert.deepEqual(found, [], "tracked files still have conflict marker lines");
});
