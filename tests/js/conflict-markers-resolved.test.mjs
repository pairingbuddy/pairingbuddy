// The merge of origin/feature/deterministic-workflows left conflicts in four files. Each resolved file must keep the
// unit's own change and what origin brought in, and no tracked text file may carry a line-start conflict marker.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

test("changelog-no-markers", () => {
  assert.fail("not implemented: CHANGELOG.md has no line starting with a conflict marker");
});

test("cli-pb-no-markers", () => {
  assert.fail("not implemented: cli/pb.mjs has no line starting with a conflict marker");
});

test("shared-verbs-no-markers", () => {
  assert.fail("not implemented: shared-node/verbs.mjs has no conflict marker line");
});

test("verbs-test-no-markers", () => {
  assert.fail("not implemented: tests/js/verbs.test.mjs has no conflict marker line");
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
