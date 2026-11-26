// Task 114: after the fixes, smokes S1 to S6 and S9 pass within their cost and time caps. These are live runs, so each
// placeholder stands for a recorded run, not a deterministic assertion.
import { test } from "node:test";
import assert from "node:assert/strict";

test("s1-to-s6-pass-within-caps", () => {
  assert.fail("not implemented: S1, S2, S3, S4, S5 and S6 each finish green and under their caps");
});

test("s9-reruns-green-within-cap", () => {
  assert.fail("not implemented: the re-run of S9 passes both phases within the $6 cap, with both units published and the forced phase stopped");
});

test("s9-rerun-keeps-stage-reports", () => {
  assert.fail("not implemented: the S9 re-run capture keeps its stage reports and refuter artifacts in the committed folder so R20 claims can be checked");
});
