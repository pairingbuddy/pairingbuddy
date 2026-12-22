// Scenario: the run waits on a line only the human types (a config proposal's apply or refuse, a refusal whose only way
// through is a pb human verb). The views read it as WAITING FOR YOU, with what to type, instead of "working".
import { test } from "node:test";
import assert from "node:assert/strict";

import { HUMAN_LINE, withHumanWait } from "../../shared-node/human-wait.mjs";
import { pendingProposals } from "../../shared-node/human-queue.mjs";
import { alertBar, alertKind, alertLine, WAITING } from "../../shared-node/glance.mjs";

const proposal = {
  kind: "proposal",
  n: 2,
  file: "git-config.json",
  key: "pr.title_template",
  old: "{type}: {summary}",
  new: "KEY-1 {summary}",
  reason: "the team puts the ticket key first",
  status: "pending",
  at: "2026-11-27T10:00:00.000Z",
  lines: { apply: "!.pairingbuddy/bin/pb human config apply 2", refuse: "!.pairingbuddy/bin/pb human config refuse 2" },
};

test("a-pending-config-proposal-does-not-make-the-run-wait", () => {
  const ledger = { seq: 7, stop: null, needsHuman: null };

  const read = withHumanWait(ledger, { proposals: [proposal] });

  assert.equal(read.needsHuman, null);
});

test("pending-proposals-name-each-change-and-both-lines", () => {
  const applied = { ...proposal, n: 1, status: "applied" };

  const listed = pendingProposals({ questions: [{ gate: "G:task-end", ambiguity: "a question" }, applied, proposal] });

  assert.deepEqual(listed, [{ n: 2, change: "the pr.title_template change in git-config.json", apply: proposal.lines.apply, refuse: proposal.lines.refuse }]);
});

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
  assert.equal(alertBar(read).text, "⏸ WAITING FOR YOU · type the line pb task end gave you");
  assert.equal(alertLine(read), "waiting for you: type the line pb task end gave you");
});
