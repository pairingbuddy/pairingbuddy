// A stop that asked the human, once every question it raised has their answer, is no longer "waiting for you": the
// answers are in, and the session goes on (pb status --action clears the stop and sends the task back). One rule
// (shared-node/needs-you.mjs) that the pane, the band, the status line, pb status and /pb-questions all read. And the
// waiting line a stop puts on the pane and the band is a bounded summary, never a dump of its whole list.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { ANSWERED_NEXT, forYou, linkedToStop, stopStanding, withAnsweredStop } from "../../shared-node/needs-you.mjs";
import { STOP_SUMMARY_MAX, alertBar, alertKind, alertLine, glance, stopSummary } from "../../shared-node/glance.mjs";
import { DECISION_STOPS, HUMAN_STOPPED, TESTS_NOT_BUILT } from "../../shared-node/stop-codes.mjs";
import { plainName } from "../../shared-node/plain-names.mjs";
import { statusText } from "../../shared-node/next-action.mjs";

const NOT_BUILT = plainName(TESTS_NOT_BUILT);

const stop = (more = {}) => ({ code: TESTS_NOT_BUILT, reason: "tests-not-built: the task needs behaviour", seq: 7, ...more });
const asked = (text, more = {}) => ({ gate: "session", task: "Task 1", step: "the session", ambiguity: text, forStop: { code: TESTS_NOT_BUILT, seq: 7 }, ...more });

describe("a stop's standing", () => {
  test("is answered once every question linked to it has an answer, and waiting while one is open or none was asked", () => {
    assert.equal(stopStanding(stop(), [asked("A?", { answer: "yes" }), asked("B?", { answer: "they have tests" })]), "answered");
    assert.equal(stopStanding(stop(), [asked("A?", { answer: "yes" }), asked("B?")]), "waiting");
    assert.equal(stopStanding(stop(), []), "waiting", "a stop nobody asked about still waits on the human");
    assert.equal(stopStanding(null, [asked("A?", { answer: "yes" })]), null);
  });

  test("reads only the questions raised at this stop: an answered one from an earlier stop answers nothing", () => {
    const earlier = asked("A?", { answer: "yes", forStop: { code: TESTS_NOT_BUILT, seq: 3 } });
    const unlinked = { gate: "session", task: "Task 1", ambiguity: "C?", answer: "no" };

    assert.equal(stopStanding(stop(), [earlier, unlinked]), "waiting");
    assert.deepEqual(linkedToStop(stop(), [earlier, unlinked, asked("B?")]).map(({ ambiguity }) => ambiguity), ["B?"]);
  });

  test("holds for every stop that asks the human; the human's own stop is theirs to lift", () => {
    for (const code of DECISION_STOPS.filter((each) => each !== HUMAN_STOPPED)) {
      assert.equal(stopStanding(stop({ code }), [asked("A?", { answer: "yes", forStop: { code, seq: 7 } })]), "answered", code);
    }
    assert.equal(stopStanding(stop({ code: HUMAN_STOPPED }), [asked("A?", { answer: "go", forStop: { code: HUMAN_STOPPED, seq: 7 } })]), "waiting");
    assert.equal(stopStanding(stop({ code: "step-failed" }), [asked("A?", { answer: "yes", forStop: { code: "step-failed", seq: 7 } })]), "waiting", "a stop that asks nothing is pb's to clear");
  });

  test("forYou carries it, so every surface reads the same answer", () => {
    const answered = forYou({ questions: [asked("A?", { answer: "yes" })], stop: stop() });
    assert.deepEqual(answered.stopState, { standing: "answered", next: ANSWERED_NEXT });
    assert.equal(answered.need, 0);
    assert.equal(forYou({ questions: [asked("A?")], stop: stop() }).stopState.standing, "waiting");
    assert.equal(forYou({ questions: [] }).stopState, undefined);
  });

  test("the views' ledger marks an answered stop, and leaves any other as it is", () => {
    const ledger = { stop: stop(), needsHuman: null };
    assert.equal(withAnsweredStop(ledger, [asked("A?", { answer: "yes" })]).stopAnswered, true);
    assert.equal(withAnsweredStop(ledger, [asked("A?")]), ledger);
    assert.equal(withAnsweredStop({ stop: null }, []).stopAnswered, undefined);
  });
});

describe("an answered stop on the views", () => {
  const ledger = { stop: { ...stop(), why: "the task needs behaviour no test was written for: a; b" }, stopAnswered: true, needsHuman: null, stage: { name: "code-safety-net", status: "done", attempt: 1 }, stages: [] };

  test("is not loud: no WAITING FOR YOU bar, and the status line says it is answered and what comes next", () => {
    assert.equal(alertKind(ledger), undefined);
    assert.equal(alertBar(ledger), null);
    assert.equal(alertLine(ledger), `${NOT_BUILT}: answered · ${ANSWERED_NEXT}`);
  });

  test("the band and the NOW row say answered, never that the human must act", () => {
    const view = glance({ ledger, spawns: [], now: Date.now() });
    assert.equal(view.rows.now, `${NOT_BUILT}: answered · ${ANSWERED_NEXT}`);
    const needsYou = view.band.find(({ id }) => id === "needsYou");
    assert.equal(needsYou.standing, undefined);
    assert.equal(view.band.find(({ id }) => id === "where").text, `${NOT_BUILT}: answered · ${ANSWERED_NEXT}`);
  });
});

test("pb status at a terminal says the stop is answered and that pb status --action takes the next step", () => {
  const text = statusText({ stage: { name: "code-safety-net", status: "done", attempt: 1 }, stop: { ...stop(), detail: "The task cannot end.", options: ["Tell the session"] }, stopAnswered: true }, {});

  assert.match(text, new RegExp(`Stopped:\\s+${NOT_BUILT}: answered · ${ANSWERED_NEXT}`));
  assert.match(text, /Next:\s+pb status --action clears the stop and names the next step/);
  assert.doesNotMatch(text, /until you act/);
});

describe("a stop's waiting text", () => {
  const behaviours = [
    "Reader: read a file whose option names an encoding the reader does not know and say which",
    "Writer: keep the trailing newline",
    "Writer: refuse a path outside the root",
    "Reader: skip a blank first line",
    "Reader: read an empty file",
    "Index: rebuild after a rename",
    "Index: drop a deleted file",
    "Index: keep the order of equal keys",
  ];

  test("is its kind, a count and the first item cut at a word with an ellipsis, never the whole list", () => {
    const summary = stopSummary(stop({ why: `the task needs behaviour no test was written for: ${behaviours.join("; ")}`, items: behaviours, noun: "behaviour" }));

    assert.match(summary, new RegExp(`^${NOT_BUILT}: 8 behaviours · Reader: read a file\\b.*\\S…$`));
    assert.ok([...summary].length <= STOP_SUMMARY_MAX, summary);
    assert.doesNotMatch(summary, /Writer|Index/, "the rest of the list goes to /pb-report");
  });

  test("keeps a short first item whole, and says one in the singular", () => {
    assert.equal(stopSummary(stop({ items: ["Writer: keep the newline"], noun: "behaviour" })), `${NOT_BUILT}: 1 behaviour · Writer: keep the newline`);
  });

  test("counts the failing list when the stop names no items, and cuts a stop's own why at a word", () => {
    assert.equal(stopSummary(stop({ code: "tests-red", failing: ["test_reader_reads_empty", "test_writer_keeps_newline"] })), "the tests were not green: 2 failing · test_reader_reads_empty");
    const long = stopSummary(stop({ code: "blocked", why: "a step said twice that only the human can clear what blocks it: the fixture directory holds files the test cannot read and the runner cannot start" }));
    assert.ok(long.endsWith("…"), long);
    assert.ok([...long].length <= STOP_SUMMARY_MAX, long);
    assert.doesNotMatch(long, /\s…$/);
  });

  test("is a stop's plain name alone when it says nothing more, and stays inside the limit with a first item of one long word", () => {
    assert.equal(stopSummary(stop({ code: "step-failed" })), "a step kept failing");
    const one = stopSummary(stop({ items: ["x".repeat(200)], noun: "behaviour" }));
    assert.ok([...one].length <= STOP_SUMMARY_MAX, one);
    assert.ok(one.endsWith("…"));
  });

  test("is what the bar and the status line show", () => {
    const ledger = { stop: stop({ why: behaviours.join("; "), items: behaviours, noun: "behaviour" }), needsHuman: null };
    assert.equal(alertBar(ledger).text, `⏸ WAITING FOR YOU · ${stopSummary(ledger.stop)}`);
    assert.equal(alertLine(ledger), `waiting for you: ${stopSummary(ledger.stop)}`);
  });
});
