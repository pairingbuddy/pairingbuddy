// pb keeps what each runner call printed, so a stage reads pb's own words, never the runner's copy of them.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { appendCallResult, printedDoc, readCallResults, runnerReturn, splitCall, withoutCall } from "../../shared-node/call-results.mjs";

const KEY = "code-tdd.runner.t1.r1.a1";

const runRoot = () => {
  const root = mkdtempSync(join(tmpdir(), "call-results-"));
  mkdirSync(join(root, ".pairingbuddy", "run", "task"), { recursive: true });
  return root;
};

test("a trailing --call names the call and leaves the verb's own words", () => {
  assert.deepEqual(splitCall(["test", "--full", "--call", KEY]), { key: KEY, words: ["test", "--full"] });
  assert.deepEqual(splitCall(["test", "--full"]), { key: null, words: ["test", "--full"] });
  // A key with shell syntax in it is no call: the words stay as typed, and the verb refuses them.
  assert.deepEqual(splitCall(["tdd", "state", "--call", "a;b"]), { key: null, words: ["tdd", "state", "--call", "a;b"] });
});

test("a command line without its call suffix is the line the gate knows", () => {
  assert.equal(withoutCall(`node /p/cli/pb.mjs tdd state --call ${KEY}`), "node /p/cli/pb.mjs tdd state");
  assert.equal(withoutCall("node /p/cli/pb.mjs tdd state"), "node /p/cli/pb.mjs tdd state");
});

test("the document a call printed is its last JSON line; a refusal or plain text prints none", () => {
  assert.deepEqual(printedDoc('{"ok":true,"paths":["a"]}\n'), { ok: true, paths: ["a"] });
  assert.deepEqual(printedDoc('note\n{"ok":true}\n'), { ok: true });
  assert.equal(printedDoc(""), null);
  assert.equal(printedDoc("pb verbs (pb <verb> --help shows one):\n"), null);
  assert.equal(printedDoc("[1,2]\n"), null);
});

test("calls under one key are kept in the order they ran", () => {
  const root = runRoot();
  appendCallResult(root, KEY, { words: ["test", "--full"], exitCode: 0, output: '{"ok":true,"passed":false}\n' });
  appendCallResult(root, KEY, { words: ["snapshot"], exitCode: 0, output: '{"ok":true,"paths":[],"suiteRed":true}\n' });
  const kept = readCallResults(root, KEY);
  assert.deepEqual(kept.map((r) => r.words), [["test", "--full"], ["snapshot"]]);
  assert.deepEqual(kept[1].doc, { ok: true, paths: [], suiteRed: true });
  assert.deepEqual(readCallResults(root, "code-tdd.runner.t2.r1.a1"), []);
});

test("the runner's return carries pb's records, whatever the runner wrote", () => {
  const records = [
    { words: ["test", "--full"], exitCode: 0, output: '{"ok":true}\n', doc: { ok: true } },
    { words: ["snapshot"], exitCode: 0, output: '{"ok":true,"paths":["a"],"suiteRed":true}\n', doc: { ok: true, paths: ["a"], suiteRed: true } },
  ];
  const garbled = { pb_key: KEY, cli_exit_code: 0, cli_output: '{"ok":true,"paths":["a"]}  all good!', pb_ran: 9, pb_docs: ["x"] };
  assert.deepEqual(runnerReturn(garbled, records), {
    pb_key: KEY,
    cli_exit_code: 0,
    cli_output: '{"ok":true}\n{"ok":true,"paths":["a"],"suiteRed":true}\n',
    pb_ran: 2,
    pb_docs: [{ ok: true }, { ok: true, paths: ["a"], suiteRed: true }],
  });
});

test("a runner that ran no pb command returns that pb never answered, not its own words", () => {
  assert.deepEqual(runnerReturn({ pb_key: KEY, cli_exit_code: 0, cli_output: '{"ok":true,"finished":true}' }, []), {
    pb_key: KEY,
    cli_exit_code: -1,
    cli_output: "",
    pb_ran: 0,
    pb_docs: [],
  });
});

// A runner's return already holds pb's record (the tap keeps it as the call's artifact), so a kept run does not copy the
// records a second time.
test("a kept run leaves the call records behind", async () => {
  const { existsSync, writeFileSync } = await import("node:fs");
  const { keepRun } = await import("../../shared-node/unit-files.mjs");
  const root = runRoot();
  const runDir = join(root, ".pairingbuddy", "run");
  writeFileSync(join(runDir, "task", "ledger.json"), JSON.stringify({ runId: "run-1" }));
  appendCallResult(root, KEY, { words: ["tdd", "state"], exitCode: 0, output: "{}\n" });

  keepRun(runDir);

  const kept = join(root, ".pairingbuddy", "reports", "runs", "run-1");
  assert.ok(existsSync(join(kept, "ledger.json")), "the run is kept");
  assert.equal(existsSync(join(kept, "results")), false, "its call records are not");
});
