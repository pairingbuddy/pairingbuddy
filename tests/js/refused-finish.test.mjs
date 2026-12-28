// pb status --action never tells the session to run a finishing verb its precondition refuses (T11w, 2026-12-11: status
// and the stop hook said "run pb publish" for 18 hours while publish refused each time). Status names the refusal in its
// place (tests/js/precondition-guard.test.mjs) and keeps it as the wait the views read, so they say WAITING with the real
// reason until status names a step again.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { HUMAN_LINE, withHumanWait } from "../../shared-node/human-wait.mjs";
import { alertKind, WAITING } from "../../shared-node/glance.mjs";

describe("the views read a refusal on the same state as WAITING with its reason", () => {
  const refusal = { verb: "publish", message: "the tree has uncommitted files: x.txt. Commit them in a task, or remove them, then run pb publish again", lines: [], seq: 9, at: "2026-12-11T07:00:00.000Z" };

  test("same ledger seq: waiting, with the refusal as the reason", () => {
    const read = withHumanWait({ seq: 9, stop: null, needsHuman: null }, { refusal });

    assert.equal(read.needsHuman.gate, HUMAN_LINE);
    assert.equal(read.needsHuman.why, "pb publish would refuse as the run stands");
    assert.equal(read.needsHuman.detail, refusal.message);
    assert.equal(alertKind(read), WAITING);
  });

  test("the ledger moved on: no wait", () => {
    const read = withHumanWait({ seq: 10, stop: null, needsHuman: null }, { refusal });

    assert.equal(read.needsHuman, null);
  });
});
