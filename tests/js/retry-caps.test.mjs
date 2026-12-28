// Scenario: one stall rule. pb stops only when tries make no progress (shared-node/limits.mjs stallAfter, STALL_AFTER tries
// in a row with none); futile-rerun (identical inputs are never rerun) is the only other rule. Every place pb counts a try
// reads that one rule, so tries whose failures go 4, 3, 2, 1 never stop, and STALL_AFTER stuck tries do. No other try
// counter, loop cap or once-only marker is left in pb's source (the grep below).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { PARK, autoDecide, conflictRoute, holdFrom, loopWhy, sendBackMayGo, stageRuns, stageTriesLeft, triesSpentAt, withStageTry } from "../../shared-node/auto-route.mjs";
import { STALL_AFTER, stallAfter, stalled, stalledTries, withTry } from "../../shared-node/limits.mjs";
import { progressLine, refusalRoute, triesAfter } from "../../shared-node/step-recovery.mjs";
import { failingCount } from "../../shared-node/run-summary.mjs";
import { rolledBackCount } from "../../shared-node/stage-run.mjs";
import { nextStalledRuns, watchDecision } from "../../shared-node/watch.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const SHRINKING = [4, 3, 2, 1];
const STUCK = [2, 2, 2];
const prefixes = (counts) => counts.map((_, i) => counts.slice(0, i + 1));

test("the rule: failures going 4, 3, 2, 1 never stall; STALL_AFTER tries stuck stall; a try with no count made no progress", () => {
  assert.equal(STALL_AFTER, 3);
  for (const tries of prefixes(SHRINKING)) assert.equal(stalled(tries), false, `${tries}`);
  assert.equal(stalled(STUCK), true);
  assert.equal(stalled([null, null, null]), true);
  assert.equal(stalled([4, 3, 5, 4, 5]), true, "progress is fewer than the best before, so a count that swings runs out");
  assert.equal(stalled(STALL_AFTER - 1), false, "a number is that many tries, none known to make progress");
  assert.equal(stalled(STALL_AFTER), true);
  assert.deepEqual(withTry(withTry(undefined, 4), undefined), [4, null]);
  assert.equal(stalledTries([4, 4, 3]), 0);
});

// [what pb counts, may one more go after these tries (each what it left failing, null when not known)]
const SERIES = [
  ["send-backs", (tries) => sendBackMayGo(tries.slice(0, -1).map((open, seq) => ({ from: "code-safety-net", to: "code-tdd", seq, open })), tries.at(-1))],
  ["a stage's failed runs", (tries) => !triesSpentAt(tries.reduce((ledger, failing) => withStageTry(ledger, "code-tdd", failing), { stage: { name: "code-tdd", status: "failed", attempt: 1 } }), "code-tdd")],
  ["a step's refused tries", (tries) => { let state; let n = 0; for (const f of tries) { state = stallAfter(state, f); n = triesAfter(n, `pb: refused${progressLine(state)}`); } return n < STALL_AFTER; }],
  ["conflict tasks", (tries) => conflictRoute({ tried: tries, hasPlan: true }).do !== PARK],
];

for (const [name, mayGo] of SERIES) {
  test(`one rule: ${name} go on while they make progress and stop when stuck`, () => {
    for (const tries of prefixes(SHRINKING)) assert.equal(mayGo(tries), true, `${name}: ${tries}`);
    assert.equal(mayGo(STUCK), false, `${name}: stuck`);
  });
}

// The futility rule is part of the one rule: a retry must bring something new. A try that repeats the one before it (the
// same refusal on the same inputs, or a blocker named again) ends the step's tries at once, in pb's count and in the
// stage's loop alike, whatever the step (live, 2026-12-22: the same question came back about 110 times).
test("one rule: a try that repeats the one before it ends the tries at once", () => {
  const repeated = stallAfter(stallAfter(undefined, 2), 2, true);
  assert.equal(repeated.stalled, STALL_AFTER, "pb's count is spent");
  assert.equal(stalled(repeated.stalled), true);
  assert.ok(triesAfter(1, `pb: refused${progressLine(repeated)}`) >= STALL_AFTER, "the stage's loop of the step ends too");
  assert.equal(stallAfter(stallAfter(undefined, 2), 1, true).stalled, 0, "fewer failing is progress, never a repeat");
  assert.equal(stallAfter(stallAfter(undefined, 2), 2).stalled, 2, "a try that is not a repeat counts one");
});

// Every round that sends work back is one try of one series, whatever sent it and wherever it went: the review, the
// task end's suite check, its edge gaps and its done conditions alternating never loop past STALL_AFTER.
const SENDERS = [
  { from: "code-safety-net", to: "code-tdd" },
  { from: "task end", to: "code-safety-net" },
  { from: "task end: edge gaps", to: "code-tdd" },
  { from: "task end: done conditions", to: "code-safety-net" },
];

for (const sender of SENDERS) {
  test(`one rule: a send-back from ${sender.from} counts in the one series of send-backs`, () => {
    const others = SENDERS.filter((other) => other !== sender);
    const before = Array.from({ length: STALL_AFTER - 2 }, (_, seq) => ({ ...others[seq % others.length], seq, open: 2 }));
    assert.equal(sendBackMayGo(before, 2), true, "below the cap");
    assert.equal(sendBackMayGo([...before, { ...sender, seq: STALL_AFTER, open: 2 }], 2), false, `${sender.from}: no progress`);
    assert.equal(sendBackMayGo([...before, { ...sender, seq: STALL_AFTER }]), false, `${sender.from}: no count`);
    assert.equal(sendBackMayGo([...before, { ...sender, seq: STALL_AFTER, open: 1 }]), true, `${sender.from}: fewer open is progress`);
  });
}

// Tries that carry no count of their own: each made no progress, so STALL_AFTER of them stop.
const COUNTLESS = [
  ["stalled watch runs", (n) => watchDecision({ failure: null, now: 0, stalledRuns: n }).do === "resume"],
  ["refused tidy tries", (n) => refusalRoute({ step: "refactor-step", refused: n, maxTries: STALL_AFTER }) === "refuse"],
  ["a stage's stop reruns", (n) => stageTriesLeft({ failed: n }) > 0],
];

for (const [name, mayGo] of COUNTLESS) {
  test(`one rule: ${name} stop at STALL_AFTER`, () => {
    assert.equal(mayGo(STALL_AFTER - 1), true, `${name}: below`);
    assert.equal(mayGo(STALL_AFTER), false, `${name}: at`);
  });
}

test("the loop guard: a state told STALL_AFTER times, in a row or in a cycle, is a loop; distinct states never are", () => {
  assert.equal(loopWhy({ history: Array(STALL_AFTER - 1).fill("stop:a") }, "a"), null);
  assert.match(loopWhy({ history: Array(STALL_AFTER).fill("stop:a") }, "a"), /3 times/);
  assert.match(loopWhy({ history: ["stop:a", "stop:b", "stop:a", "stop:b", "stop:a"] }, "a"), /3 times/, "a cycle");
  assert.equal(loopWhy({ history: Array.from({ length: 80 }, (_, i) => `stop:s${i}`) }, "s79"), null, "a long chain of new states moves");
  assert.equal(loopWhy({ history: ["stop:a", "status:a", "stop:a"] }, "a"), null, "each source counts its own tellings");
});

test("a stage's stop on a try with tries left is rerun; its last is set aside", () => {
  const stop = holdFrom({ crashed: undefined, silentStage: null, goOnGate: null, answered: undefined, held: { code: "step-failed", text: "a step failed" }, needsHuman: null, humanLine: false, refusal: () => undefined });
  for (let failed = 0; failed < STALL_AFTER - 1; failed += 1) assert.deepEqual(autoDecide({ hold: stop, clears: failed, park: null }), { do: "retry" });
  assert.deepEqual(autoDecide({ hold: stop, clears: STALL_AFTER - 1, park: null }), { do: "park", spent: true });
});

// One fact, one source: whether a stage may run again is stageRuns, which the cap (triesSpentAt) and the hold's route
// (autoDecide) both read. Accepted work no step was handed yet is a reason to run past the tries; once handed, it is none.
test("a stage may run again while it has tries, or while accepted work no step was handed waits", () => {
  const item = (extra = {}) => ({ id: "decision-1", text: "pass an empty payload", from: { stage: "code-safety-net", attempt: 3, step: "decision" }, ...extra });
  const spent = (gaps) => ({ stage: { name: "code-safety-net", status: "failed", attempt: 3 }, stopsCleared: { "code-safety-net": STALL_AFTER }, tests: { edgeGaps: gaps } });
  assert.equal(stageRuns({ failed: STALL_AFTER, accepted: 1 }), true);
  assert.equal(stageRuns({ failed: STALL_AFTER, accepted: 0 }), false);
  assert.equal(triesSpentAt(spent([item()]), "code-safety-net"), false, "an accepted item not handed yet runs");
  assert.equal(triesSpentAt(spent([item({ tried: { stage: "code-safety-net", attempt: 4, key: "k" } })]), "code-safety-net"), true, "tried once, it buys no further run");
  assert.equal(triesSpentAt(spent([item({ handed: { stage: "code-tdd", attempt: 2 } })]), "code-safety-net"), true);
  assert.equal(triesSpentAt(spent([{ ...item(), from: { step: "review" } }]), "code-safety-net"), true, "only accepted answers count");
  const stop = holdFrom({ crashed: undefined, silentStage: null, goOnGate: null, answered: undefined, held: { code: "step-failed", text: "a step failed" }, needsHuman: null, humanLine: false, refusal: () => undefined });
  assert.deepEqual(autoDecide({ hold: stop, clears: STALL_AFTER - 1, accepted: 1, park: null }), { do: "retry" });
});

test("watch: an API failure keeps the stalled count; a run that moved starts it over", () => {
  assert.equal(nextStalledRuns({ stalledRuns: 2, failure: { error: "overloaded" }, moved: false }), 2);
  assert.equal(nextStalledRuns({ stalledRuns: 2, failure: null, moved: false }), 3);
  assert.equal(nextStalledRuns({ stalledRuns: 2, failure: null, moved: true }), 0);
});

test("a step's refused try that left fewer failing tests starts its tries over, in pb and in the stage", () => {
  const refusal = (failing) => `pb: the test fails. Its output:\n${Array.from({ length: failing }, (_, i) => `FAILED tests/test_a.py::t${i}`).join("\n")}`;
  assert.equal(failingCount(refusal(4)), 4);
  let tries = 0;
  let state;
  for (const failing of SHRINKING) {
    state = stallAfter(state, failingCount(refusal(failing)));
    tries = triesAfter(tries, `${refusal(failing)}${progressLine(state)}`);
    assert.ok(tries < STALL_AFTER, `${failing} failing`);
    assert.equal(tries, state.stalled, "the stage counts as pb does");
  }
});

test("fix undos: a kept fix closes its group's findings, so the undos before it no longer count", () => {
  const fixKey = (n) => `code-safety-net.fix.g${n}.r${100 + n}.a1`;
  const fixes = (kinds) => ({
    stage: { name: "code-safety-net", attempt: 1 },
    checkpoints: kinds.map((_, i) => ({ step: "fix", stage: "code-safety-net", attempt: 1, key: fixKey(i + 1) })),
    fixes: { rollbacks: kinds.flatMap((kind, i) => (kind === "undone" ? [{ key: fixKey(i + 1), kind: "commit" }] : [])) },
  });
  assert.equal(rolledBackCount(fixes(["undone", "undone", "kept", "undone"]), "code-safety-net", { sinceKept: true }), 1);
  assert.equal(rolledBackCount(fixes(["undone", "undone", "undone"]), "code-safety-net", { sinceKept: true }), 3);
});

// ---------- grep: the stall rule is the only counter left ----------

const SOURCE_DIRS = ["cli", "shared-node", "workflows-src", "hooks", "mod"];
const sourceFiles = (dir) => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  if (statSync(path).isDirectory()) return ["node_modules", "fixtures", "testing", "assets"].includes(name) ? [] : sourceFiles(path);
  return /\.(mjs|js|ts|tsx)$/.test(name) && !/\.test\./.test(name) ? [path] : [];
});
const SOURCES = SOURCE_DIRS.flatMap((dir) => sourceFiles(join(ROOT, dir))).map((path) => ({ file: relative(ROOT, path), text: readFileSync(path, "utf8") }));

// A numeric constant named like a try count or a loop cap.
const COUNTER = /^(?:export )?const ([A-Z_]*(?:_TRIES|_ASKS|_MENDS|_RETRIES|_LOOPS|SEND_BACKS|LOOP_LIMIT|CYCLE_LIMIT|CHAIN_CAP|MAX_CHAIN|_BLOCKS|_FINISHES|_CUT_OFFS|_UNDOS|CONFLICT_TASKS|_MISSES|STALLED_RUNS|_IN_ROW|FOLLOW_UPS|EARLY_RUNS|MAX_AGENTS)) = \d/m;
// The once-only and per-attempt markers the series replaced.
const ONCE_MARKERS = /\b(?:mendAsked|mendTry|doneAsked|doneConditionAsks|rebuildAsked|sentBackToRed|ownFileRefused|autoRetries)\b|tests\??\.reopened\b|checkRed\??\.mends\b/;

test("grep: no try counter, loop cap or once-only marker is left but STALL_AFTER", () => {
  const counters = SOURCES.flatMap(({ file, text }) => text.split("\n").map((line) => line.match(COUNTER)?.[1]).filter(Boolean).map((name) => `${file}: ${name}`));
  assert.deepEqual(counters, []);
  const markers = SOURCES.flatMap(({ file, text }) => text.split("\n").filter((line) => ONCE_MARKERS.test(line)).map((line) => `${file}: ${line.trim().slice(0, 120)}`));
  assert.deepEqual(markers, []);
  assert.match(readFileSync(join(ROOT, "shared-node/limits.mjs"), "utf8"), /^export const STALL_AFTER = 3;$/m);
});
