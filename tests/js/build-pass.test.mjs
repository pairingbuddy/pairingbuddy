// pb's own build, Rework 3 in T11w (2026-12-14): a build sent back for a suite failure in another file ran its
// placeholders step again although every test was finished. The agent stubbed all 29 finished tests, pb committed it,
// the recheck reopened them, and each went to GREEN first, which cannot fix a stub: 198 agents and 1 h 52 min for a
// three-line fix, plus 58 doubts that reached the gate though the tests were written. The rules here decide each of those
// steps, with no git and no CLI.
import { test } from "node:test";
import assert from "node:assert/strict";

import { carriedTests, closedTestsPutBack, cycleDoubtSettled, isClosedCycle, recheckRoutes } from "../../shared-node/build-pass.mjs";

const row = (test_id, test_file = "tests/a.test.mjs") => ({ test_id, test_file, test_function: `does ${test_id}` });
const done = { done: true };
const finished = { red: done, green: done };

test("a cycle is closed by RED and GREEN both done, or by a covered pass", () => {
  assert.equal(isClosedCycle(finished), true);
  assert.equal(isClosedCycle({ covered: done }), true);
  assert.equal(isClosedCycle({ red: done }), false);
  assert.equal(isClosedCycle(undefined), false);
});

test("a send-back with every test finished carries the test list over, so no placeholders step runs", () => {
  const rows = [row("t1"), row("t2"), row("t3")];
  assert.deepEqual(carriedTests({ rows }), ["t1", "t2", "t3"]);
});

// A restart on the same branch (live, 3.5-hour task: 7 restarts, 15 built tests walked RED to GREEN again) keeps the
// list pb accepted: its built tests stand on their records and the recheck, and only the rest are built.
test("a test list with a test not finished is carried over too: only that test is built", () => {
  const rows = [row("t1"), row("t2")];
  assert.deepEqual(carriedTests({ rows }), ["t1", "t2"]);
});

test("a test the human cut is not carried", () => {
  const rows = [row("t1"), row("t2")];
  assert.deepEqual(carriedTests({ rows, cut: ["t2"] }), ["t1"]);
});

test("an empty test list is not carried", () => {
  assert.equal(carriedTests({ rows: [] }), null);
  assert.equal(carriedTests({ rows: [row("t1")], cut: ["t1"] }), null);
});

const FINISHED_FILE = 'test("does t1", () => {\n  assert.equal(add(1, 2), 3);\n});\n\ntest("does t2", () => {\n  assert.equal(add(2, 2), 4);\n});\n';
const STUBBED_FILE = 'test("does t1", () => {\n  notImplemented();\n});\n\ntest("does t2", () => {\n  notImplemented();\n});\n\ntest("does t9", () => {\n  notImplemented();\n});\n';

test("a finished test a placeholders step stubbed is put back as it was, and a new placeholder beside it stays", () => {
  const put = closedTestsPutBack({ closed: [row("t1"), row("t2")], before: () => FINISHED_FILE, now: () => STUBBED_FILE });

  assert.deepEqual(put.restored, ["t1", "t2"]);
  assert.equal(put.files["tests/a.test.mjs"], 'test("does t1", () => {\n  assert.equal(add(1, 2), 3);\n});\n\ntest("does t2", () => {\n  assert.equal(add(2, 2), 4);\n});\n\ntest("does t9", () => {\n  notImplemented();\n});\n');
});

test("a finished test left as it was needs nothing put back", () => {
  const put = closedTestsPutBack({ closed: [row("t1")], before: () => FINISHED_FILE, now: () => `${FINISHED_FILE}\ntest("does t9", () => {\n  notImplemented();\n});\n` });
  assert.deepEqual(put, { files: {}, restored: [] });
});

test("a finished test whose file was deleted gets its file back whole", () => {
  const put = closedTestsPutBack({ closed: [row("t1")], before: () => FINISHED_FILE, now: () => null });
  assert.deepEqual(put, { files: { "tests/a.test.mjs": FINISHED_FILE }, restored: ["t1"] });
});

test("a finished test removed from a file that still exists is put back by restoring that file", () => {
  const put = closedTestsPutBack({ closed: [row("t1")], before: () => FINISHED_FILE, now: () => 'test("does t2", () => {\n  assert.equal(add(2, 2), 4);\n});\n' });
  assert.deepEqual(put, { files: { "tests/a.test.mjs": FINISHED_FILE }, restored: ["t1"] });
});

test("a body holding a $ pattern is put back literally", () => {
  const before = 'test("does t1", () => {\n  assert.equal(fmt("$&"), "$1");\n});\n';
  const put = closedTestsPutBack({ closed: [row("t1")], before: () => before, now: () => 'test("does t1", () => {\n  notImplemented();\n});\n' });
  assert.equal(put.files["tests/a.test.mjs"], before);
});

test("a test with no block before the step was not finished in that file, so nothing is put back for it", () => {
  const put = closedTestsPutBack({ closed: [row("t1", "tests/new.test.mjs")], before: () => null, now: () => 'test("does t1", () => {\n  notImplemented();\n});\n' });
  assert.deepEqual(put, { files: {}, restored: [] });
});

test("a reopened test that is a stub goes back to its RED, and one with a real body to its GREEN", () => {
  assert.deepEqual(recheckRoutes({ failing: ["t1", "t2", "t3"], isStub: (id) => id === "t2" }), { reopen: ["t1", "t3"], rebuild: ["t2"] });
});

const ledger = (perTest, keys = []) => ({ tests: { perTest }, checkpoints: keys.map((key) => ({ key, committed: true })) });

test("a refused GREEN try's doubt is settled once its test is finished by a later step", () => {
  const pbKey = "code-tdd.implement-code.t1.r1.a2";
  assert.equal(cycleDoubtSettled(pbKey, ledger({ t1: finished }, ["code-tdd.implement-tests.t1.r2.a2", "code-tdd.implement-code.t1.r3.a2"])), true);
});

test("a doubt from the step that finished the test stands: it was said and kept", () => {
  const pbKey = "code-tdd.implement-code.t1.r3.a2";
  assert.equal(cycleDoubtSettled(pbKey, ledger({ t1: finished }, [pbKey])), false);
});

test("a refused try's doubt stands while its test is not finished", () => {
  assert.equal(cycleDoubtSettled("code-tdd.implement-code.t1.r1.a2", ledger({ t1: { red: done } })), false);
});

test("a refused try's doubt stands when no other step of its test was kept, even with the test closed", () => {
  assert.equal(cycleDoubtSettled("code-tdd.implement-code.t1.r1.a2", ledger({ t1: { covered: done } })), false);
  assert.equal(cycleDoubtSettled("code-tdd.implement-code.t1.r1.a2", ledger({ t1: finished }, ["code-tdd.implement-code.t1.r1.a1"])), false, "a step kept in an earlier attempt came before the try");
});

test("a RED try's doubt is settled the same way once its test is finished", () => {
  assert.equal(cycleDoubtSettled("code-tdd.implement-tests.t1.r1.a2", ledger({ t1: { covered: done } }, ["code-tdd.implement-tests.t1.r2.a2"])), true);
});

test("a doubt of any other step, or with no test, is not a cycle doubt", () => {
  assert.equal(cycleDoubtSettled("code-tdd.create-test-placeholders.-.r1.a2", ledger({})), false);
  assert.equal(cycleDoubtSettled("code-safety-net.lens.t1.r1.a1", ledger({ t1: finished })), false);
});

// The gate's open doubts read the same rule: the refused GREEN tries' doubts of a test a later step finished never reach a
// human, and the finishing step's own doubt does. No git: a run folder and a ledger.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { openDoubts } from "../../shared-node/gates.mjs";
import { loadStages } from "../../shared-node/stages.mjs";

test("the gate's open doubts leave out a refused try's doubt once its test is finished, and keep the finishing step's", (t) => {
  const root = mkdtempSync(join(tmpdir(), "pb-build-pass-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, ".pairingbuddy", "run", "task", "artifacts");
  mkdirSync(dir, { recursive: true });
  const write = (key, ambiguity) => writeFileSync(join(dir, `${key}.json`), JSON.stringify({ pb_key: key, ambiguity, commit_subject: "x", files_changed: [] }));
  write("code-tdd.implement-code.t1.r1.a2", "send this test back: it sets up the wrong worktree");
  write("code-tdd.implement-code.t1.r3.a2", "kept the older helper as it was");
  write("code-tdd.implement-code.t2.r1.a2", "send this test back too");
  const ledger = {
    taskType: "bug_fix",
    gates: {},
    stages: [],
    stage: { name: "code-safety-net", status: "active", attempt: 1 },
    tests: { perTest: { t1: finished, t2: { red: done } } },
    checkpoints: [{ key: "code-tdd.implement-tests.t1.r2.a2", committed: true }, { key: "code-tdd.implement-code.t1.r3.a2", committed: true }],
  };

  const doubts = openDoubts(loadStages(fileURLToPath(new URL("../..", import.meta.url))), ledger, root).map(({ file }) => file);

  assert.deepEqual(doubts, ["code-tdd.implement-code.t1.r3.a2.json", "code-tdd.implement-code.t2.r1.a2.json"]);
});
