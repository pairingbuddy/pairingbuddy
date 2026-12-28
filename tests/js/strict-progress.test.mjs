// Scenario: a change is kept when it makes things strictly better (ARCHITECTURE.md, Progress rule 6). Live: a unit's suite
// was red only on two independent type errors in two files; each safety-net fix mended one, but each was judged alone
// against the repo-wide type check, which stayed red on the other error, so every fix was rolled back, forever. Now the
// failures before and after a change are compared per check, and per named test or reported error where the output names
// them: the change is kept when that set shrinks and nothing new fails. Green stays the goal.
import { test } from "node:test";
import assert from "node:assert/strict";

import { failingItems, strictlyBetter } from "../../shared-node/strict-progress.mjs";
import { diagnosticOf } from "../../shared-node/failure-signature.mjs";
import { failureScanner } from "../../shared-node/test-run.mjs";

const lint = (errors, extra = {}) => ({ runner: "lint", argv: ["tsc", "--noEmit"], exitCode: errors.length === 0 ? 0 : 2, timedOut: false, excerpt: errors.join("\n"), ...(errors.length === 0 ? {} : { errors }), ...extra });
const tests = (failures, argv = ["node", "--test"]) => ({ runner: "node", argv, exitCode: failures.length === 0 ? 0 : 1, timedOut: false, excerpt: "", ...(failures.length === 0 ? {} : { failures }) });
const record = (runs, extra = {}) => ({ passed: runs.every((run) => run.exitCode === 0), runs, ...extra });
const A = "src/a.ts: error TS2322: Type 'string' is not assignable to type 'never'.";
const B = "src/b.ts: error TS2345: Argument of type 'number | undefined' is not assignable.";
const C = "src/c.ts: error TS2304: Cannot find name 'x'.";

test("a diagnostic is an output line that names a place in a file, kept without its line and column, which move with any edit", () => {
  assert.equal(diagnosticOf("src/a.ts(193,18): error TS2322: Type 'string' is not assignable to type 'never'."), diagnosticOf("src/a.ts(12,3): error TS2322: Type 'string' is not assignable to type 'never'."));
  assert.equal(diagnosticOf("pkg typecheck: src/a.ts(193,18): error TS2322: bad"), "pkg typecheck: src/a.ts: error TS2322: bad");
  assert.equal(diagnosticOf("app/models.py:12: error: Incompatible return value"), "app/models.py: error: Incompatible return value");
  assert.equal(diagnosticOf("src/lib.rs:4:7: E501 line too long"), "src/lib.rs: E501 line too long");
  assert.equal(diagnosticOf("Found 2 errors in 2 files."), null, "a summary names no place");
  assert.equal(diagnosticOf("   at run (node:internal/main:12:3)"), null, "a stack frame is no diagnostic");
});

test("the failure scanner keeps every diagnostic of the whole output, not only the tail", () => {
  const scanner = failureScanner();
  scanner.add(Buffer.from(`src/a.ts(1,2): error TS1: a\n${"noise\n".repeat(5000)}src/b.ts(3,4): error TS2: b\n`));
  scanner.lines();
  assert.deepEqual(scanner.diagnostics(), ["src/a.ts: error TS1: a", "src/b.ts: error TS2: b"]);
});

test("the finest grain the output allows: named tests, else reported errors, else the check as it failed", () => {
  const items = failingItems(record([lint([A, B]), tests(["✖ adds two numbers"]), { runner: "lint", argv: ["fmt", "--check"], exitCode: 1, timedOut: false, excerpt: "3 files would be reformatted" }]));
  assert.deepEqual(items.map(({ key, items: found }) => [key, found.length]), [["lint tsc --noEmit", 2], ["node", 1], ["lint fmt --check", 1]]);
  assert.deepEqual(failingItems(record([lint([])])), [], "a passing run fails nothing");
});

test("a failure the task's baseline excused counts neither way", () => {
  const items = failingItems(record([tests(["✖ old flaky test", "✖ adds two numbers"])], { preexisting: [{ runner: "node", failures: ["✖ old flaky test"], broken: false }] }));
  assert.deepEqual(items[0].items, ["✖ adds two numbers"]);
});

test("two independent errors: a fix that mends one is strictly better, though the check stays red", () => {
  const verdict = strictlyBetter(record([lint([A, B])]), record([lint([B])]));
  assert.equal(verdict.better, true);
  assert.deepEqual(verdict.gone, [A]);
  assert.deepEqual(verdict.added, []);
});

test("a change that fixes one error but adds another is not better, nor is one that changes nothing", () => {
  assert.equal(strictlyBetter(record([lint([A, B])]), record([lint([B, C])])).better, false);
  assert.deepEqual(strictlyBetter(record([lint([A, B])]), record([lint([B, C])])).added, [C]);
  assert.equal(strictlyBetter(record([lint([A, B])]), record([lint([A, B])])).better, false);
});

test("a check that names nothing is compared as it failed: the same way is no change, another way is new", () => {
  const fmt = (excerpt, exitCode = 1) => ({ runner: "lint", argv: ["fmt", "--check"], exitCode, timedOut: false, excerpt });
  assert.equal(strictlyBetter(record([fmt("2 files would be reformatted"), lint([A, B])]), record([fmt("2 files would be reformatted"), lint([B])])).better, true);
  assert.equal(strictlyBetter(record([fmt("2 files would be reformatted"), lint([A, B])]), record([fmt("cannot parse src/x.ts"), lint([B])])).better, false);
  assert.equal(strictlyBetter(record([fmt("2 files would be reformatted")]), record([fmt("", 0)])).better, true, "green is better");
});

test("a narrower run proves nothing gone, but what it names failing must have failed before", () => {
  const before = record([tests(["✖ a one", "✖ b one"]), lint([A, B])]);
  const narrow = (failures, errors) => record([tests(failures, ["node", "--test", "tests/a.test.mjs"]), lint(errors)]);
  assert.equal(strictlyBetter(before, narrow([], [A, B])).better, false, "the narrow run's tests passing proves no test of the wider run gone");
  assert.equal(strictlyBetter(before, narrow(["✖ b one"], [B])).better, true, "an old failure still failing is no new one");
  assert.equal(strictlyBetter(before, narrow(["✖ a two"], [B])).better, false, "a test failing that did not fail before is new");
});

test("with nothing known before, only green is better", () => {
  assert.equal(strictlyBetter(null, record([lint([B])])).better, false);
  assert.equal(strictlyBetter(null, record([lint([])])).better, true);
});

// One helper: every checkpoint that keeps or rolls back an agent's change (a fix, a refactoring step, a config step through
// requirePassingTests; the docs step through requireFullSuite; a mend) asks keptChange, never suiteGreen on its own.
test("every step that keeps or rolls back a change asks the one helper", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("../../cli/pb.mjs", import.meta.url), "utf8");
  for (const name of ["async function requirePassingTests", "async function requireFullSuite", "async function mendCheckpoint"]) {
    const body = source.slice(source.indexOf(name), source.indexOf("\n}\n", source.indexOf(name)));
    assert.match(body, /keptChange\(/, name);
    assert.doesNotMatch(body, /if \(!suiteGreen\(record\)\)/, `${name} judges no change by green alone`);
  }
});
