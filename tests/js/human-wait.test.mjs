// Scenario: the run waits on a line only the human types (a refusal whose only way through is a pb human verb). The views
// read it as WAITING FOR YOU, with what to type, instead of "working". A config change pb made is no wait: pb applied it.
import { test } from "node:test";
import assert from "node:assert/strict";

import { HUMAN_LINE, withHumanWait } from "../../shared-node/human-wait.mjs";
import { alertKind, alertLine, WAITING } from "../../shared-node/glance.mjs";

test("a-refusal-only-the-humans-line-clears-waits-on-them-with-that-line", () => {
  const refusal = { verb: "task end", message: "the last full suite run failed, so the task cannot end. Nothing was touched: ask the human to type !.pairingbuddy/bin/pb test --full", lines: ["!.pairingbuddy/bin/pb test --full"], at: "2026-11-27T11:00:00.000Z" };

  const read = withHumanWait({ seq: 3, stop: null, needsHuman: null }, { refusal });

  assert.equal(read.needsHuman.gate, HUMAN_LINE);
  assert.equal(read.needsHuman.why, "type the line pb task end gave you");
  assert.equal(read.needsHuman.detail, refusal.message);
  assert.deepEqual(read.needsHuman.options, ["Type !.pairingbuddy/bin/pb test --full"]);
  assert.equal(read.needsHuman.seq, Date.parse(refusal.at));
});

test("the-bar-and-the-status-line-say-what-to-type-for", () => {
  const refusal = { verb: "task end", message: "the last full suite run failed", lines: ["!.pairingbuddy/bin/pb test --full"], at: "2026-11-27T11:00:00.000Z" };

  const read = withHumanWait({ seq: 7, stop: null, needsHuman: null }, { refusal });

  assert.equal(alertKind(read), WAITING);
  assert.equal(alertLine(read), "waiting for you: type the line pb task end gave you");
});
