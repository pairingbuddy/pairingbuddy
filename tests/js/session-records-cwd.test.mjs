import { test } from "node:test";
import assert from "node:assert/strict";

test("start record stores the session cwd", () => {
  assert.fail("not implemented: the session-start record must store the hook payload cwd");
});

test("done record stores the session cwd and the wake runs there", () => {
  assert.fail("not implemented: the done record must store the Stop hook cwd, and a routed task must wake the session in that folder");
});
