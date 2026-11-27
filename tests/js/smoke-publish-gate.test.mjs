import { test } from "node:test";
import assert from "node:assert/strict";

// Tests for the publish gate outcome each live smoke fixes in its own setup (tests/smoke/s3.mjs, s4.mjs, s5.mjs, s6.mjs, s9.mjs).
// The live runs are by hand and are not test cases here.

test("s3-setup-fixes-the-publish-gate-to-ask-whatever-the-model-leaves-open", () => {
  assert.fail("not implemented: S3 setup fixes the publish gate to ask the human, with a reason other than the missing lens record, regardless of whether the model leaves a question open");
});

test("s4-setup-fixes-the-publish-gate-to-pass-whatever-the-model-leaves-open", () => {
  assert.fail("not implemented: S4 setup fixes the publish gate to pass by itself, regardless of whether the model leaves a question open");
});

test("smoke-fixed-gate-outcome-matches-what-each-smoke-asserts", () => {
  assert.fail("not implemented: for S3, S4, S5, S6 and S9, the gate outcome each setup fixes is the one its assertions expect, so no smoke fixes one outcome and asserts the other");
});

test("smoke-gate-outcome-is-applied-before-the-claude-run-starts", () => {
  assert.fail("not implemented: the mechanism that fixes the gate outcome is applied before the claude run starts, so the model's own output cannot change it");
});
