// Scenario: the watcher never drives a session on main, master or a protected branch.
// Placeholders: each one fails until its case is built.
import { test } from "node:test";
import assert from "node:assert/strict";

test("watch on main or master exits non-zero naming the branch and starts no session", () => {
  assert.fail("not implemented: refuses-main-and-master");
});

test("watch on a branch the git config marks protected exits non-zero and starts no session", () => {
  assert.fail("not implemented: refuses-protected-branch");
});
