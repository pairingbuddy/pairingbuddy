// Control session (Task 141): one control session gathers the questions and done notices of every running
// session, shows one row per session, routes an answer or a new task back to the right session, and shows a
// session that died as dead.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync as makeTempDir, writeFileSync as writeStandIn, chmodSync as makeExecutable } from "node:fs";
import { tmpdir as systemTmp } from "node:os";
import { join as joinPath, delimiter as pathDelimiter } from "node:path";

// Routing wakes a session with `claude --resume`: a stand-in claude first on PATH records the call, so no test starts a real one.
function standInClaude(env) {
  const bin = makeTempDir(joinPath(systemTmp(), "control-session-bin-"));
  const wakeLog = joinPath(bin, "wake.log");
  writeStandIn(joinPath(bin, "claude"), `#!/bin/sh\necho "$@" >> "${wakeLog}"\n`);
  makeExecutable(joinPath(bin, "claude"), 0o755);
  return { bin, wakeLog, env: { ...env, PATH: `${bin}${pathDelimiter}${env.PATH ?? process.env.PATH}` } };
}

test("announce record has goal and state", async () => {
  const { announce } = await import("../../shared-node/control-session.mjs");

  const record = announce({
    session_id: "s1",
    goal: "Task 141: control session",
    state: "working",
    now: "2026-12-18T10:00:00.000Z",
  });

  assert.equal(record.session_id, "s1", "the record names its session");
  assert.equal(record.goal, "Task 141: control session", "the record holds the goal");
  assert.equal(record.state, "working", "the record holds the state");
  assert.equal(record.written_at, "2026-12-18T10:00:00.000Z", "the record holds the time it was written");
});

test("announce asking carries question", async () => {
  const { announce } = await import("../../shared-node/control-session.mjs");

  const record = announce({
    session_id: "s1",
    goal: "Task 141: control session",
    state: "asking",
    question: "Which design should the tests pin?",
    question_id: "q1",
    now: "2026-12-18T10:00:00.000Z",
  });

  assert.equal(record.question, "Which design should the tests pin?", "the record holds the question text");
  assert.equal(record.question_id, "q1", "the record holds the question id");
  assert.equal(record.needs_you, true, "an asking session needs the human");
});

test("announce done counts as needs you", async () => {
  const { announce } = await import("../../shared-node/control-session.mjs");

  const record = announce({
    session_id: "s1",
    goal: "Task 141: control session",
    state: "done",
    now: "2026-12-18T10:00:00.000Z",
  });

  assert.equal(record.state, "done", "the record holds the done state");
  assert.equal(record.needs_you, true, "a done session is ready for the next task and needs the human");
});

test("announce working is not needs you", async () => {
  const { announce } = await import("../../shared-node/control-session.mjs");

  const record = announce({
    session_id: "s1",
    goal: "Task 141: control session",
    state: "working",
    now: "2026-12-18T10:00:00.000Z",
  });

  assert.equal(record.needs_you, false, "a working session does not need the human");
});

test("view has one row per session", async () => {
  const { announce, view } = await import("../../shared-node/control-session.mjs");
  const now = "2026-12-18T10:00:00.000Z";
  const records = [
    announce({ session_id: "s1", goal: "Task 141", state: "working", now }),
    announce({ session_id: "s2", goal: "Task 142", state: "done", now }),
  ];

  const rows = view({ records, now }).rows;

  assert.equal(rows.length, 2, "two session records give two rows");
  assert.deepEqual(
    rows.map((row) => row.session_id).sort(),
    ["s1", "s2"],
    "each session has its own row",
  );
  const first = rows.find((row) => row.session_id === "s1");
  assert.equal(first.goal, "Task 141", "the row shows the goal");
  assert.equal(first.state, "working", "the row shows the status");
  assert.equal(first.needs_you, false, "the row shows needs-you");
  const second = rows.find((row) => row.session_id === "s2");
  assert.equal(second.goal, "Task 142", "the second row shows its goal");
  assert.equal(second.state, "done", "the second row shows its status");
  assert.equal(second.needs_you, true, "the second row shows needs-you");
});

test("view puts needs you rows first", async () => {
  const { announce, view } = await import("../../shared-node/control-session.mjs");
  const now = "2026-12-18T10:00:00.000Z";
  const records = [
    announce({ session_id: "s1", goal: "Task 141", state: "working", now }),
    announce({ session_id: "s2", goal: "Task 142", state: "done", now }),
    announce({ session_id: "s3", goal: "Task 143", state: "working", now }),
    announce({ session_id: "s4", goal: "Task 144", state: "asking", question: "Which one?", question_id: "q1", now }),
  ];

  const rows = view({ records, now }).rows;

  assert.deepEqual(
    rows.map((row) => row.session_id),
    ["s2", "s4", "s1", "s3"],
    "needs-you rows come first, and each group keeps its original order",
  );
});

test("view cuts a long goal with an ellipsis", async () => {
  const { announce, view } = await import("../../shared-node/control-session.mjs");
  const now = "2026-12-18T10:00:00.000Z";
  const longGoal = `Task 141: ${"gather every question from every running session ".repeat(20)}`;
  const records = [announce({ session_id: "s1", goal: longGoal, state: "working", now })];

  const row = view({ records, now }).rows[0];

  assert.ok(row.goal.length < longGoal.length, "a long goal is cut shorter than the original");
  assert.equal(row.goal.length, 120, "the cut goal is exactly the 120 character limit, ellipsis included");
  assert.ok(row.goal.endsWith("…"), "the cut goal ends with an ellipsis");
  assert.ok(longGoal.startsWith(row.goal.slice(0, -1)), "the cut goal keeps the start of the original");

  const atLimit = "a".repeat(120);
  const justOver = "a".repeat(121);
  const limitRows = view({
    records: [
      announce({ session_id: "s1", goal: atLimit, state: "working", now }),
      announce({ session_id: "s2", goal: justOver, state: "working", now }),
    ],
    now,
  }).rows;
  const goalsById = Object.fromEntries(limitRows.map((r) => [r.session_id, r.goal]));
  assert.equal(goalsById.s1, atLimit, "a goal of exactly 120 characters stays uncut");
  assert.equal(goalsById.s2, `${"a".repeat(119)}…`, "a goal of 121 characters is cut to 120 with an ellipsis");
});

test("view says no session is running when there are none", async () => {
  const { view } = await import("../../shared-node/control-session.mjs");

  const result = view({ records: [], now: "2026-12-18T10:00:00.000Z" });

  assert.deepEqual(result.rows, [], "no records give no rows");
  assert.match(result.message, /no session is running/i, "the view says plainly that no session is running");
});

test("route answer goes only to the asking session", async () => {
  const { announce, route } = await import("../../shared-node/control-session.mjs");
  const now = "2026-12-18T10:00:00.000Z";
  const records = [
    announce({ session_id: "s1", goal: "Task 141", state: "asking", question: "Which design?", question_id: "q1", now }),
    announce({ session_id: "s2", goal: "Task 142", state: "asking", question: "Which name?", question_id: "q2", now }),
    announce({ session_id: "s3", goal: "Task 143", state: "working", now }),
  ];

  const result = route({ records, now, answer: { question_id: "q2", text: "Use the file design" } });

  assert.deepEqual(
    result.deliveries,
    [{ session_id: "s2", question_id: "q2", text: "Use the file design" }],
    "the answer is delivered once, to the session that asked, with the question id attached",
  );
});

test("route new task to a done session records it as sent", async () => {
  const { announce, route } = await import("../../shared-node/control-session.mjs");
  const now = "2026-12-18T10:00:00.000Z";
  const records = [
    announce({ session_id: "s1", goal: "Task 141", state: "working", now }),
    announce({ session_id: "s2", goal: "Task 142", state: "done", now }),
  ];

  const result = route({ records, now, task: { session_id: "s2", text: "Start Task 150: add the inbox" } });

  assert.deepEqual(
    result.deliveries,
    [{ session_id: "s2", task: "Start Task 150: add the inbox" }],
    "the new task is delivered once, to the done session",
  );
  assert.deepEqual(
    result.sent,
    [{ session_id: "s2", kind: "task", at: now }],
    "the task is recorded as sent for that session, stamped with the send time",
  );
});

test("route refuses new task to a working session", async () => {
  const { announce, route } = await import("../../shared-node/control-session.mjs");
  const now = "2026-12-18T10:00:00.000Z";
  const records = [
    announce({ session_id: "s1", goal: "Task 141", state: "working", now }),
    announce({ session_id: "s2", goal: "Task 142", state: "done", now }),
  ];

  const result = route({ records, now, task: { session_id: "s1", text: "Start Task 150: add the inbox" } });

  assert.deepEqual(result.deliveries, [], "nothing is delivered to a session that is still working");
  assert.match(result.refused, /still working/i, "the refusal says plainly that the session is still working");
});

test("route refuses answer to an unknown question", async () => {
  const { announce, route } = await import("../../shared-node/control-session.mjs");
  const now = "2026-12-18T10:00:00.000Z";
  const records = [
    announce({ session_id: "s1", goal: "Task 141", state: "asking", question: "Which design?", question_id: "q1", now }),
    announce({ session_id: "s2", goal: "Task 142", state: "working", now }),
  ];

  const result = route({ records, now, answer: { question_id: "q9", text: "Use the file design" } });

  assert.deepEqual(result.deliveries, [], "nothing is delivered for a question id no session holds");
  assert.match(result.refused, /no session is waiting on that question/i, "the refusal says plainly that no session is waiting on that question");
});

test("route shows answer as sent then received", async () => {
  const { announce, route, view } = await import("../../shared-node/control-session.mjs");
  const now = "2026-12-18T10:00:00.000Z";
  const asking = [announce({ session_id: "s1", goal: "Task 141", state: "asking", question: "Which design?", question_id: "q1", now })];
  const { sent } = route({ records: asking, now, answer: { question_id: "q1", text: "Use the file design" } });

  const afterDelivery = view({ records: asking, now, sent }).rows[0];
  const resumed = [announce({ session_id: "s1", goal: "Task 141", state: "working", now })];
  const afterNextRecord = view({ records: resumed, now, sent }).rows[0];

  assert.equal(afterDelivery.delivery, "sent", "right after delivery the row shows the answer as sent");
  assert.equal(afterNextRecord.delivery, "received", "once the session left the asking state the row shows the answer as received");
});

test("route two sessions independently", async () => {
  const { announce, route } = await import("../../shared-node/control-session.mjs");
  const now = "2026-12-18T10:00:00.000Z";
  const records = [
    announce({ session_id: "s1", goal: "Task 141", state: "asking", question: "Which design?", question_id: "q1", now }),
    announce({ session_id: "s2", goal: "Task 142", state: "done", now }),
  ];
  const before = structuredClone(records);

  const answered = route({ records, now, answer: { question_id: "q1", text: "Use the file design" } });
  const tasked = route({ records, now, task: { session_id: "s2", text: "Start Task 150: add the inbox" } });

  assert.deepEqual(
    answered.deliveries,
    [{ session_id: "s1", question_id: "q1", text: "Use the file design" }],
    "the answer reaches only the session that asked",
  );
  assert.deepEqual(
    tasked.deliveries,
    [{ session_id: "s2", task: "Start Task 150: add the inbox" }],
    "the new task reaches only the done session",
  );
  assert.deepEqual(records, before, "neither delivery changes any session's record");
});

test("dead when record is stale", async () => {
  const { announce, view } = await import("../../shared-node/control-session.mjs");
  const records = [
    announce({ session_id: "s1", goal: "Task 141", state: "working", now: "2026-12-18T08:00:00.000Z" }),
    announce({ session_id: "s2", goal: "Task 142", state: "working", now: "2026-12-18T09:59:30.000Z" }),
  ];

  const rows = view({ records, now: "2026-12-18T10:00:00.000Z" }).rows;

  const stale = rows.find((row) => row.session_id === "s1");
  assert.equal(stale.state, "dead", "a session whose record is two hours old is shown as dead, not working");
  const fresh = rows.find((row) => row.session_id === "s2");
  assert.equal(fresh.state, "working", "a session whose record is 30 seconds old is still shown as working");
});

test("dead session flags its pending question as lost", async () => {
  const { announce, view } = await import("../../shared-node/control-session.mjs");
  const records = [
    announce({ session_id: "s1", goal: "Task 141", state: "asking", question: "Which design?", question_id: "q1", now: "2026-12-18T08:00:00.000Z" }),
    announce({ session_id: "s2", goal: "Task 142", state: "asking", question: "Which name?", question_id: "q2", now: "2026-12-18T09:59:30.000Z" }),
  ];

  const rows = view({ records, now: "2026-12-18T10:00:00.000Z" }).rows;

  const dead = rows.find((row) => row.session_id === "s1");
  assert.equal(dead.state, "dead", "the stale asking session is shown as dead");
  assert.equal(dead.question_lost, true, "its pending question is flagged as lost");
  const alive = rows.find((row) => row.session_id === "s2");
  assert.notEqual(alive.question_lost, true, "a live asking session's question is not flagged as lost");
});

test("route refuses delivery to a dead session", async () => {
  const { announce, route } = await import("../../shared-node/control-session.mjs");
  const now = "2026-12-18T10:00:00.000Z";
  const records = [
    announce({ session_id: "s1", goal: "Task 141", state: "asking", question: "Which design?", question_id: "q1", now: "2026-12-18T08:00:00.000Z" }),
    announce({ session_id: "s2", goal: "Task 142", state: "done", now: "2026-12-18T08:00:00.000Z" }),
  ];

  const answered = route({ records, now, answer: { question_id: "q1", text: "Use the file design" } });
  const tasked = route({ records, now, task: { session_id: "s2", text: "Start Task 150: add the inbox" } });

  assert.deepEqual(answered.deliveries, [], "nothing is delivered as an answer to a dead session");
  assert.match(answered.refused, /dead/i, "the answer refusal says plainly that the session is dead");
  assert.deepEqual(tasked.deliveries, [], "nothing is delivered as a new task to a dead session");
  assert.match(tasked.refused, /dead/i, "the task refusal says plainly that the session is dead");
});

test("dead session revives on a fresh record", async () => {
  const { announce, view } = await import("../../shared-node/control-session.mjs");
  const now = "2026-12-18T10:00:00.000Z";
  const stale = [announce({ session_id: "s1", goal: "Task 141", state: "asking", question: "Which design?", question_id: "q1", now: "2026-12-18T08:00:00.000Z" })];
  const fresh = [announce({ session_id: "s1", goal: "Task 141", state: "working", now: "2026-12-18T09:59:50.000Z" })];

  const before = view({ records: stale, now }).rows[0];
  const after = view({ records: fresh, now }).rows[0];

  assert.equal(before.state, "dead", "the session with a two-hour-old record is shown as dead");
  assert.equal(after.state, "working", "once the session writes a fresh record it is shown by its state again");
  assert.notEqual(after.question_lost, true, "the revived session no longer flags a lost question");
});

test("announce leaves the pending question open in the session", async () => {
  const { announce, route } = await import("../../shared-node/control-session.mjs");
  const now = "2026-12-18T10:00:00.000Z";
  const session = {
    session_id: "s1",
    goal: "Task 141",
    state: "asking",
    question: "Which design?",
    question_id: "q1",
    now,
  };
  const before = structuredClone(session);

  const record = announce(session);

  assert.deepEqual(session, before, "announcing does not change the session's own question state");
  assert.equal(session.state, "asking", "the session is still asking after it announced");
  assert.equal(session.question_id, "q1", "the pending question is still held as open in the session");
  assert.equal(route({ records: [record], now, answer: { question_id: "q1", text: "Use the file design" } }).deliveries.length, 1, "the announced question can still be answered");
});

test("answer given in the pane cannot be answered twice from control", async () => {
  const { announce, route, view } = await import("../../shared-node/control-session.mjs");
  const now = "2026-12-18T10:00:00.000Z";
  const asking = [announce({ session_id: "s1", goal: "Task 141", state: "asking", question: "Which design?", question_id: "q1", now })];
  const answeredInPane = [announce({ session_id: "s1", goal: "Task 141", state: "working", now })];

  const before = view({ records: asking, now }).rows[0];
  const after = view({ records: answeredInPane, now }).rows[0];
  const second = route({ records: answeredInPane, now, answer: { question_id: "q1", text: "Use the file design" } });

  assert.equal(before.needs_you, true, "while the question is open the row needs the human");
  assert.equal(after.state, "working", "once answered in the pane the control view shows the session working again");
  assert.equal(after.needs_you, false, "the answered question no longer needs the human");
  assert.deepEqual(second.deliveries, [], "a second answer from control is not delivered");
  assert.match(second.refused, /no session is waiting on that question/i, "the refusal says plainly that no session is waiting on that question");
});

test("a record whose time cannot be read is shown as dead", async () => {
  const { announce, view } = await import("../../shared-node/control-session.mjs");
  const now = "2026-12-18T10:00:00.000Z";
  const unreadable = [announce({ session_id: "s1", goal: "Task 141", state: "working", now: "not a time" })];

  const row = view({ records: unreadable, now }).rows[0];

  assert.equal(row.state, "dead", "a record whose time cannot be read is shown as dead, not working");
});

test("a sent answer keeps the id of the question it answered", async () => {
  const { announce, route, view } = await import("../../shared-node/control-session.mjs");
  const now = "2026-12-18T10:00:00.000Z";
  const asking = [announce({ session_id: "s2", goal: "Task 142", state: "asking", question: "Which design?", question_id: "q1", now })];

  const { sent } = route({ records: asking, now, answer: { question_id: "q1", text: "Use the file design" } });
  const row = view({ records: asking, now, sent }).rows[0];

  assert.equal(sent[0].question_id, "q1", "the sent answer keeps the id of the question it answered");
  assert.equal(row.delivery, "sent", "the row asking that same question shows the answer as sent");
});

test("a later question of the same session is not shown as answered", async () => {
  const { announce, route, view } = await import("../../shared-node/control-session.mjs");
  const now = "2026-12-18T10:00:00.000Z";
  const asking = [announce({ session_id: "s2", goal: "Task 142", state: "asking", question: "Which design?", question_id: "q1", now })];
  const askingNext = [announce({ session_id: "s2", goal: "Task 142", state: "asking", question: "Which name?", question_id: "q2", now })];
  const { sent } = route({ records: asking, now, answer: { question_id: "q1", text: "Use the file design" } });

  const row = view({ records: askingNext, now, sent }).rows[0];

  assert.equal(row.delivery, undefined, "a later question of the same session is not shown as answered");
});

test("route refuses a task for a session no record names", async () => {
  const { announce, route } = await import("../../shared-node/control-session.mjs");
  const now = "2026-12-18T10:00:00.000Z";
  const records = [announce({ session_id: "s2", goal: "Task 142", state: "asking", question: "Which design?", question_id: "q1", now })];

  const result = route({ records, now, task: { session_id: "s9", text: "Start Task 150: add the inbox" } });

  assert.deepEqual(result.deliveries, [], "nothing is delivered to a session that no record names");
  assert.match(result.refused, /unknown/i, "the refusal says plainly that the session is unknown");
});

test("session writes its own record for the control session", async () => {
  const { announce, writeRecord, readRecords } = await import("../../shared-node/control-session.mjs");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "control-session-"));

  try {
    writeRecord({
      dir,
      record: announce({ session_id: "s1", goal: "Task 141", state: "working", now: "2026-12-18T10:00:00.000Z" }),
    });
    const first = readRecords({ dir });
    writeRecord({
      dir,
      record: announce({
        session_id: "s1",
        goal: "Task 141",
        state: "asking",
        question: "Which design?",
        question_id: "q1",
        now: "2026-12-18T10:01:00.000Z",
      }),
    });
    const second = readRecords({ dir });

    assert.equal(first.length, 1, "the first write leaves one record in the shared place");
    assert.equal(first[0].state, "working", "the first record holds the working state");
    assert.equal(first[0].needs_you, false, "the first record holds needs-you as false");
    assert.equal(second.length, 1, "a second write by the same session updates its record and adds no second one");
    assert.equal(second[0].state, "asking", "the record shows the new state");
    assert.equal(second[0].needs_you, true, "the record shows needs-you after the state change");
    assert.equal(second[0].goal, "Task 141", "the record keeps the goal");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("control session lists every running session from records", async () => {
  const { announce, writeRecord, listSessions } = await import("../../shared-node/control-session.mjs");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "control-session-"));
  const now = "2026-12-18T10:00:00.000Z";

  try {
    writeRecord({ dir, record: announce({ session_id: "s1", goal: "Task 141", state: "working", now }) });
    writeRecord({ dir, record: announce({ session_id: "s2", goal: "Task 142", state: "done", now }) });
    writeRecord({
      dir,
      record: announce({ session_id: "s3", goal: "Task 143", state: "asking", question: "Which name?", question_id: "q3", now }),
    });

    const listing = listSessions({ dir, now });

    assert.deepEqual(
      listing.rows.map((row) => row.session_id),
      ["s2", "s3", "s1"],
      "every session that wrote a record is listed, the ones needing the human first",
    );
    const working = listing.rows.find((row) => row.session_id === "s1");
    assert.equal(working.goal, "Task 141", "a listed row shows the goal read from the record");
    assert.equal(working.state, "working", "a listed row shows the status read from the record");
    assert.equal(working.needs_you, false, "a listed row shows needs-you read from the record");
    const asking = listing.rows.find((row) => row.session_id === "s3");
    assert.equal(asking.needs_you, true, "an asking session is listed as needing the human");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("control answer or task is routed and confirmed through the inbox", async () => {
  const { announce, route, deliver, readInbox, view } = await import("../../shared-node/control-session.mjs");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const inboxDir = mkdtempSync(join(tmpdir(), "control-inbox-"));
  const now = "2026-12-18T10:00:00.000Z";
  const asking = announce({ session_id: "s1", goal: "Task 141", state: "asking", question: "Which design?", question_id: "q1", now });
  const done = announce({ session_id: "s2", goal: "Task 142", state: "done", now });

  try {
    const answered = route({ records: [asking, done], now, answer: { question_id: "q1", text: "Use the file design" } });
    const tasked = route({ records: [asking, done], now, task: { session_id: "s2", text: "Start Task 150: add the inbox" } });
    deliver({ inboxDir, deliveries: [...answered.deliveries, ...tasked.deliveries] });
    const inboxOne = readInbox({ inboxDir, session_id: "s1" });
    const inboxTwo = readInbox({ inboxDir, session_id: "s2" });
    const sent = [...answered.sent, ...tasked.sent];
    const afterSend = view({ records: [asking, done], now, sent });
    const resumed = announce({ session_id: "s1", goal: "Task 141", state: "working", now });
    const afterReceive = view({ records: [resumed, done], now, sent });

    assert.equal(inboxOne.length, 1, "the asking session's inbox holds exactly the one answer");
    assert.equal(inboxOne[0].question_id, "q1", "the answer in the inbox carries its question id");
    assert.equal(inboxOne[0].text, "Use the file design", "the answer in the inbox carries its text");
    assert.equal(inboxTwo.length, 1, "the done session's inbox holds exactly the one new task");
    assert.equal(inboxTwo[0].task, "Start Task 150: add the inbox", "the task in the inbox carries its text");
    assert.equal(afterSend.rows.find((r) => r.session_id === "s1").delivery, "sent", "the answer is confirmed as sent");
    assert.equal(afterReceive.rows.find((r) => r.session_id === "s1").delivery, "received", "the answer is confirmed as received once the session resumes");
  } finally {
    rmSync(inboxDir, { recursive: true, force: true });
  }
});

test("hooks and cli call announce view and route", async () => {
  const { readRecords } = await import("../../shared-node/control-session.mjs");
  const { mkdtempSync, rmSync, mkdirSync } = await import("node:fs");
  const { spawnSync } = await import("node:child_process");
  const { tmpdir } = await import("node:os");
  const { join, dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const home = mkdtempSync(join(tmpdir(), "control-session-home-"));
  const cwd = mkdtempSync(join(tmpdir(), "control-session-cwd-"));
  const { bin, env } = standInClaude({ ...process.env, HOME: home, PAIRINGBUDDY_SOLO: "", PAIRINGBUDDY_GATE_POLICY: "", CLAUDE_CODE_ENTRYPOINT: "" });
  const recordsDir = join(home, ".pairingbuddy", "control", "records");
  const runNode = (args, input) => spawnSync("node", args, { cwd, env, input, encoding: "utf8" });
  const permission = JSON.stringify({ session_id: "s1", cwd, hook_event_name: "Notification", notification_type: "permission_prompt", message: "Claude needs your permission to use Bash" });

  try {
    runNode([join(root, "hooks", "session-start.mjs")], JSON.stringify({ session_id: "s1", cwd, source: "startup" }));
    const working = readRecords({ dir: recordsDir }).find((r) => r.session_id === "s1");
    runNode([join(root, "hooks", "permission.mjs")], permission);
    const asking = readRecords({ dir: recordsDir }).find((r) => r.session_id === "s1");
    const shown = runNode([join(root, "cli", "pb.mjs"), "human", "control-view"]);
    const routed = runNode([join(root, "cli", "pb.mjs"), "human", "control-route", "answer", asking?.question_id ?? "missing", "Use", "the", "file", "design"]);

    assert.equal(working?.state, "working", "a hook announces the session as working, so a real session announces itself");
    assert.equal(asking?.state, "asking", "a hook announces the session as asking");
    assert.match(shown.stdout, /s1/, "the pb CLI control view shows the announced session, so the human sees every session");
    assert.match(routed.stdout, new RegExp(asking?.question_id ?? "missing"), "the pb CLI routes the answer to the asking session and confirms it");
    assert.equal(routed.status, 0, "the route command succeeds");
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
    rmSync(bin, { recursive: true, force: true });
  }
});

test("dead session is shown dead and refuses delivery from real records", async () => {
  const { announce, writeRecord, readRecords, listSessions, route, deliver, readInbox } = await import("../../shared-node/control-session.mjs");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "control-session-"));
  const inboxDir = mkdtempSync(join(tmpdir(), "control-inbox-"));
  const written = "2026-12-18T10:00:00.000Z";
  const now = "2026-12-18T11:00:00.000Z";

  try {
    writeRecord({
      dir,
      record: announce({ session_id: "s1", goal: "Task 141", state: "asking", question: "Which design?", question_id: "q1", now: written }),
    });
    writeRecord({ dir, record: announce({ session_id: "s2", goal: "Task 142", state: "done", now: written }) });

    const listing = listSessions({ dir, now });
    const records = readRecords({ dir });
    const answered = route({ records, now, answer: { question_id: "q1", text: "Use the file design" } });
    const tasked = route({ records, now, task: { session_id: "s2", text: "Start Task 150" } });
    deliver({ inboxDir, deliveries: [...answered.deliveries, ...tasked.deliveries] });

    const lost = listing.rows.find((row) => row.session_id === "s1");
    assert.equal(lost.state, "dead", "a session whose record on disk is stale is shown as dead");
    assert.equal(lost.question_lost, true, "the dead session's pending question is shown as lost");
    assert.equal(listing.rows.find((row) => row.session_id === "s2").state, "dead", "a stale done session is shown as dead too");
    assert.deepEqual(answered.deliveries, [], "an answer for a dead session read from disk is not delivered");
    assert.ok(answered.refused, "the answer to a dead session is refused with a reason");
    assert.deepEqual(tasked.deliveries, [], "a task for a dead session read from disk is not delivered");
    assert.ok(tasked.refused, "the task for a dead session is refused with a reason");
    assert.deepEqual(readInbox({ inboxDir, session_id: "s1" }), [], "nothing reaches the dead asking session's inbox");
    assert.deepEqual(readInbox({ inboxDir, session_id: "s2" }), [], "nothing reaches the dead done session's inbox");
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(inboxDir, { recursive: true, force: true });
  }
});

test("route guards task state and question id and gates received on dead state", async () => {
  const { announce, route, view } = await import("../../shared-node/control-session.mjs");
  const now = "2026-12-18T10:00:00.000Z";
  const records = [
    announce({ session_id: "s1", goal: "Task 141", state: "done", now }),
    announce({ session_id: "s2", goal: "Task 142", state: "asking", question: "Which design?", question_id: "q1", now }),
    { ...announce({ session_id: "s3", goal: "Task 143", state: "working", now }), question_id: "q3" },
  ];

  const taskToAsking = route({ records, now, task: { session_id: "s2", text: "Start Task 150" } });
  const taskToOddState = route({
    records: [{ ...records[0], state: "paused" }],
    now,
    task: { session_id: "s1", text: "Start Task 150" },
  });
  const answerWithoutId = route({ records, now, answer: { text: "Use the file design" } });
  const answerToNotAsking = route({ records, now, answer: { question_id: "q3", text: "Use the file design" } });
  const answerToAsking = route({ records, now, answer: { question_id: "q1", text: "Use the file design" } });
  const sent = answerToAsking.sent;
  const deadRecords = [announce({ session_id: "s2", goal: "Task 142", state: "working", now: "2026-12-18T08:00:00.000Z" })];
  const deadRow = view({ records: deadRecords, now, sent }).rows[0];

  assert.deepEqual(taskToAsking.deliveries, [], "a task is not delivered to a session that is asking");
  assert.ok(taskToAsking.refused, "the task for an asking session is refused with a reason");
  assert.deepEqual(taskToOddState.deliveries, [], "a task is not delivered to a session whose state is not task-ready");
  assert.ok(taskToOddState.refused, "the task for a session not in a task-ready state is refused with a reason");
  assert.deepEqual(answerWithoutId.deliveries, [], "an answer with no question id is not delivered to any session");
  assert.match(answerWithoutId.refused, /no session is waiting on that question/i, "the answer with no question id is refused plainly");
  assert.deepEqual(answerToNotAsking.deliveries, [], "an answer is not delivered to a session that is no longer asking, even if its record names that question");
  assert.match(answerToNotAsking.refused, /no session is waiting on that question/i, "the answer to a session that is not asking is refused plainly");
  assert.equal(answerToAsking.deliveries.length, 1, "an answer to an asking session with the matching question id is delivered");
  assert.equal(deadRow.state, "dead", "the stale session is shown as dead");
  assert.equal(deadRow.delivery, undefined, "a dead session's row does not show the answer as received");
});

test("edge 8 record writes are atomic and reads tolerate a bad file", async () => {
  const { announce, writeRecord, readRecords } = await import("../../shared-node/control-session.mjs");
  const { mkdtempSync, rmSync, readdirSync, writeFileSync, readFileSync, linkSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "control-session-"));

  try {
    writeRecord({ dir, record: announce({ session_id: "s1", goal: "Task 141", state: "working", now: "2026-12-18T10:00:00.000Z" }) });
    // A second name for the first record's file: an in-place rewrite would change what it reads, a rename over the record leaves it whole.
    const firstFile = join(dir, "s1.json");
    const heldFirstRecord = join(dir, "held-first-record.txt");
    linkSync(firstFile, heldFirstRecord);
    writeRecord({ dir, record: announce({ session_id: "s1", goal: "Task 141", state: "done", now: "2026-12-18T10:05:00.000Z" }) });
    writeFileSync(join(dir, "broken.json"), '{"session_id": "s2", "goal": ');
    const records = readRecords({ dir });

    assert.equal(JSON.parse(readFileSync(heldFirstRecord, "utf8")).state, "working", "a second write puts a new file over the record and never rewrites the old file in place");
    assert.deepEqual(readdirSync(dir).filter((name) => name.endsWith(".tmp")), [], "no half-written temp file is left beside the records");
    assert.equal(records.length, 1, "a record that cannot be parsed is skipped and the good record is still read");
    assert.equal(records[0].state, "done", "a second write replaces the first record whole");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the Stop hook announces done only once no pb work runs in the background", async () => {
  const { announce, writeRecord, readRecords } = await import("../../shared-node/control-session.mjs");
  const { mkdtempSync, rmSync, mkdirSync } = await import("node:fs");
  const { spawnSync } = await import("node:child_process");
  const { tmpdir } = await import("node:os");
  const { join, dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const home = mkdtempSync(join(tmpdir(), "control-session-home-"));
  const cwd = mkdtempSync(join(tmpdir(), "control-session-cwd-"));
  const env = { ...process.env, HOME: home, PAIRINGBUDDY_SOLO: "", PAIRINGBUDDY_GATE_POLICY: "", CLAUDE_CODE_ENTRYPOINT: "" };
  const recordsDir = join(home, ".pairingbuddy", "control", "records");
  const stateOf = () => readRecords({ dir: recordsDir }).find((r) => r.session_id === "s1")?.state;
  const runStop = (backgroundTasks) =>
    spawnSync("node", [join(root, "hooks", "stop.mjs")], { cwd, env, input: JSON.stringify({ session_id: "s1", cwd, background_tasks: backgroundTasks }), encoding: "utf8" });

  try {
    mkdirSync(recordsDir, { recursive: true });
    writeRecord({ dir: recordsDir, record: announce({ session_id: "s1", goal: "Task 141", state: "working", now: new Date().toISOString() }) });
    runStop([{ type: "workflow", name: "pairingbuddy:code-tdd", status: "running" }]);
    const whileWorkRuns = stateOf();
    runStop([]);
    const afterWorkEnds = stateOf();

    assert.equal(whileWorkRuns, "working", "the Stop hook does not announce done while pb work still runs in the background");
    assert.equal(afterWorkEnds, "done", "the Stop hook announces done once no pb work runs in the background");
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("an answer sent after the session's latest record is not shown as received", async () => {
  const { announce, view } = await import("../../shared-node/control-session.mjs");
  const recordedAt = "2026-01-01T12:00:00.000Z";
  const sentAt = "2026-01-01T12:01:00.000Z";
  const answer = { session_id: "s1", kind: "answer", question_id: "q1", at: sentAt };
  const workingBeforeSend = announce({ session_id: "s1", goal: "Goal", state: "working", now: recordedAt });
  const workingAfterSend = announce({ session_id: "s1", goal: "Goal", state: "working", now: sentAt });
  const doneAfterSend = announce({ session_id: "s1", goal: "Goal", state: "done", now: sentAt });

  const beforeSend = view({ records: [workingBeforeSend], sent: [answer], now: sentAt }).rows[0];
  const afterSend = view({ records: [workingAfterSend], sent: [answer], now: sentAt }).rows[0];
  const onDone = view({ records: [doneAfterSend], sent: [answer], now: sentAt }).rows[0];

  assert.equal(beforeSend.delivery, undefined, "a working record written before the answer was sent does not show the answer as received");
  assert.equal(afterSend.delivery, "received", "a working record written at or after the send shows the answer as received");
  assert.equal(onDone.delivery, undefined, "an old answer is not shown on a later done row");
});

test("edge 9 running session announces working and asking with question id", async () => {
  const { readRecords } = await import("../../shared-node/control-session.mjs");
  const { mkdtempSync, rmSync, mkdirSync } = await import("node:fs");
  const { spawnSync } = await import("node:child_process");
  const { tmpdir } = await import("node:os");
  const { join, dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const home = mkdtempSync(join(tmpdir(), "control-session-home-"));
  const cwd = mkdtempSync(join(tmpdir(), "control-session-cwd-"));
  const env = { ...process.env, HOME: home, PAIRINGBUDDY_SOLO: "", PAIRINGBUDDY_GATE_POLICY: "", CLAUDE_CODE_ENTRYPOINT: "" };
  const recordOf = () => readRecords({ dir: join(home, ".pairingbuddy", "control", "records") }).find((r) => r.session_id === "s1");
  const runNode = (hook, input) => spawnSync("node", [join(root, "hooks", hook)], { cwd, env, input: JSON.stringify(input), encoding: "utf8" });

  try {
    runNode("session-start.mjs", { session_id: "s1", cwd, source: "startup" });
    const working = recordOf();
    runNode("permission.mjs", { session_id: "s1", cwd, hook_event_name: "Notification", notification_type: "permission_prompt", message: "Claude needs your permission to use Bash" });
    const asking = recordOf();

    assert.equal(working?.state, "working", "the session announces state working while it runs");
    assert.equal(asking?.state, "asking", "the session announces state asking when it waits for the human");
    assert.ok(asking?.question_id, "the asking record carries a question id");
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("edge 10 session reads control inbox and feeds delivered answer into itself", async () => {
  const { deliver, readInbox } = await import("../../shared-node/control-session.mjs");
  const { mkdtempSync, rmSync, mkdirSync } = await import("node:fs");
  const { spawnSync } = await import("node:child_process");
  const { tmpdir } = await import("node:os");
  const { join, dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const home = mkdtempSync(join(tmpdir(), "control-session-home-"));
  const cwd = mkdtempSync(join(tmpdir(), "control-session-cwd-"));
  const env = { ...process.env, HOME: home, PAIRINGBUDDY_SOLO: "", PAIRINGBUDDY_GATE_POLICY: "", CLAUDE_CODE_ENTRYPOINT: "" };
  const inboxDir = join(home, ".pairingbuddy", "control", "inbox");

  try {
    mkdirSync(inboxDir, { recursive: true });
    deliver({ inboxDir, deliveries: [{ session_id: "s1", question_id: "q1", text: "Use the file design" }] });

    const started = spawnSync("node", [join(root, "hooks", "session-start.mjs")], { cwd, env, input: JSON.stringify({ session_id: "s1", cwd, source: "resume" }), encoding: "utf8" });
    const context = JSON.parse(started.stdout || "{}").hookSpecificOutput?.additionalContext ?? "";

    assert.match(context, /Use the file design/, "the session start reads its own control inbox and feeds the delivered answer into the session as context");
    assert.deepEqual(readInbox({ inboxDir, session_id: "s1" }), [], "the answer is read from the inbox once");
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("edge 11 task sent to a done session is picked up and started", async () => {
  const { announce, route, deliver, writeRecord, readRecords } = await import("../../shared-node/control-session.mjs");
  const { mkdtempSync, rmSync, mkdirSync } = await import("node:fs");
  const { spawnSync } = await import("node:child_process");
  const { tmpdir } = await import("node:os");
  const { join, dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const home = mkdtempSync(join(tmpdir(), "control-session-home-"));
  const cwd = mkdtempSync(join(tmpdir(), "control-session-cwd-"));
  const controlDir = join(home, ".pairingbuddy", "control");
  const now = new Date().toISOString();

  try {
    mkdirSync(join(controlDir, "records"), { recursive: true });
    const records = [announce({ session_id: "s1", goal: "Task 141", state: "done", now })];
    writeRecord({ dir: join(controlDir, "records"), record: records[0] });
    const routed = route({ records, now, task: { session_id: "s1", text: "Start Task 150" } });
    deliver({ inboxDir: join(controlDir, "inbox"), deliveries: routed.deliveries });

    const stopped = spawnSync("node", [join(root, "hooks", "stop.mjs")], {
      input: JSON.stringify({ session_id: "s1", cwd, background_tasks: [] }),
      env: { ...process.env, HOME: home, PAIRINGBUDDY_SOLO: "", PAIRINGBUDDY_GATE_POLICY: "", CLAUDE_CODE_ENTRYPOINT: "" },
      encoding: "utf8",
    });
    const told = JSON.parse(stopped.stdout || "{}");
    const after = readRecords({ dir: join(controlDir, "records") }).find((r) => r.session_id === "s1");

    assert.equal(told.decision, "block", "the Stop hook of a done session with a task in its inbox continues the turn instead of letting it end");
    assert.match(told.reason ?? "", /Start Task 150/, "the continued turn carries the task text, so the session starts it");
    assert.equal(after?.state, "working", "the session announces working once it has picked the task up, not done");
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("edge 12 control session has a pane or command that shows every session", async () => {
  const { CONTROL_COMMANDS } = await import("../../mod/commands.ts");

  const control = CONTROL_COMMANDS.find((command) => command.name === "pb-control");

  assert.ok(control, "the mod's control command list has pb-control, so the view is not only a CLI verb");
  assert.match(control.description, /session/i, "its description says it shows the sessions");
});

test("edge 14 session reads its own inbox and receives routed answers and tasks", async () => {
  const { announce, route, deliver, writeRecord } = await import("../../shared-node/control-session.mjs");
  const { mkdtempSync, rmSync, mkdirSync } = await import("node:fs");
  const { spawnSync } = await import("node:child_process");
  const { tmpdir } = await import("node:os");
  const { join, dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const home = mkdtempSync(join(tmpdir(), "control-session-home-"));
  const cwd = mkdtempSync(join(tmpdir(), "control-session-cwd-"));
  const controlDir = join(home, ".pairingbuddy", "control");
  const now = new Date().toISOString();

  try {
    mkdirSync(join(controlDir, "records"), { recursive: true });
    const records = [announce({ session_id: "s1", goal: "Task 141", state: "asking", question: "Which design?", question_id: "q1", now })];
    writeRecord({ dir: join(controlDir, "records"), record: records[0] });
    const routed = route({ records, now, answer: { question_id: "q1", text: "Use the file design" } });
    deliver({ inboxDir: join(controlDir, "inbox"), deliveries: routed.deliveries });

    const stopped = spawnSync("node", [join(root, "hooks", "stop.mjs")], {
      input: JSON.stringify({ session_id: "s1", cwd, background_tasks: [] }),
      env: { ...process.env, HOME: home, PAIRINGBUDDY_SOLO: "", PAIRINGBUDDY_GATE_POLICY: "", CLAUDE_CODE_ENTRYPOINT: "" },
      encoding: "utf8",
    });
    const told = JSON.parse(stopped.stdout || "{}");

    assert.equal(told.decision, "block", "the Stop hook of an asking session with an answer in its inbox continues the turn instead of letting it end");
    assert.match(told.reason ?? "", /Use the file design/, "the continued turn carries the routed answer, so the session receives it");
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("edge 15 asking session announces question id and stop hook does not mark it done", async () => {
  const { readRecords } = await import("../../shared-node/control-session.mjs");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { spawnSync } = await import("node:child_process");
  const { tmpdir } = await import("node:os");
  const { join, dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const home = mkdtempSync(join(tmpdir(), "control-session-home-"));
  const cwd = mkdtempSync(join(tmpdir(), "control-session-cwd-"));
  const env = { ...process.env, HOME: home, PAIRINGBUDDY_SOLO: "", PAIRINGBUDDY_GATE_POLICY: "", CLAUDE_CODE_ENTRYPOINT: "" };
  const runNode = (args, input) => spawnSync("node", args, { cwd, env, input, encoding: "utf8" });
  const recordOf = () => readRecords({ dir: join(home, ".pairingbuddy", "control", "records") }).find((r) => r.session_id === "s1");

  try {
    runNode(
      [join(root, "hooks", "permission.mjs")],
      JSON.stringify({ session_id: "s1", cwd, hook_event_name: "Notification", notification_type: "permission_prompt", message: "Claude needs your permission to use Bash" }),
    );
    const asking = recordOf();
    runNode([join(root, "hooks", "stop.mjs")], JSON.stringify({ session_id: "s1", cwd, background_tasks: [] }));
    const afterStop = recordOf();

    assert.equal(asking?.state, "asking", "the session announces asking while its permission prompt stands");
    assert.ok(asking?.question_id, "the asking record carries a question id the control session can route an answer to");
    assert.equal(afterStop?.state, "asking", "the Stop hook does not mark a session as done while its question is still open");
    assert.equal(afterStop?.question_id, asking?.question_id, "the open question keeps its id after the turn stops");
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("edge 16 announced goal comes from the real session goal not the cwd", async () => {
  const { readRecords } = await import("../../shared-node/control-session.mjs");
  const { mkdtempSync, rmSync, mkdirSync, writeFileSync } = await import("node:fs");
  const { spawnSync } = await import("node:child_process");
  const { tmpdir } = await import("node:os");
  const { join, dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const home = mkdtempSync(join(tmpdir(), "control-session-home-"));
  const cwd = mkdtempSync(join(tmpdir(), "control-session-cwd-"));
  const env = { ...process.env, HOME: home, PAIRINGBUDDY_SOLO: "", PAIRINGBUDDY_GATE_POLICY: "", CLAUDE_CODE_ENTRYPOINT: "" };
  const runNode = (args, input) => spawnSync("node", args, { cwd, env, input, encoding: "utf8" });
  const goalOf = () => readRecords({ dir: join(home, ".pairingbuddy", "control", "records") }).find((r) => r.session_id === "s1")?.goal ?? "";

  try {
    mkdirSync(join(cwd, ".pairingbuddy"), { recursive: true });
    writeFileSync(join(cwd, ".pairingbuddy", "task.json"), JSON.stringify({ description: "Task 141: A control session for many sessions" }));

    runNode([join(root, "hooks", "session-start.mjs")], JSON.stringify({ session_id: "s1", cwd, source: "startup" }));
    const goalWhileWorking = goalOf();
    runNode([join(root, "hooks", "stop.mjs")], JSON.stringify({ session_id: "s1", cwd, background_tasks: [] }));
    const goalWhenDone = goalOf();

    assert.match(goalWhileWorking, /Task 141: A control session for many sessions/, "the working record carries the session's real goal from its task, so the control view shows what it is doing");
    assert.match(goalWhenDone, /Task 141: A control session for many sessions/, "the done record keeps the real goal after the turn stops");
    assert.ok(!goalWhileWorking.includes(cwd) && !goalWhenDone.includes(cwd), "the goal is not the working directory path");
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("edge 17 take once inbox reader is called from stop and prompt submit hooks", async () => {
  const { deliver, readInbox, takeInbox } = await import("../../shared-node/control-session.mjs");
  const { mkdtempSync, rmSync, mkdirSync, writeFileSync, existsSync } = await import("node:fs");
  const { spawnSync } = await import("node:child_process");
  const { tmpdir } = await import("node:os");
  const { join, dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const home = mkdtempSync(join(tmpdir(), "control-session-home-"));
  const cwd = mkdtempSync(join(tmpdir(), "control-session-cwd-"));
  const env = { ...process.env, HOME: home, PAIRINGBUDDY_SOLO: "", PAIRINGBUDDY_GATE_POLICY: "", CLAUDE_CODE_ENTRYPOINT: "" };
  const inboxDir = join(home, ".pairingbuddy", "control", "inbox");
  const prompt = (text, extraEnv = {}) =>
    spawnSync("node", [join(root, "hooks", "prompt-resume.mjs")], { cwd, env: { ...env, ...extraEnv }, input: JSON.stringify({ session_id: "s1", cwd, prompt: text }), encoding: "utf8" });
  const contextOf = (result) => JSON.parse(result.stdout || "{}").hookSpecificOutput?.additionalContext ?? "";
  const entries = [
    { session_id: "s1", question_id: "q1", text: "Use the file design" },
    { session_id: "s1", task: "Start Task 150" },
  ];

  try {
    deliver({ inboxDir, deliveries: [{ session_id: "s1", question_id: "q1", text: "Use the file design" }] });
    const first = takeInbox({ inboxDir, session_id: "s1" });
    const second = takeInbox({ inboxDir, session_id: "s1" });

    deliver({ inboxDir, deliveries: entries });
    const delivered = contextOf(prompt("what next?"));
    const left = readInbox({ inboxDir, session_id: "s1" });
    const again = contextOf(prompt("what next?"));

    mkdirSync(join(cwd, ".pairingbuddy"), { recursive: true });
    writeFileSync(join(cwd, ".pairingbuddy", "paused.json"), JSON.stringify({ at: "2026-12-18T10:00:00.000Z" }));
    deliver({ inboxDir, deliveries: [{ session_id: "s1", task: "Start Task 151" }] });
    const lifted = contextOf(prompt("go on"));

    deliver({ inboxDir, deliveries: [{ session_id: "s1", task: "Start Task 152" }] });
    const fromSdk = prompt("what next?", { CLAUDE_CODE_ENTRYPOINT: "sdk-cli" });
    const keptForHuman = readInbox({ inboxDir, session_id: "s1" });

    assert.equal(first.length, 1, "the first take returns the routed entry");
    assert.equal(second.length, 0, "the second take returns nothing, so an entry reaches the session once");
    assert.match(delivered, /Use the file design/, "the next prompt carries the routed answer");
    assert.match(delivered, /Start Task 150/, "the next prompt carries the routed new task too");
    assert.equal(left.length, 0, "the entries the prompt hook delivered are cleared from the inbox");
    assert.doesNotMatch(again, /Use the file design|Start Task 150/, "a later prompt does not carry them again");
    assert.match(lifted, /lifted their pause/, "saying go on still lifts the pause inside the inbox-taking hook");
    assert.match(lifted, /Start Task 151/, "the same prompt also carries the routed task");
    assert.equal(existsSync(join(cwd, ".pairingbuddy", "paused.json")), false, "the pause file is removed");
    assert.equal(fromSdk.stdout, "", "a prompt that claude -p sends carries nothing");
    assert.equal(keptForHuman.length, 1, "a prompt that claude -p sends leaves the entry in the inbox for the human's session");
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("edge 18 hook reads control inbox injects each entry and clears delivered ones", async () => {
  const { deliver, readInbox } = await import("../../shared-node/control-session.mjs");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { spawnSync } = await import("node:child_process");
  const { tmpdir } = await import("node:os");
  const { join, dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const home = mkdtempSync(join(tmpdir(), "control-session-home-"));
  const cwd = mkdtempSync(join(tmpdir(), "control-session-cwd-"));
  const env = { ...process.env, HOME: home, PAIRINGBUDDY_SOLO: "", PAIRINGBUDDY_GATE_POLICY: "", CLAUDE_CODE_ENTRYPOINT: "" };
  const inboxDir = join(home, ".pairingbuddy", "control", "inbox");
  const contextOf = (result) => JSON.parse(result.stdout || "{}").hookSpecificOutput?.additionalContext ?? "";
  const start = () => spawnSync("node", [join(root, "hooks", "session-start.mjs")], { cwd, env, input: JSON.stringify({ session_id: "s1", cwd, source: "resume" }), encoding: "utf8" });

  try {
    deliver({
      inboxDir,
      deliveries: [
        { session_id: "s1", question_id: "q1", text: "Use the file design" },
        { session_id: "s1", task: "Start Task 150" },
      ],
    });

    const first = contextOf(start());
    const left = readInbox({ inboxDir, session_id: "s1" });
    const second = contextOf(start());

    assert.match(first, /Use the file design/, "the session start injects the routed answer");
    assert.match(first, /Start Task 150/, "the session start injects the routed new task too, each entry once");
    assert.equal(left.length, 0, "the entries the hook delivered are cleared from the inbox");
    assert.doesNotMatch(second, /Use the file design|Start Task 150/, "a later start does not inject the same entries again");
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("edge 19 question hook announces asking and start hook announces working with goal", async () => {
  const { readRecords } = await import("../../shared-node/control-session.mjs");
  const { mkdtempSync, rmSync, mkdirSync, writeFileSync } = await import("node:fs");
  const { spawnSync } = await import("node:child_process");
  const { tmpdir } = await import("node:os");
  const { join, dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const home = mkdtempSync(join(tmpdir(), "control-session-home-"));
  const cwd = mkdtempSync(join(tmpdir(), "control-session-cwd-"));
  const env = { ...process.env, HOME: home, PAIRINGBUDDY_SOLO: "", PAIRINGBUDDY_GATE_POLICY: "", CLAUDE_CODE_ENTRYPOINT: "" };
  const runNode = (args, input) => spawnSync("node", args, { cwd, env, input, encoding: "utf8" });
  const recordOf = () => readRecords({ dir: join(home, ".pairingbuddy", "control", "records") }).find((r) => r.session_id === "s1");

  try {
    mkdirSync(join(cwd, ".pairingbuddy"), { recursive: true });
    writeFileSync(join(cwd, ".pairingbuddy", "task.json"), JSON.stringify({ description: "Task 141: A control session for many sessions" }));

    runNode([join(root, "hooks", "session-start.mjs")], JSON.stringify({ session_id: "s1", cwd, source: "startup" }));
    const working = recordOf();
    runNode(
      [join(root, "hooks", "permission.mjs")],
      JSON.stringify({ session_id: "s1", cwd, hook_event_name: "Notification", notification_type: "permission_prompt", message: "Claude needs your permission to use Bash" }),
    );
    const asking = recordOf();

    assert.equal(working?.state, "working", "the start hook announces working");
    assert.match(working?.goal ?? "", /Task 141: A control session for many sessions/, "the working record carries the real task goal");
    assert.equal(asking?.state, "asking", "the question hook announces asking");
    assert.ok(asking?.question_id, "the asking record carries a question id");
    assert.match(asking?.goal ?? "", /Task 141: A control session for many sessions/, "the asking record carries the real task goal, so the control view shows what the session is doing");
    assert.ok(!(asking?.goal ?? "").includes(cwd), "the asking goal is not the working directory path");
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("edge 20 controlRoute persists sent list and controlView shows sent and received", async () => {
  const { announce, writeRecord } = await import("../../shared-node/control-session.mjs");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { spawnSync } = await import("node:child_process");
  const { tmpdir } = await import("node:os");
  const { join, dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const home = mkdtempSync(join(tmpdir(), "control-session-home-"));
  const cwd = mkdtempSync(join(tmpdir(), "control-session-cwd-"));
  const { bin, env } = standInClaude({ ...process.env, HOME: home, PAIRINGBUDDY_SOLO: "", PAIRINGBUDDY_GATE_POLICY: "", CLAUDE_CODE_ENTRYPOINT: "" });
  const recordsDir = join(home, ".pairingbuddy", "control", "records");
  const runPb =(args) => spawnSync("node", [join(root, "cli", "pb.mjs"), ...args], { cwd, env, encoding: "utf8" });
  const sentRow = /"delivery"\s*:\s*"sent"/;
  const receivedRow = /"delivery"\s*:\s*"received"/;

  try {
    writeRecord({ dir: recordsDir, record: announce({ session_id: "s1", goal: "Task 141", state: "asking", question: "Which design?", question_id: "q1", now: new Date().toISOString() }) });

    const before = runPb(["human", "control-view"]);
    runPb(["human", "control-route", "answer", "q1", "Use", "the", "file", "design"]);
    const afterRoute = runPb(["human", "control-view"]);
    writeRecord({ dir: recordsDir, record: announce({ session_id: "s1", goal: "Task 141", state: "working", now: new Date().toISOString() }) });
    const afterAnswered = runPb(["human", "control-view"]);

    assert.doesNotMatch(before.stdout, /"delivery"/, "before any answer is routed the view shows no delivery");
    assert.match(afterRoute.stdout, sentRow, "after the answer is routed, a later control-view run shows it as sent, so the sent list is kept between runs");
    assert.match(afterAnswered.stdout, receivedRow, "once the session leaves the asking state, a later control-view run shows the answer as received");
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
    rmSync(bin, { recursive: true, force: true });
  }
});

test("edge 21 only the control session registers the pb control command", async () => {
  const { CONTROL_COMMANDS, MOD_COMMANDS } = await import("../../mod/commands.ts");

  assert.ok(!MOD_COMMANDS.some((command) => command.name === "pb-control"), "pb-control is not in the list every session registers and names in its band");
  assert.ok(CONTROL_COMMANDS.some((command) => command.name === "pb-control"), "pb-control is in the list only the control session registers");
});

test("edge 22 pb control in the control session shows every running session with goal state and needs you", async () => {
  const { announce, writeRecord } = await import("../../shared-node/control-session.mjs");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { spawnSync } = await import("node:child_process");
  const { tmpdir } = await import("node:os");
  const { join, dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const home = mkdtempSync(join(tmpdir(), "control-session-home-"));
  const cwd = mkdtempSync(join(tmpdir(), "control-session-cwd-"));
  const env = { ...process.env, HOME: home, PAIRINGBUDDY_SOLO: "", PAIRINGBUDDY_GATE_POLICY: "", CLAUDE_CODE_ENTRYPOINT: "" };
  const recordsDir = join(home, ".pairingbuddy", "control", "records");

  try {
    const now = new Date().toISOString();
    writeRecord({ dir: recordsDir, record: announce({ session_id: "s1", goal: "Goal one", state: "working", now }) });
    writeRecord({ dir: recordsDir, record: announce({ session_id: "s2", goal: "Goal two", state: "asking", question: "Which design?", question_id: "q2", now }) });
    const shown = spawnSync("node", [join(root, "cli", "pb.mjs"), "human", "control-view"], { cwd, env, encoding: "utf8" }).stdout;

    assert.match(shown, /Goal one/, "the control view shows the goal of every running session");
    assert.match(shown, /Goal two/, "the control view shows the goal of the second session");
    assert.match(shown, /"state"\s*:\s*"asking"/, "the control view shows each session's state");
    assert.match(shown, /"needs_you"\s*:\s*true/, "the control view shows which session needs you");
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("edge 23 post tool use heartbeat re-announces the session as working", async () => {
  const { announce, writeRecord, readRecords } = await import("../../shared-node/control-session.mjs");
  const { readFileSync, mkdtempSync, rmSync, mkdirSync, writeFileSync } = await import("node:fs");
  const { spawnSync } = await import("node:child_process");
  const { tmpdir } = await import("node:os");
  const { join, dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const home = mkdtempSync(join(tmpdir(), "control-session-home-"));
  const cwd = mkdtempSync(join(tmpdir(), "control-session-cwd-"));
  const env = { ...process.env, HOME: home, CLAUDE_PLUGIN_ROOT: root, PAIRINGBUDDY_SOLO: "", PAIRINGBUDDY_GATE_POLICY: "", CLAUDE_CODE_ENTRYPOINT: "" };
  const recordsDir = join(home, ".pairingbuddy", "control", "records");
  const recordOf = () => readRecords({ dir: recordsDir }).find((r) => r.session_id === "s1");
  const hooks = JSON.parse(readFileSync(join(root, "hooks", "hooks.json"), "utf8")).hooks.PostToolUse;
  const everyToolCommands = hooks.filter((group) => !group.matcher).flatMap((group) => group.hooks.map((hook) => hook.command));

  try {
    mkdirSync(join(cwd, ".pairingbuddy"), { recursive: true });
    writeFileSync(join(cwd, ".pairingbuddy", "task.json"), JSON.stringify({ description: "Task 141: A control session for many sessions" }));
    const longAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    writeRecord({ dir: recordsDir, record: announce({ session_id: "s1", goal: "Task 141", state: "asking", question: "Which design?", question_id: "q1", now: longAgo }) });

    const input = JSON.stringify({ session_id: "s1", cwd, hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: {}, tool_response: {} });
    for (const command of everyToolCommands) spawnSync("sh", ["-c", command], { cwd, env, input, encoding: "utf8" });
    const after = recordOf();

    assert.equal(after?.state, "working", "a tool finishing means the session works again, so a PostToolUse hook announces working");
    assert.ok(Date.parse(after?.written_at) > Date.parse(longAgo), "the heartbeat refreshes the record's time, so a session busy in a long turn is not shown as dead");
    assert.equal(after?.needs_you, false, "a working session does not need you");
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("edge 6 control view shows a dead session dead and refuses its delivery", async () => {
  const { announce, writeRecord, readInbox } = await import("../../shared-node/control-session.mjs");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { spawnSync } = await import("node:child_process");
  const { tmpdir } = await import("node:os");
  const { join, dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const home = mkdtempSync(join(tmpdir(), "control-session-home-"));
  const cwd = mkdtempSync(join(tmpdir(), "control-session-cwd-"));
  const env = { ...process.env, HOME: home, PAIRINGBUDDY_SOLO: "", PAIRINGBUDDY_GATE_POLICY: "", CLAUDE_CODE_ENTRYPOINT: "" };
  const recordsDir = join(home, ".pairingbuddy", "control", "records");
  const inboxDir = join(home, ".pairingbuddy", "control", "inbox");
  const pb = (...args) => JSON.parse(spawnSync("node", [join(root, "cli", "pb.mjs"), "human", ...args], { cwd, env, encoding: "utf8" }).stdout);

  try {
    const longAgo = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
    writeRecord({ dir: recordsDir, record: announce({ session_id: "s1", goal: "Goal one", state: "asking", question: "Which design?", question_id: "q1", now: longAgo }) });
    writeRecord({ dir: recordsDir, record: announce({ session_id: "s2", goal: "Goal two", state: "done", now: longAgo }) });

    const shown = pb("control-view");
    const answered = pb("control-route", "answer", "q1", "Use the file design");
    const tasked = pb("control-route", "task", "s2", "Start Task 150");

    const asking = shown.rows.find((row) => row.session_id === "s1");
    assert.equal(asking?.state, "dead", "the control view shows a stale asking session as dead");
    assert.equal(asking?.question_lost, true, "the control view shows the dead session's question as lost");
    assert.equal(shown.rows.find((row) => row.session_id === "s2")?.state, "dead", "the control view shows a stale done session as dead");
    assert.deepEqual(answered.deliveries, [], "the command delivers no answer to a dead session");
    assert.match(answered.refused, /dead/i, "the answer refusal says plainly that the session is dead");
    assert.deepEqual(tasked.deliveries, [], "the command delivers no task to a dead session");
    assert.match(tasked.refused, /dead/i, "the task refusal says plainly that the session is dead");
    assert.deepEqual(readInbox({ inboxDir, session_id: "s1" }), [], "nothing reaches the dead asking session's inbox");
    assert.deepEqual(readInbox({ inboxDir, session_id: "s2" }), [], "nothing reaches the dead done session's inbox");
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("edge 13 gap two sessions get the answer and the new task from one control session", async () => {
  const { announce, writeRecord } = await import("../../shared-node/control-session.mjs");
  const { mkdtempSync, rmSync, mkdirSync } = await import("node:fs");
  const { spawnSync } = await import("node:child_process");
  const { tmpdir } = await import("node:os");
  const { join, dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const home = mkdtempSync(join(tmpdir(), "control-session-home-"));
  const cwd = mkdtempSync(join(tmpdir(), "control-session-cwd-"));
  const { bin, env } = standInClaude({ ...process.env, HOME: home, PAIRINGBUDDY_SOLO: "", PAIRINGBUDDY_GATE_POLICY: "", CLAUDE_CODE_ENTRYPOINT: "" });
  const recordsDir = join(home, ".pairingbuddy", "control", "records");
  const now = new Date().toISOString();
  const run = (script, args, input) => spawnSync("node", [join(root, ...script), ...args], { cwd, env, input, encoding: "utf8" });
  const pb = (...args) => JSON.parse(run(["cli", "pb.mjs"], ["human", ...args]).stdout || "{}");

  try {
    mkdirSync(recordsDir, { recursive: true });
    writeRecord({ dir: recordsDir, record: announce({ session_id: "s1", goal: "Task 141", state: "asking", question: "Which design?", question_id: "q1", now }) });
    writeRecord({ dir: recordsDir, record: announce({ session_id: "s2", goal: "Task 142", state: "done", now }) });

    const answered = pb("control-route", "answer", "q1", "Use the file design");
    const tasked = pb("control-route", "task", "s2", "Start Task 150");
    const afterRoute = pb("control-view");
    const doneStop = run(["hooks", "stop.mjs"], [], JSON.stringify({ session_id: "s2", cwd, background_tasks: [] }));
    const askingStart = run(["hooks", "session-start.mjs"], [], JSON.stringify({ session_id: "s1", cwd, source: "resume" }));
    const askingContext = JSON.parse(askingStart.stdout || "{}").hookSpecificOutput?.additionalContext ?? "";
    const doneReason = JSON.parse(doneStop.stdout || "{}").reason ?? "";
    const rowOf = (id) => afterRoute.rows?.find((row) => row.session_id === id);

    assert.equal(answered.deliveries?.length, 1, "the answer is delivered once, to one session");
    assert.equal(answered.deliveries?.[0]?.session_id, "s1", "the answer goes to the asking session");
    assert.equal(tasked.deliveries?.length, 1, "the task is delivered once, to one session");
    assert.equal(tasked.deliveries?.[0]?.session_id, "s2", "the task goes to the done session");
    assert.equal(rowOf("s1")?.delivery, "sent", "the control view confirms the answer as sent on the asking session's row");
    assert.equal(rowOf("s2")?.delivery, "sent", "the control view confirms the task as sent on the done session's row");
    assert.match(askingContext, /Use the file design/, "the asking session receives its answer");
    assert.doesNotMatch(askingContext, /Start Task 150/, "the asking session does not receive the other session's task");
    assert.match(doneReason, /Start Task 150/, "the done session receives its new task");
    assert.doesNotMatch(doneReason, /Use the file design/, "the done session does not receive the other session's answer");
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
    rmSync(bin, { recursive: true, force: true });
  }
});

test("edge 24 inbox is renamed before it is read and asking or done records wait longer", async () => {
  const { announce, view, deliver, takeInbox, readInbox } = await import("../../shared-node/control-session.mjs");
  const { mkdtempSync, rmSync, chmodSync, existsSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const inboxDir = mkdtempSync(join(tmpdir(), "control-session-inbox-"));

  try {
    const now = new Date("2026-01-01T12:00:00.000Z");
    const sixMinutesAgo = new Date(now.getTime() - 6 * 60 * 1000).toISOString();
    const records = [
      announce({ session_id: "w", goal: "Working", state: "working", now: sixMinutesAgo }),
      announce({ session_id: "a", goal: "Asking", state: "asking", question: "Which?", question_id: "q1", now: sixMinutesAgo }),
      announce({ session_id: "d", goal: "Done", state: "done", now: sixMinutesAgo }),
    ];

    const shown = view({ records, now: now.toISOString() });
    const stateOf = (id) => shown.rows.find((row) => row.session_id === id)?.state;

    assert.equal(stateOf("w"), "dead", "a working session that has not written for six minutes is shown dead");
    assert.equal(stateOf("a"), "asking", "an asking session waits longer than a working one before it is shown dead");
    assert.equal(stateOf("d"), "done", "a done session waits longer than a working one before it is shown dead");

    deliver({ inboxDir, deliveries: [{ session_id: "s1", task: "Old task" }] });
    const inboxFile = join(inboxDir, "s1.jsonl");
    chmodSync(inboxFile, 0o000);
    try {
      takeInbox({ inboxDir, session_id: "s1" });
    } catch {
      // the read fails on purpose: what matters is where the inbox was by then
    }
    const stillAtOriginalPath = existsSync(inboxFile);
    deliver({ inboxDir, deliveries: [{ session_id: "s1", task: "Late task" }] });

    assert.equal(stillAtOriginalPath, false, "the inbox is renamed away before it is read, so a late delivery cannot land in the file being read");
    assert.deepEqual(readInbox({ inboxDir, session_id: "s1" }), [{ task: "Late task" }], "a delivery made after the claim starts a fresh inbox holding only itself");
  } finally {
    rmSync(inboxDir, { recursive: true, force: true });
  }
});

test("edge 25 stale rule covers working only and inbox claims skip bad lines and guard sdk cli", async () => {
  const { announce, view, deliver, takeInbox, readInbox } = await import("../../shared-node/control-session.mjs");
  const { mkdtempSync, rmSync, mkdirSync, writeFileSync, appendFileSync, readdirSync } = await import("node:fs");
  const { spawnSync } = await import("node:child_process");
  const { tmpdir } = await import("node:os");
  const { join, dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const home = mkdtempSync(join(tmpdir(), "control-session-home-"));
  const cwd = mkdtempSync(join(tmpdir(), "control-session-cwd-"));
  const env = { ...process.env, HOME: home, PAIRINGBUDDY_SOLO: "", PAIRINGBUDDY_GATE_POLICY: "", CLAUDE_CODE_ENTRYPOINT: "sdk-cli" };
  const inboxDir = join(home, ".pairingbuddy", "control", "inbox");

  try {
    const now = new Date("2026-01-01T12:00:00.000Z");
    const minutesAgo = (minutes) => new Date(now.getTime() - minutes * 60 * 1000).toISOString();
    const records = [
      announce({ session_id: "fresh", goal: "Fresh", state: "working", now: minutesAgo(4) }),
      announce({ session_id: "stale", goal: "Stale", state: "working", now: minutesAgo(6) }),
      announce({ session_id: "asking", goal: "Asking", state: "asking", question: "Which?", question_id: "q1", now: minutesAgo(29) }),
      announce({ session_id: "done", goal: "Done", state: "done", now: minutesAgo(29) }),
    ];
    const shown = view({ records, now: now.toISOString() });
    const stateOf = (id) => shown.rows.find((row) => row.session_id === id)?.state;

    mkdirSync(inboxDir, { recursive: true });
    deliver({ inboxDir, deliveries: [{ session_id: "s1", task: "First task" }] });
    appendFileSync(join(inboxDir, "s1.jsonl"), "this is not json\n");
    deliver({ inboxDir, deliveries: [{ session_id: "s1", task: "Second task" }] });
    let taken;
    let takeError;
    try {
      taken = takeInbox({ inboxDir, session_id: "s1" });
    } catch (error) {
      takeError = error;
    }

    deliver({ inboxDir, deliveries: [{ session_id: "s2", task: "Start Task 152" }] });
    mkdirSync(join(cwd, ".pairingbuddy"), { recursive: true });
    writeFileSync(join(cwd, ".pairingbuddy", "task.json"), JSON.stringify({ description: "Task 141" }));
    const fromSdk = spawnSync("node", [join(root, "hooks", "stop.mjs")], { cwd, env, input: JSON.stringify({ session_id: "s2", cwd, hook_event_name: "Stop" }), encoding: "utf8" });
    const keptForHuman = readInbox({ inboxDir, session_id: "s2" });

    assert.equal(stateOf("fresh"), "working", "a working session that wrote four minutes ago is still working");
    assert.equal(stateOf("stale"), "dead", "a working session that wrote six minutes ago is shown dead");
    assert.equal(stateOf("asking"), "asking", "the short stale rule does not reach an asking session");
    assert.equal(stateOf("done"), "done", "the short stale rule does not reach a done session");
    assert.equal(takeError, undefined, "one bad line in the inbox does not make the claim fail");
    assert.deepEqual(taken, [{ task: "First task" }, { task: "Second task" }], "the claim skips the bad line and returns every good entry");
    assert.deepEqual(readdirSync(inboxDir).filter((name) => name.startsWith("s1")), [], "the claimed inbox is settled after delivery, so no file of it is left behind");
    assert.doesNotMatch(fromSdk.stdout, /Start Task 152/, "the Stop hook of a claude -p session does not continue with a routed task");
    assert.equal(keptForHuman.length, 1, "the Stop hook of a claude -p session leaves the routed entry in the inbox for the human's session");
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("edge 26 a routed task wakes an idle session and a routed answer wakes no permission blocked one", async () => {
  const { announce, writeRecord, readInbox } = await import("../../shared-node/control-session.mjs");
  const { mkdtempSync, rmSync, mkdirSync, writeFileSync, chmodSync, existsSync, readFileSync } = await import("node:fs");
  const { spawnSync } = await import("node:child_process");
  const { tmpdir } = await import("node:os");
  const { join, dirname, delimiter } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const home = mkdtempSync(join(tmpdir(), "control-session-home-"));
  const cwd = mkdtempSync(join(tmpdir(), "control-session-cwd-"));
  const bin = mkdtempSync(join(tmpdir(), "control-session-bin-"));
  const wakeLog = join(bin, "wake.log");
  const env = { ...process.env, HOME: home, PATH: `${bin}${delimiter}${process.env.PATH}`, PAIRINGBUDDY_SOLO: "", PAIRINGBUDDY_GATE_POLICY: "", CLAUDE_CODE_ENTRYPOINT: "" };
  const recordsDir = join(home, ".pairingbuddy", "control", "records");
  const inboxDir = join(home, ".pairingbuddy", "control", "inbox");
  const pb = (...args) => JSON.parse(spawnSync("node", [join(root, "cli", "pb.mjs"), "human", ...args], { cwd, env, encoding: "utf8" }).stdout);
  const woken = () => (existsSync(wakeLog) ? readFileSync(wakeLog, "utf8") : "");

  try {
    // A stand-in claude: it only records how it was called, so no real session starts.
    writeFileSync(join(bin, "claude"), `#!/bin/sh\necho "$@" >> "${wakeLog}"\n`);
    chmodSync(join(bin, "claude"), 0o755);
    mkdirSync(recordsDir, { recursive: true });
    const now = new Date().toISOString();
    writeRecord({ dir: recordsDir, record: announce({ session_id: "s1", goal: "Goal one", state: "asking", question: "Allow Bash?", question_id: "q1", now }) });
    writeRecord({ dir: recordsDir, record: announce({ session_id: "s2", goal: "Goal two", state: "done", now }) });

    const answered = pb("control-route", "answer", "q1", "yes");
    const tasked = pb("control-route", "task", "s2", "Start Task 150");
    const deadline = Date.now() + 1500;
    // The answer was routed first, so a wake for s1 would be logged by the time the one for s2 is.
    while (Date.now() < deadline && !/s2/.test(woken())) await new Promise((resolve) => setTimeout(resolve, 50));

    assert.equal(answered.deliveries.length, 1, "the answer is still delivered to the inbox of the session blocked on a permission prompt");
    assert.equal(tasked.deliveries.length, 1, "the task is still delivered to the inbox of the idle done session");
    assert.match(woken(), /--resume s2\b/, "routing a task wakes the idle done session, without waiting for its next hook");
    assert.doesNotMatch(woken(), /--resume s1\b/, "an asking session is live, so routing its answer starts no second claude on it");
    assert.equal(readInbox({ inboxDir, session_id: "s1" }).length, 1, "the answer stays in the inbox for the live session to take");
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
    rmSync(bin, { recursive: true, force: true });
  }
});

test("edge 27 record stores cwd and prompted tool, a standing prompt skips the heartbeat, inbox take is atomic and sent entries are pruned", async () => {
  const { announce, writeRecord, readRecords, route, deliver, takeInbox } = await import("../../shared-node/control-session.mjs");
  const { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync } = await import("node:fs");
  const { spawnSync } = await import("node:child_process");
  const { tmpdir } = await import("node:os");
  const { join, dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const home = mkdtempSync(join(tmpdir(), "control-session-home-"));
  const cwd = mkdtempSync(join(tmpdir(), "control-session-cwd-"));
  const { bin, env } = standInClaude({ ...process.env, HOME: home, PAIRINGBUDDY_SOLO: "", PAIRINGBUDDY_GATE_POLICY: "", CLAUDE_CODE_ENTRYPOINT: "" });
  const controlDir = join(home, ".pairingbuddy", "control");
  const recordsDir = join(controlDir, "records");
  const inboxDir = join(controlDir, "inbox");
  const sentFile = join(controlDir, "sent.json");
  const hook = (script, input) => spawnSync("node", [join(root, "hooks", script)], { cwd, env, input: JSON.stringify(input), encoding: "utf8" });
  const recordOf = (id) => readRecords({ dir: recordsDir }).find((record) => record.session_id === id);

  try {
    hook("permission.mjs", { session_id: "s1", cwd, hook_event_name: "Notification", notification_type: "permission_prompt", message: "Claude needs your permission to use Bash" });
    const asked = recordOf("s1");
    hook("control-heartbeat.mjs", { session_id: "s1", cwd, hook_event_name: "PostToolUse", tool_name: "Read" });
    const afterOtherTool = recordOf("s1");
    hook("control-heartbeat.mjs", { session_id: "s1", cwd, hook_event_name: "PostToolUse", tool_name: "Bash" });
    const afterPromptedTool = recordOf("s1");

    const taken = [];
    deliver({ inboxDir, deliveries: [{ session_id: "s3", task: "Once" }] });
    taken.push(takeInbox({ inboxDir, session_id: "s3" }), takeInbox({ inboxDir, session_id: "s3" }));

    const now = "2026-01-01T12:00:00.000Z";
    const done = announce({ session_id: "s2", goal: "Goal two", state: "done", now });
    const routed = route({ records: [done], now, task: { session_id: "s2", text: "Start Task 150" } });

    mkdirSync(recordsDir, { recursive: true });
    const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
    writeFileSync(sentFile, JSON.stringify([{ session_id: "old", kind: "answer", question_id: "q-old", at: threeDaysAgo }]));
    writeRecord({ dir: recordsDir, record: announce({ session_id: "s2", goal: "Goal two", state: "done", now: new Date().toISOString() }) });
    spawnSync("node", [join(root, "cli", "pb.mjs"), "human", "control-route", "task", "s2", "Start Task 150"], { cwd, env, encoding: "utf8" });
    const sent = JSON.parse(readFileSync(sentFile, "utf8"));

    assert.equal(asked?.cwd, cwd, "the record of an asking session stores the directory it runs in");
    assert.equal(asked?.prompted_tool, "Bash", "the record of a permission prompt stores the tool the prompt names");
    assert.equal(afterOtherTool?.state, "asking", "another tool finishing does not end the standing prompt, so the heartbeat leaves the asking record");
    assert.equal(afterOtherTool?.question_id, asked?.question_id, "the standing prompt keeps its question id while another tool finishes");
    assert.equal(afterPromptedTool?.state, "working", "the prompted tool finishing means the prompt was answered, so the heartbeat announces working");
    assert.deepEqual(taken, [[{ task: "Once" }], []], "an inbox entry is taken once: a second take finds nothing");
    assert.equal(routed.sent?.[0]?.at, now, "a routed task is stamped with the time it was sent");
    assert.equal(sent.some((entry) => entry.session_id === "old"), false, "a sent entry older than a day is pruned when a new one is recorded");
    assert.equal(sent.some((entry) => entry.session_id === "s2" && entry.kind === "task"), true, "the new sent entry is kept");
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
    rmSync(bin, { recursive: true, force: true });
  }
});

test("the heartbeat announces working over an asking record that names no prompted tool", async () => {
  const { announce, writeRecord, readRecords } = await import("../../shared-node/control-session.mjs");
  const { mkdtempSync, rmSync, mkdirSync } = await import("node:fs");
  const { spawnSync } = await import("node:child_process");
  const { tmpdir } = await import("node:os");
  const { join, dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const home = mkdtempSync(join(tmpdir(), "control-session-home-"));
  const cwd = mkdtempSync(join(tmpdir(), "control-session-cwd-"));
  const env = { ...process.env, HOME: home, PAIRINGBUDDY_SOLO: "", PAIRINGBUDDY_GATE_POLICY: "", CLAUDE_CODE_ENTRYPOINT: "" };
  const recordsDir = join(home, ".pairingbuddy", "control", "records");

  try {
    mkdirSync(recordsDir, { recursive: true });
    writeRecord({ dir: recordsDir, record: announce({ session_id: "s1", goal: "Goal", state: "asking", question: "Which one?", question_id: "q1", now: new Date().toISOString() }) });
    spawnSync("node", [join(root, "hooks", "control-heartbeat.mjs")], { cwd, env, input: JSON.stringify({ session_id: "s1", cwd, hook_event_name: "PostToolUse", tool_name: "Read" }), encoding: "utf8" });
    const after = readRecords({ dir: recordsDir }).find((r) => r.session_id === "s1");

    assert.equal(after?.state, "working", "an asking record with no prompted tool is not a standing permission prompt, so any finished tool announces working");
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("a refused route leaves sent.json untouched and wakes no session", async () => {
  const { announce, writeRecord } = await import("../../shared-node/control-session.mjs");
  const { mkdtempSync, rmSync, mkdirSync, existsSync, readdirSync } = await import("node:fs");
  const { spawnSync } = await import("node:child_process");
  const { tmpdir } = await import("node:os");
  const { join, dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const home = mkdtempSync(join(tmpdir(), "control-session-home-"));
  const cwd = mkdtempSync(join(tmpdir(), "control-session-cwd-"));
  const { bin, wakeLog, env } = standInClaude({ ...process.env, HOME: home, PAIRINGBUDDY_SOLO: "", PAIRINGBUDDY_GATE_POLICY: "", CLAUDE_CODE_ENTRYPOINT: "" });
  const controlDir = join(home, ".pairingbuddy", "control");
  const recordsDir = join(controlDir, "records");
  const humanCommand = (...args) => spawnSync("node", [join(root, "cli", "pb.mjs"), "human", ...args], { cwd, env, encoding: "utf8" });

  try {
    mkdirSync(recordsDir, { recursive: true });
    const now = new Date().toISOString();
    writeRecord({ dir: recordsDir, record: announce({ session_id: "busy", goal: "Goal", state: "working", now }) });
    writeRecord({ dir: recordsDir, record: announce({ session_id: "gone", goal: "Goal", state: "done", now: "2020-01-01T00:00:00.000Z" }) });
    const dead = humanCommand("control-route", "task", "gone", "Start Task 150");
    const unknown = humanCommand("control-route", "task", "nobody", "Start Task 150");
    const working = humanCommand("control-route", "task", "busy", "Start Task 150");
    const noQuestion = humanCommand("control-route", "answer", "q-none", "Yes");

    assert.match(dead.stdout, /dead/i, "a dead session is refused");
    assert.match(unknown.stdout, /unknown/i, "an unknown session is refused");
    assert.match(working.stdout, /still working/i, "a working session is refused");
    assert.match(noQuestion.stdout, /no session is waiting/i, "an answer to no asking session is refused");
    assert.equal(existsSync(join(controlDir, "sent.json")), false, "a refused route records no sent entry");
    assert.equal(existsSync(wakeLog), false, "a refused route wakes no session");
    assert.equal(existsSync(join(controlDir, "inbox")) ? readdirSync(join(controlDir, "inbox")).length : 0, 0, "a refused route leaves no inbox entry");
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
    rmSync(bin, { recursive: true, force: true });
  }
});

test("the control commands refuse a wrong command line with a usage error", async () => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { spawnSync } = await import("node:child_process");
  const { tmpdir } = await import("node:os");
  const { join, dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const home = mkdtempSync(join(tmpdir(), "control-session-home-"));
  const cwd = mkdtempSync(join(tmpdir(), "control-session-cwd-"));
  const env = { ...process.env, HOME: home, PAIRINGBUDDY_SOLO: "", PAIRINGBUDDY_GATE_POLICY: "", CLAUDE_CODE_ENTRYPOINT: "" };
  const humanCommand = (...args) => spawnSync("node", [join(root, "cli", "pb.mjs"), "human", ...args], { cwd, env, encoding: "utf8" });
  const outputOf = (run) => run.stdout + run.stderr;

  try {
    const viewWithArgs = humanCommand("control-view", "extra");
    const noId = humanCommand("control-route", "task");
    const noText = humanCommand("control-route", "answer", "q1");
    const badKind = humanCommand("control-route", "shout", "s1", "hi");

    assert.match(outputOf(viewWithArgs), /control-view/, "control-view with an argument prints its usage");
    assert.match(outputOf(noId), /control-route/, "control-route with no id prints its usage");
    assert.match(outputOf(noText), /control-route/, "control-route with no text prints its usage");
    assert.match(outputOf(badKind), /control-route/, "control-route with an unknown kind prints its usage");
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("edge 1 a Stop that blocks the turn end to run the next pb step leaves the session recorded as not done", async () => {
  const { announce, writeRecord, readRecords } = await import("../../shared-node/control-session.mjs");
  const { mkdtempSync, realpathSync, rmSync, mkdirSync, writeFileSync } = await import("node:fs");
  const { spawnSync, execFileSync } = await import("node:child_process");
  const { tmpdir } = await import("node:os");
  const { join, dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const home = mkdtempSync(join(tmpdir(), "control-session-home-"));
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), "control-session-cwd-")));
  const env = { ...process.env, HOME: home, PAIRINGBUDDY_SOLO: "", PAIRINGBUDDY_GATE_POLICY: "", CLAUDE_CODE_ENTRYPOINT: "cli" };
  const recordsDir = join(home, ".pairingbuddy", "control", "records");

  try {
    // A unit open with no run: with no human, the Stop hook blocks the turn's end with pb's next step.
    execFileSync("git", ["init", "-q"], { cwd });
    mkdirSync(join(cwd, ".pairingbuddy", "run"), { recursive: true });
    writeFileSync(join(cwd, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ branch: "feat/x", tasks: [] }));
    mkdirSync(recordsDir, { recursive: true });
    writeRecord({ dir: recordsDir, record: announce({ session_id: "s1", goal: "Task 141", state: "working", now: new Date().toISOString() }) });

    const stopped = spawnSync("node", [join(root, "hooks", "stop.mjs")], { cwd, env, input: JSON.stringify({ session_id: "s1", cwd, permission_mode: "auto", background_tasks: [] }), encoding: "utf8" });
    const told = JSON.parse(stopped.stdout || "{}");
    const state = readRecords({ dir: recordsDir }).find((r) => r.session_id === "s1")?.state;

    assert.equal(told.decision, "block", "the Stop hook blocks the turn's end to run the next pb step");
    assert.equal(state, "working", "a session whose turn end is blocked goes on working, so it is not recorded as done");
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("edge 1 the attended next step block and the failed hook block leave the session not done too", async () => {
  const { readRecords } = await import("../../shared-node/control-session.mjs");
  const { mkdtempSync, realpathSync, rmSync, mkdirSync, writeFileSync } = await import("node:fs");
  const { spawnSync, execFileSync } = await import("node:child_process");
  const { tmpdir } = await import("node:os");
  const { join, dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const home = mkdtempSync(join(tmpdir(), "control-session-home-"));
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), "control-session-cwd-")));
  // TMPDIR is the test's own: the failed hook counts its blocks in the temp folder.
  const env = { ...process.env, HOME: home, TMPDIR: home, PAIRINGBUDDY_SOLO: "", PAIRINGBUDDY_GATE_POLICY: "", CLAUDE_CODE_ENTRYPOINT: "cli" };
  const stop = (payload, extraEnv = {}) =>
    spawnSync("node", [join(root, "hooks", "stop.mjs")], { cwd, env: { ...env, ...extraEnv }, input: JSON.stringify({ cwd, background_tasks: [], ...payload }), encoding: "utf8" });
  const stateOf = (id) => readRecords({ dir: join(home, ".pairingbuddy", "control", "records") }).find((r) => r.session_id === id)?.state;

  try {
    execFileSync("git", ["init", "-q"], { cwd });
    mkdirSync(join(cwd, ".pairingbuddy", "run"), { recursive: true });
    writeFileSync(join(cwd, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ branch: "feat/x", tasks: [] }));
    // A run whose ledger cannot be read: an attended session is told so, the cheapest next step there is.
    mkdirSync(join(cwd, ".pairingbuddy", "run", "task"), { recursive: true });
    writeFileSync(join(cwd, ".pairingbuddy", "run", "task", "ledger.json"), "{");

    mkdirSync(join(home, ".pairingbuddy", "control", "records"), { recursive: true });

    const attended = JSON.parse(stop({ session_id: "s1" }).stdout || "{}");
    const failed = JSON.parse(stop({ session_id: "s2", permission_mode: "auto" }, { PAIRINGBUDDY_TEST_STOP_HOOK_THROW: "1" }).stdout || "{}");

    assert.equal(attended.decision, "block", "the Stop hook blocks an attended turn's end to tell the next step");
    assert.equal(stateOf("s1"), undefined, "an attended session told its next step is not recorded as done");
    assert.match(failed.reason ?? "", /Stop hook failed/, "the failed Stop hook blocks the turn's end");
    assert.equal(stateOf("s2"), undefined, "a session blocked by the failed hook is not recorded as done");
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("edge 2 a new human prompt records the session as working so a task routed while busy is refused", async () => {
  const { announce, writeRecord, readRecords } = await import("../../shared-node/control-session.mjs");
  const { mkdtempSync, rmSync, mkdirSync, existsSync } = await import("node:fs");
  const { spawnSync } = await import("node:child_process");
  const { tmpdir } = await import("node:os");
  const { join, dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const home = mkdtempSync(join(tmpdir(), "control-session-home-"));
  const cwd = mkdtempSync(join(tmpdir(), "control-session-cwd-"));
  const { bin, wakeLog, env } = standInClaude({ ...process.env, HOME: home, PAIRINGBUDDY_SOLO: "", PAIRINGBUDDY_GATE_POLICY: "", CLAUDE_CODE_ENTRYPOINT: "cli" });
  const controlDir = join(home, ".pairingbuddy", "control");
  const recordsDir = join(controlDir, "records");

  try {
    mkdirSync(recordsDir, { recursive: true });
    writeRecord({ dir: recordsDir, record: announce({ session_id: "s1", goal: "Task 141", state: "done", now: new Date().toISOString(), cwd }) });

    spawnSync("node", [join(root, "hooks", "prompt-resume.mjs")], { cwd, env, input: JSON.stringify({ hook_event_name: "UserPromptSubmit", session_id: "s1", cwd, prompt: "now fix the other bug" }), encoding: "utf8" });
    const state = readRecords({ dir: recordsDir }).find((r) => r.session_id === "s1")?.state;
    const routed = spawnSync("node", [join(root, "cli", "pb.mjs"), "human", "control-route", "task", "s1", "Start Task 142"], { cwd, env, encoding: "utf8" });

    assert.equal(state, "working", "a session the human just prompted is recorded as working before any tool finishes");
    assert.match(routed.stdout, /still working/i, "a task routed to the busy session is refused");
    assert.equal(existsSync(join(controlDir, "inbox", "s1.jsonl")), false, "the refused task leaves no inbox entry");
    assert.equal(existsSync(wakeLog), false, "the refused task wakes no second claude on the busy session");
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
    rmSync(bin, { recursive: true, force: true });
  }
});

test("edge 4 gap placeholder a turn ending under a running background agent is not recorded as done", async () => {
  const { announce, writeRecord, readRecords } = await import("../../shared-node/control-session.mjs");
  const { mkdtempSync, rmSync, mkdirSync } = await import("node:fs");
  const { spawnSync } = await import("node:child_process");
  const { tmpdir } = await import("node:os");
  const { join, dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const home = mkdtempSync(join(tmpdir(), "control-session-home-"));
  const cwd = mkdtempSync(join(tmpdir(), "control-session-cwd-"));
  const env = { ...process.env, HOME: home, PAIRINGBUDDY_SOLO: "", PAIRINGBUDDY_GATE_POLICY: "", CLAUDE_CODE_ENTRYPOINT: "cli" };
  const recordsDir = join(home, ".pairingbuddy", "control", "records");
  const agent = { id: "a1", type: "subagent", status: "running", agent_type: "general-purpose", description: "Explore the codebase" };

  try {
    mkdirSync(recordsDir, { recursive: true });
    writeRecord({ dir: recordsDir, record: announce({ session_id: "s1", goal: "Task 141", state: "working", now: new Date().toISOString(), cwd }) });

    const stopped = spawnSync("node", [join(root, "hooks", "stop.mjs")], { cwd, env, input: JSON.stringify({ session_id: "s1", cwd, background_tasks: [agent] }), encoding: "utf8" });
    const state = readRecords({ dir: recordsDir }).find((r) => r.session_id === "s1")?.state;

    assert.equal(stopped.status, 0, "the Stop hook runs to its end");
    assert.equal(state, "working", "a session whose background agent still runs is not recorded as done");
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("a turn ending with only an ended agent or a running non-agent task is recorded as done", async () => {
  const { announce, writeRecord, readRecords } = await import("../../shared-node/control-session.mjs");
  const { mkdtempSync, rmSync, mkdirSync } = await import("node:fs");
  const { spawnSync } = await import("node:child_process");
  const { tmpdir } = await import("node:os");
  const { join, dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const home = mkdtempSync(join(tmpdir(), "control-session-home-"));
  const cwd = mkdtempSync(join(tmpdir(), "control-session-cwd-"));
  const env = { ...process.env, HOME: home, PAIRINGBUDDY_SOLO: "", PAIRINGBUDDY_GATE_POLICY: "", CLAUDE_CODE_ENTRYPOINT: "cli" };
  const recordsDir = join(home, ".pairingbuddy", "control", "records");
  const tasks = {
    "ended-agent": { id: "a1", type: "subagent", status: "completed", agent_type: "general-purpose", description: "Explore the codebase" },
    "log-tail": { id: "b1", type: "shell", status: "running", command: "tail -f server.log", description: "Tail the server log" },
  };

  try {
    mkdirSync(recordsDir, { recursive: true });
    for (const [session_id, task] of Object.entries(tasks)) {
      writeRecord({ dir: recordsDir, record: announce({ session_id, goal: "Task 141", state: "working", now: new Date().toISOString(), cwd }) });

      const stopped = spawnSync("node", [join(root, "hooks", "stop.mjs")], { cwd, env, input: JSON.stringify({ session_id, cwd, background_tasks: [task] }), encoding: "utf8" });
      const state = readRecords({ dir: recordsDir }).find((r) => r.session_id === session_id)?.state;

      assert.equal(stopped.status, 0, "the Stop hook runs to its end");
      assert.equal(state, "done", `a session with only ${session_id} in the background is recorded as done`);
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("edge 5 gap a turn ending under a running background workflow that is not pb's is not recorded as done", async () => {
  const { announce, writeRecord, readRecords } = await import("../../shared-node/control-session.mjs");
  const { mkdtempSync, rmSync, mkdirSync } = await import("node:fs");
  const { spawnSync } = await import("node:child_process");
  const { tmpdir } = await import("node:os");
  const { join, dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const home = mkdtempSync(join(tmpdir(), "control-session-home-"));
  const cwd = mkdtempSync(join(tmpdir(), "control-session-cwd-"));
  const env = { ...process.env, HOME: home, PAIRINGBUDDY_SOLO: "", PAIRINGBUDDY_GATE_POLICY: "", CLAUDE_CODE_ENTRYPOINT: "cli" };
  const recordsDir = join(home, ".pairingbuddy", "control", "records");
  const workflow = { id: "w1", type: "workflow", status: "running", name: "deep-research", description: "Research the question" };

  try {
    mkdirSync(recordsDir, { recursive: true });
    writeRecord({ dir: recordsDir, record: announce({ session_id: "s1", goal: "Task 141", state: "working", now: new Date().toISOString(), cwd }) });

    const stopped = spawnSync("node", [join(root, "hooks", "stop.mjs")], { cwd, env, input: JSON.stringify({ session_id: "s1", cwd, background_tasks: [workflow] }), encoding: "utf8" });
    const state = readRecords({ dir: recordsDir }).find((r) => r.session_id === "s1")?.state;

    assert.equal(stopped.status, 0, "the Stop hook runs to its end");
    assert.equal(state, "working", "a session whose background workflow still runs is not recorded as done");
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
  }
});
