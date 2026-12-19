// Scenario: review subject. A review reads the task's own changes, never the whole branch, and reads all of them: the
// diff is cut into pieces a reviewer can read whole, and nothing of it is dropped.
import { test } from "node:test";
import assert from "node:assert/strict";

import { PIECE_MAX_BYTES, PIECE_MAX_LINES, cycleBaseOf, earlierRoundOf, reviewBaseOf, subjectIndex, subjectPieces } from "../../shared-node/snapshot.mjs";
import { lensParts } from "../../shared-node/lens-merge.mjs";

const fileDiff = (name, lines) => [
  `diff --git a/${name} b/${name}`, "new file mode 100644", "index 0000000..1111111", "--- /dev/null", `+++ b/${name}`, `@@ -0,0 +1,${lines} @@`,
  ...Array.from({ length: lines }, (_, i) => `+${name} line ${i}`),
].join("\n");
const diffOf = (files) => `${files.map(([name, lines]) => fileDiff(name, lines)).join("\n")}\n`;
const lineCount = (text) => text.split("\n").length;

const UNIT = { baseSha: "base0", tasks: [{ title: "Task 1", headSha: "task1head" }, { title: "Task 2", headSha: "task2head" }] };

test("a task run in a unit reviews from where the unit's last ended task left HEAD", () => {
  assert.equal(reviewBaseOf({ unit: UNIT, ledger: { kind: "code" } }), "task2head");
});

test("the unit's first task reviews from the unit's base", () => {
  assert.equal(reviewBaseOf({ unit: { ...UNIT, tasks: [] }, ledger: { kind: "code" } }), "base0");
});

test("a publish run, a refresh run and a snapshot outside a run review the whole unit", () => {
  for (const ledger of [{ kind: "publish" }, { kind: "refresh" }, null]) {
    assert.equal(reviewBaseOf({ unit: UNIT, ledger }), "base0", `ledger ${JSON.stringify(ledger)}`);
  }
});

// Live, 2026-12-16 (T8a Rework 1): after a base merge, the rework's intake read the whole merged diff (9 pieces) as its
// subject. A task reviews its own changes: a base merge HEAD holds past the last task, made before any commit of the run,
// starts the subject; what the base brought in is no part of the task.
const ANCESTRY = { "task2head": ["base0", "task1head"], merge1: ["base0", "task1head", "task2head"], merge2: ["base0", "task1head", "task2head", "merge1"], c1: ["base0", "task1head", "task2head"], HEAD: ["base0", "task1head", "task2head", "merge1", "merge2", "c1"] };
const holds = (sha, of) => sha === of || (ANCESTRY[of] ?? []).includes(sha);

// Live: each safety-net round re-reviewed the whole task and found 3 to 4 new edge gaps, so the net never converged. A later
// round reviews only what changed since the HEAD the round before it reviewed, and checks that round's findings and gaps.
test("a later safety-net round starts from the HEAD the round before it reviewed; the first round, or a HEAD rolled past, from the task", () => {
  const net = "code-safety-net";
  const at = (attempt, subjects) => ({ stage: { name: net, attempt }, subjects });
  const one = (attempt, head, stage = net) => ({ stage, attempt, pieces: [], head });
  const subjects = [one(1, "task2head"), one(2, "merge1"), one(3, "c1", "code-tdd")];

  assert.deepEqual(earlierRoundOf({ ledger: at(3, subjects), stage: net, holds }), one(2, "merge1"), "the newest earlier round of this stage");
  assert.equal(earlierRoundOf({ ledger: at(1, subjects), stage: net, holds }), null, "the first round reviews the whole task");
  assert.equal(earlierRoundOf({ ledger: at(2, [one(1, "gone")]), stage: net, holds }), null, "HEAD no longer holds it");
  assert.equal(earlierRoundOf({ ledger: at(2, [{ stage: net, attempt: 1, pieces: [] }]), stage: net, holds }), null, "a round recorded with no HEAD");
  assert.equal(earlierRoundOf({ ledger: { ...at(3, subjects), stage: { name: "code-tdd", attempt: 3 } }, stage: net, holds }), null, "another stage");
});

test("a task run reviews from the newest base merge past its last task, not the whole merged diff", () => {
  const unit = { ...UNIT, baseMerges: [{ sha: "merge1" }], mergeConflicts: [{ sha: "merge2", files: ["a.txt"] }] };
  assert.equal(reviewBaseOf({ unit, ledger: { kind: "code", commits: [] }, holds }), "merge2");
  assert.equal(reviewBaseOf({ unit: { ...unit, mergeConflicts: [] }, ledger: { kind: "code", commits: [] }, holds }), "merge1");
});

test("a base merge taken in after the run's own commits keeps the subject from the last task, so no commit goes unreviewed", () => {
  const unit = { ...UNIT, baseMerges: [{ sha: "merge2" }] };
  const after = { ...ANCESTRY, merge2: [...ANCESTRY.merge2, "c1"] };
  assert.equal(reviewBaseOf({ unit, ledger: { kind: "code", commits: ["c1"] }, holds: (sha, of) => sha === of || (after[of] ?? []).includes(sha) }), "task2head");
});

test("a merge HEAD does not hold, or one the last task already held, is no start; the PR still reviews the whole unit", () => {
  const unit = { ...UNIT, baseMerges: [{ sha: "gone" }, { sha: "task1head" }] };
  assert.equal(reviewBaseOf({ unit, ledger: { kind: "code", commits: [] }, holds }), "task2head");
  assert.equal(reviewBaseOf({ unit: { ...UNIT, baseMerges: [{ sha: "merge1" }] }, ledger: { kind: "publish" }, holds }), "base0");
});

test("a small diff is one piece, byte for byte", () => {
  const diff = diffOf([["a.txt", 3], ["b.txt", 5]]);

  const pieces = subjectPieces(diff);

  assert.deepEqual(pieces.map(({ text }) => text), [diff]);
  assert.deepEqual(pieces[0].files, ["a.txt", "b.txt"]);
});

test("a big diff is cut into pieces that each fit one read, and together they are the whole diff", () => {
  const diff = diffOf([...Array.from({ length: 30 }, (_, n) => [`f${n}.txt`, 300]), ["huge.txt", 5000]]);

  const pieces = subjectPieces(diff);

  assert.ok(pieces.length > 1, "more than one piece");
  for (const { text } of pieces) {
    assert.ok(lineCount(text) <= PIECE_MAX_LINES + 1, `a piece has ${lineCount(text)} lines`);
    assert.ok(Buffer.byteLength(text) <= PIECE_MAX_BYTES, `a piece has ${Buffer.byteLength(text)} bytes`);
  }
  assert.equal(pieces.map(({ text }) => text).join(""), diff, "no line is dropped or repeated");
  assert.ok(pieces.filter(({ files }) => files.includes("huge.txt")).length > 1, "a file too big for one piece spans several");
});

test("a diff of very long lines is cut by bytes, not only by lines", () => {
  const long = "x".repeat(2000);
  const diff = `diff --git a/w.txt b/w.txt\n${Array.from({ length: 200 }, () => `+${long}`).join("\n")}\n`;

  const pieces = subjectPieces(diff);

  assert.ok(pieces.length > 1);
  for (const { text } of pieces) assert.ok(Buffer.byteLength(text) <= PIECE_MAX_BYTES);
  assert.equal(pieces.map(({ text }) => text).join(""), diff);
});

test("the index of a cut subject names every piece and the files in it, and says to read each whole", () => {
  const pieces = [{ text: "x", files: ["a.txt", "b.txt"] }, { text: "y", files: ["c.txt"] }];

  const index = subjectIndex(pieces, ["p/piece-01.diff", "p/piece-02.diff"], " 3 files changed", "abc..HEAD");

  assert.match(index, /2 pieces/);
  assert.match(index, /Read each piece whole/);
  assert.match(index, /p\/piece-01\.diff: a\.txt, b\.txt/);
  assert.match(index, /p\/piece-02\.diff: c\.txt/);
  assert.ok(index.includes(" 3 files changed"), "the diffstat is in the index");
  assert.ok(index.includes("git diff abc..HEAD"), "it names the range");
});

test("every piece goes to one part of each lens, a few pieces per part", () => {
  const pieces = Array.from({ length: 9 }, (_, n) => `p${n}`);

  const parts = lensParts(pieces, 4);

  assert.deepEqual(parts, [["p0", "p1", "p2", "p3"], ["p4", "p5", "p6", "p7"], ["p8"]]);
  assert.deepEqual(lensParts([], 4), [[]], "no pieces: one part, as before");
});

test("a cycle reviews from the parent of its RED commit, else of its GREEN commit, else not at all", () => {
  assert.equal(cycleBaseOf({ red: { sha: "r1" }, green: { sha: "g1" } }), "r1^");
  assert.equal(cycleBaseOf({ red: { sha: null }, green: { sha: "g1" } }), "g1^");
  assert.equal(cycleBaseOf({ red: { done: true } }), null);
  assert.equal(cycleBaseOf(undefined), null);
});
