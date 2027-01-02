// The publish hold for conflicts: no path offers publish while a tracked file holds a conflict marker or a base merge
// left for its resolving task still has markers. Pure rule in shared-node/gates.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { conflictPublishHold } from "../../shared-node/gates.mjs";

test("nothing marked and no merge left: publish is not held", () => {
  assert.equal(conflictPublishHold({ markedFiles: [], pendingMerges: [] }), null);
});

test("a tracked file with a marker holds publish, though no merge recorded it", () => {
  const hold = conflictPublishHold({ markedFiles: ["a.txt"], pendingMerges: [] });

  assert.deepEqual(hold.files, ["a.txt"]);
  assert.match(hold.reason, /a\.txt/);
});

test("a merge left for its resolving task holds publish, with its files and the tracked ones once each", () => {
  const hold = conflictPublishHold({ markedFiles: ["a.txt", "b.txt"], pendingMerges: [{ sha: "abcdef1234", target: "origin/main", files: ["b.txt", "c.txt"] }] });

  assert.deepEqual(hold.files, ["b.txt", "c.txt", "a.txt"]);
  assert.deepEqual(hold.merges.map(({ sha }) => sha), ["abcdef1234"]);
  assert.match(hold.reason, /abcdef1/);
});

test("a merge whose markers are gone holds publish until its Mend ends, and names no empty file list", () => {
  const hold = conflictPublishHold({ markedFiles: [], pendingMerges: [{ sha: "abcdef1234", target: "origin/main", files: [] }] });

  assert.match(hold.reason, /the merge of origin\/main at abcdef1/);
  assert.match(hold.reason, /Mend/);
  assert.doesNotMatch(hold.reason, /left in ,|left in {2}/);
});
