// Task 114: band and pane STATUS use one phrase for the same state at the end of the code run and in the publish run.
import { test } from "node:test";
import assert from "node:assert/strict";

test("end-of-code-run-same-phrase", () => {
  assert.fail("not implemented: at the end of the code run the band and STATUS both say the next step is writing the pull request");
});

test("publish-run-status-not-working-all-done", () => {
  assert.fail("not implemented: in the publish run STATUS never reads 'working · all steps done', and band and STATUS give the same phrase");
});

test("mid-run-working-status-unchanged", () => {
  assert.fail("not implemented: while a stage is running mid-run, band and STATUS still show it as working");
});
