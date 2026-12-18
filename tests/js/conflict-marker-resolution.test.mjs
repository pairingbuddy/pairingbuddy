// Scenarios: no-conflict-markers-left, both-sides-kept.
// Placeholders: each test fails until its check is written. Skips are not allowed.
import { test } from "node:test";
import assert from "node:assert/strict";

const placeholder = () => assert.fail("placeholder: not implemented");

// no-conflict-markers-left
test("changelog-has-no-conflict-markers", placeholder);
test("sequencing-tasks-test-has-no-conflict-markers", placeholder);

// both-sides-kept
test("changelog-keeps-both-sides", placeholder);
test("sequencing-tasks-test-keeps-both-sides", placeholder);
