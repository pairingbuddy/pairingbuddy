// A failing full suite never passes a task end or a publish. Live, 2026-12-17: Mend 5 of PR 159 ran its full suite at
// the safety net, pytest and node --test exited 1, and the record said passed: true, so G:task-end passed. Its baseline
// was recorded by an older pb, with no green-before check, on a tree past two base merges; today's pb read the missing
// stamp as "not strict" and excused every failure. The family: every path that judges a full run (the safety net, a
// step at the edge, a mend's red suite, a reused run on the same tree) excuses a failure only when the exact same test
// failed on a baseline pb checked for a green point before, with no merge since; and every path that reads a recorded
// suite reads it through one check (suiteGreen), which never trusts passed over a failing run it does not excuse.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

import { baselineFailures, excusedByBaseline, judgedRecord, suiteGreen, suiteRed, testsOnly } from "../../shared-node/baseline.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

const node = (failures, exitCode = 1) => ({ runner: "node", argv: [], exitCode, timedOut: false, failures });
const pytest = (nested) => ({ runner: "pytest", argv: [], exitCode: 1, timedOut: false, failures: ["FAILED tests/test_js_suite.py::test_listed_js_files_pass"], nested });
const raw = (runs) => ({ passed: false, runs });
const SAME_BASE = { mergedSince: false };

test("a baseline with no green-before check (an older pb's) excuses nothing: Mend 5's suite does not pass", () => {
  const failing = node(["✖ test-run-cwd-is-worktree", "✖ legacy-unit-test-runs-in-root"]);
  const legacy = { runs: [failing], head: "b047875" };

  assert.equal(judgedRecord(raw([failing]), legacy, SAME_BASE).passed, false);
  assert.equal(excusedByBaseline(failing, legacy, SAME_BASE), false);
  assert.deepEqual(baselineFailures(legacy, SAME_BASE), []);
});

test("a checked baseline excuses the same failing test only on the same base, with no merge since", () => {
  const failing = node(["✖ plan store"]);
  const checked = { runs: [failing], head: "b", greenBefore: null };

  assert.equal(judgedRecord(raw([failing]), checked, SAME_BASE).passed, true);
  assert.equal(judgedRecord(raw([failing]), checked, { mergedSince: true }).passed, false, "a merge since: the merge's or the task's");
  assert.equal(judgedRecord(raw([failing]), checked).passed, false, "facts not given: nothing is excused");
  assert.equal(judgedRecord(raw([node(["✖ plan store", "✖ new one"])]), checked, SAME_BASE).passed, false, "a new failing test counts");
});

test("a runner that wraps another (pytest running the JS suite) is excused only when the same inner tests failed", () => {
  const before = pytest(["not ok 3 - plan store"]);
  const checked = { runs: [before], head: "b", greenBefore: null };

  assert.equal(judgedRecord(raw([pytest(["not ok 3 - plan store"])]), checked, SAME_BASE).passed, true);
  assert.equal(judgedRecord(raw([pytest(["not ok 3 - plan store", "not ok 6 - test-run-cwd-is-worktree"])]), checked, SAME_BASE).passed, false);
});

test("a task's full suite never excuses a red lint, format or type check, only the tests the baseline had failing", () => {
  const lint = { runner: "lint", argv: ["eslint", "."], exitCode: 1, timedOut: false, failures: [] };
  const failing = node(["✖ plan store"]);
  const checked = { runs: [failing, lint], head: "b", greenBefore: null };

  assert.equal(judgedRecord(raw([failing, lint]), checked, SAME_BASE).passed, true, "a step still judges by the whole baseline");
  assert.equal(judgedRecord(raw([failing, lint]), testsOnly(checked), SAME_BASE).passed, false);
  assert.equal(judgedRecord(raw([failing]), testsOnly(checked), SAME_BASE).passed, true);
  assert.equal(testsOnly(undefined), undefined);
});

test("suiteGreen: a recorded suite is green only when every failing run in it is one it excused", () => {
  const failing = node(["✖ plan store"]);
  const excused = [{ runner: "node", failures: ["✖ plan store"], broken: false }];

  assert.equal(suiteGreen({ passed: true, runs: [failing] }), false, "passed: true over an exit 1 it never excused");
  assert.equal(suiteGreen({ passed: true, runs: [failing], preexisting: excused }), true);
  assert.equal(suiteGreen({ passed: true, runs: [node(["✖ plan store", "✖ other"])], preexisting: excused }), false);
  assert.equal(suiteGreen({ passed: true, runs: [{ ...failing, failures: [], exitCode: 0 }] }), true);
  assert.equal(suiteGreen({ passed: true, runs: [{ ...node([], 0), timedOut: true }] }), false, "a run past its limit failed");
  assert.equal(suiteGreen({ passed: false, runs: [] }), false);
  assert.equal(suiteGreen({ passed: true, head: "a" }), true, "a unit's summary of a suite judged green when it was written");
  assert.equal(suiteGreen(undefined), false);
  assert.equal(suiteRed(undefined), false, "no suite is not a red one");
  assert.equal(suiteRed({ passed: true, runs: [failing] }), true);
});

// A test that fails because it starts a program this machine lacks fails for the machine, not the code: the full suite asks
// the same question RED and GREEN ask (env-guard.mjs missingPrograms), so such failures never make it red, and they count
// again once the program is on PATH. A runner that could not start names no failing test, and stays red.
test("a run whose failing tests fail on a program not on PATH is the machine's, until the program is on PATH", () => {
  const blocked = { ...node(["✖ widget exports orders"]), excerpt: "✖ widget exports orders\nError: spawnSync widgetctl ENOENT" };
  const lacking = { mergedSince: true, found: () => false };

  const judged = judgedRecord(raw([blocked]), null, lacking);
  assert.equal(suiteGreen(judged), true, "no baseline needed: the failure is the machine's");
  assert.deepEqual(judged.preexisting, [{ runner: "node", failures: ["✖ widget exports orders"], broken: false }]);
  assert.equal(suiteGreen(judgedRecord(raw([blocked]), null, { ...lacking, found: (name) => name === "widgetctl" })), false, "installed: it counts again");
  assert.equal(suiteGreen(judgedRecord(raw([blocked]), null, { mergedSince: true })), false, "no machine given: nothing is the machine's");
  assert.equal(suiteGreen(judgedRecord(raw([{ ...blocked, failures: [] }]), null, lacking)), false, "a runner that could not start names no test");
  assert.equal(suiteGreen(judgedRecord(raw([{ ...blocked, excerpt: "✖ widget exports orders\nAssertionError: 2 !== 3" }]), null, lacking)), false, "a code failure counts");
});

// Every module that reads a recorded suite's verdict reads it through suiteGreen or suiteRed (baseline.mjs), never its
// passed field: a reader around the check is how a failing suite passes.
test("no path reads a suite result around suiteGreen", () => {
  const files = [join("cli", "pb.mjs"), ...readdirSync(join(ROOT, "shared-node")).filter((name) => name.endsWith(".mjs") && name !== "baseline.mjs").map((name) => join("shared-node", name))];
  const reader = /\b(?:full|fullSuite|rebaseSuite|suite|baseline|known|record|checkpoint)\??\.passed\b/;
  const around = files.flatMap((file) =>
    readFileSync(join(ROOT, file), "utf8")
      .split("\n")
      .map((line, index) => ({ file, line: index + 1, text: line }))
      .filter(({ text }) => !text.trim().startsWith("//") && reader.test(text)),
  );
  assert.deepEqual(around.map(({ file, line, text }) => `${file}:${line}: ${text.trim().slice(0, 120)}`), []);
});
