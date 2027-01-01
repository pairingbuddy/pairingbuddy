// A placeholder test is never an implemented one, whatever a run made of it: pb reads the test's own lines and refuses one
// that is still the placeholder body create-test-placeholders writes, a todo or skip, an empty body, or an assertion that
// is always true. A test skipped for a missing environment names exactly what it lacks (env-guard.mjs), so pb can say so on
// its first try rather than retry it. Pure: text in, words out.
import { test } from "node:test";
import assert from "node:assert/strict";

import { placeholderReason } from "../../shared-node/placeholder-test.mjs";
import { envBlocker, lacksStill, missingPrograms, programBlocker, skipGuardVars } from "../../shared-node/env-guard.mjs";

const js = (body, header = 'it("stores it", () => {') => `import { describe, expect, it } from "vitest";\n\ndescribe("store", () => {\n  ${header}\n${body.map((line) => `    ${line}`).join("\n")}\n  });\n\n  it("other", () => {\n    expect(read()).toBe(2);\n  });\n});\n`;
const py = (body, decorators = []) => `import pytest\n\n${decorators.join("\n")}${decorators.length > 0 ? "\n" : ""}def test_stores_it():\n${body.map((line) => `    ${line}`).join("\n")}\n\n\ndef test_other():\n    assert read() == 2\n`;

test("the placeholder body create-test-placeholders writes is a placeholder, in each language's form", () => {
  for (const [text, name] of [
    [js(['throw new Error("not implemented");']), "stores it"],
    [js(["throw new Error('Not implemented yet');"]), "stores it"],
    [py(["raise NotImplementedError"]), "test_stores_it"],
    [py(['pytest.fail("not implemented")']), "test_stores_it"],
    [py(['assert False, "not implemented"']), "test_stores_it"],
  ]) {
    assert.match(placeholderReason(text, name), /still the placeholder/, text);
  }
});

test("a todo or skipped test is a placeholder: it runs nothing", () => {
  const todo = 'import { it } from "vitest";\n\nit.todo("stores it");\n\nit("other", () => {\n  expect(read()).toBe(2);\n});\n';
  assert.match(placeholderReason(todo, "stores it"), /todo/);
  assert.match(placeholderReason(js(["expect(read()).toBe(1);"], 'it.skip("stores it", () => {'), "stores it"), /skip/);
  assert.match(placeholderReason(py(["assert read() == 1"], ['@pytest.mark.skip(reason="later")']), "test_stores_it"), /skip/);
  assert.match(placeholderReason(py(['pytest.skip("later")']), "test_stores_it"), /skip/);
});

test("an empty body, or one whose only assertions are always true, asserts nothing", () => {
  assert.match(placeholderReason(js(["// to do"]), "stores it"), /asserts nothing/);
  assert.match(placeholderReason(js(["expect(true).toBe(true);"]), "stores it"), /asserts nothing/);
  assert.match(placeholderReason(js(["expect(1).toEqual(1);", "expect(true).toBeTruthy();"]), "stores it"), /asserts nothing/);
  assert.match(placeholderReason(py(["pass"]), "test_stores_it"), /asserts nothing/);
  assert.match(placeholderReason(py(["assert True"]), "test_stores_it"), /asserts nothing/);
  assert.match(placeholderReason('it("stores it", () => {});\n', "stores it"), /asserts nothing/);
});

test("a real test is no placeholder, even one that asserts through a helper or checks a thrown not-implemented", () => {
  assert.equal(placeholderReason(js(["const stored = store(doc);", "expect(stored.sha256).toBe(row.sha256);"]), "stores it"), null);
  assert.equal(placeholderReason(js(["await checkStored(doc);"]), "stores it"), null);
  assert.equal(placeholderReason(js(['expect(() => legacy()).toThrow("not implemented");']), "stores it"), null);
  assert.equal(placeholderReason(py(["assert store(doc).sha256 == row.sha256"]), "test_stores_it"), null);
});

test("a test the file does not declare, or text pb cannot read as tests, says nothing", () => {
  assert.equal(placeholderReason("placeholder\n", "t1"), null);
  assert.equal(placeholderReason(js(['throw new Error("not implemented");']), "missing"), null);
  assert.equal(placeholderReason(null, "t1"), null);
});

test("the variables a skip guard reads are named, in vitest's and pytest's forms", () => {
  assert.deepEqual(skipGuardVars('describe.skipIf(!process.env.NEEDS_SERVICE)("store", () => {});\n'), ["NEEDS_SERVICE"]);
  assert.deepEqual(skipGuardVars('it.runIf(process.env["DB_URL"] && process.env.S3_URL)("x", () => {});\n'), ["DB_URL", "S3_URL"]);
  assert.deepEqual(skipGuardVars('const live = process.env.LIVE_DB === "1";\ndescribe.skipIf(!live)("db", () => {});\n'), ["LIVE_DB"]);
  assert.deepEqual(skipGuardVars('@pytest.mark.skipif(not os.environ.get("PG_URL"), reason="needs pg")\ndef test_x():\n    pass\n'), ["PG_URL"]);
  assert.deepEqual(skipGuardVars('def test_x():\n    if os.getenv("PG_URL") is None:\n        pytest.skip("needs pg")\n'), ["PG_URL"]);
  assert.deepEqual(skipGuardVars('it("x", () => {\n  expect(process.env.HOME).toBeDefined();\n});\n'), []);
});

test("a skipped test whose guard reads a variable no full_env gives is blocked, naming the variable and the runner's config", () => {
  const blocked = envBlocker({ vars: ["NEEDS_SERVICE"], fullEnv: undefined, runner: "backend" });
  assert.deepEqual(blocked.missing, ["NEEDS_SERVICE"]);
  assert.match(blocked.why, /skips it unless NEEDS_SERVICE is set/);
  assert.match(blocked.how, /runners\.backend\.full_env/);
  assert.match(blocked.how, /runners\.backend\.full_setup_commands/);
});

test("a skipped test still skipped under a full_env that gives its variables is blocked on what is not running", () => {
  const blocked = envBlocker({ vars: ["NEEDS_SERVICE"], fullEnv: { NEEDS_SERVICE: "1" }, runner: "backend", setupError: "the setup command docker compose up failed (exit 1): no daemon" });
  assert.deepEqual(blocked.missing, []);
  assert.match(blocked.why, /still skipped under its runner's full_env/);
  assert.match(blocked.why, /no daemon/);
});

test("a skip pb cannot trace to a variable or a failed setup is no blocker: the step's tries go on as before", () => {
  assert.equal(envBlocker({ vars: [], fullEnv: undefined, runner: "backend" }), null);
});

// A missing program is the OS's not-found error of a spawn, in the runner's own output, that the machine agrees with.
const none = () => false;
test("a program a failed run could not start is named, in Node's, Python's and a shell's words, while the machine lacks it", () => {
  assert.deepEqual(missingPrograms("Error: spawnSync widgetctl ENOENT\n    at Object.spawnSync (node:internal)", none), ["widgetctl"]);
  assert.deepEqual(missingPrograms("Error: spawn orders-cli ENOENT\nError: spawn orders-cli ENOENT", none), ["orders-cli"]);
  assert.deepEqual(missingPrograms("E   FileNotFoundError: [Errno 2] No such file or directory: 'widgetctl'", none), ["widgetctl"]);
  assert.deepEqual(missingPrograms("/bin/sh: widgetctl: command not found", none), ["widgetctl"]);
  assert.deepEqual(missingPrograms("Error: spawnSync widgetctl ENOENT", (name) => name === "widgetctl"), [], "the machine has it");
});

test("a file a test could not open, or an assertion's words, is no missing program", () => {
  assert.deepEqual(missingPrograms("Error: ENOENT: no such file or directory, open 'orders.json'", none), []);
  assert.deepEqual(missingPrograms("FileNotFoundError: [Errno 2] No such file or directory: 'data/orders.json'", none), []);
  assert.deepEqual(missingPrograms("AssertionError: widget: not found", none), []);
});

test("a blocker on programs stands until the machine has them all, and one on variables is never lifted by the machine", () => {
  const blocked = programBlocker(["widgetctl", "orders-cli"]);
  assert.match(blocked.why, /widgetctl and orders-cli, which this machine does not have/);
  assert.equal(programBlocker([]), null, "no program missing, no blocker");
  assert.equal(lacksStill(blocked, (name) => name === "widgetctl"), true);
  assert.equal(lacksStill(blocked, () => true), false);
  assert.equal(lacksStill(envBlocker({ vars: ["NEEDS_SERVICE"], fullEnv: undefined, runner: "backend" }), () => true), true);
});
