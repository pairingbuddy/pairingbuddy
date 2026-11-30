// Two failed runs fail "the same way" when only times, durations, temp paths and hex ids differ between them.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { failedTheSameWay } from "../../shared-node/failure-signature.mjs";

const failed = (excerpt, over = {}) => ({ passed: false, exitCodes: [1], timedOut: false, excerpt, ...over });

describe("failedTheSameWay", () => {
  test("ignores times, durations, temp paths and hex ids", () => {
    const a = failed("2026-11-30T18:01:02Z ran in 12ms\nError: refused at /tmp/pb-abc123/repo/x.mjs:4 (commit 1a2b3c4d)");
    const b = failed("2026-11-30T18:09:57Z ran in 0.8s\nError: refused at /private/var/folders/zz/T/pb-9q/repo/x.mjs:4 (commit 9f8e7d6c)");

    assert.equal(failedTheSameWay(a, b), true);
  });

  test("a different message, exit code or a timeout is another failure", () => {
    const base = failed("Error: refused");

    assert.equal(failedTheSameWay(base, failed("Error: missing")), false);
    assert.equal(failedTheSameWay(base, failed("Error: refused", { exitCodes: [2] })), false);
    assert.equal(failedTheSameWay(base, failed("Error: refused", { timedOut: true })), false);
  });

  test("a run that passed is no failure to compare", () => {
    assert.equal(failedTheSameWay(failed("x"), { ...failed("x"), passed: true }), false);
  });
});
