// Scenario: a short plain report is written whenever the watcher ends, and its location is printed.
// Placeholders: each one fails until its case is built.
import { test } from "node:test";
import assert from "node:assert/strict";

test("summary states what got done, what is parked and the open questions, with empty sections said", () => {
  assert.fail("not implemented: summary-content");
});

test("summary caps each list and line and says how many more there are", () => {
  assert.fail("not implemented: summary-is-bounded");
});

test("summary is written and its path printed when the watcher ends because nothing can go on", () => {
  assert.fail("not implemented: summary-on-done");
});

test("summary says time ran out and its path is printed when the hours limit ends the watcher", () => {
  assert.fail("not implemented: summary-on-time-up");
});

test("summary gives the reason and a non-zero exit when the watcher stops itself", () => {
  assert.fail("not implemented: summary-on-stop");
});

test("summary is written and its path printed when the human pauses the run", () => {
  assert.fail("not implemented: summary-on-pause");
});

test("summary is still written and non-zero exit when Ctrl-C or SIGTERM stops the watcher", () => {
  assert.fail("not implemented: summary-on-interrupt");
});
