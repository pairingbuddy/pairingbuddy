// pb keeps what each runner call printed, so a stage reads pb's own words, never the runner's copy of them.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { OPENING, appendCallResult, judgingCommands, openingKey, printedDoc, readCallResults, runnerReturn, splitCall, withoutCall } from "../../shared-node/call-results.mjs";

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

// Live T8a safety net, 2026-12-12: pb said "still running" for the fix's checkpoint, the runner ran the same words again
// as told, and pb said "still running" once more. That is one command, not two: counted as two, the stage resumed past
// the end of its one-command list, ran an empty call and took it for a step with nothing usable.
test("a command the runner ran again after pb said still running counts once, as its last answer", () => {
  const STILL = "pb: still running: pb checkpoint --step fix --from k (job 0123456789abcdef). Nothing was lost: run the same command again to wait for it.\n";
  const words = ["checkpoint", "--step", "fix", "--from", "k"];
  const twice = [{ words, exitCode: 75, output: STILL, doc: null }, { words, exitCode: 75, output: STILL, doc: null }];
  const back = runnerReturn({ pb_key: KEY, cli_exit_code: 0 }, twice);
  assert.equal(back.pb_ran, 1, "one command answered so far");
  assert.deepEqual(back.pb_docs, [null]);
  assert.equal(back.cli_exit_code, 75);

  const collected = [...twice, { words, exitCode: 0, output: '{"ok":true,"committed":true}\n', doc: { ok: true, committed: true } }, { words: ["pr", "lint"], exitCode: 0, output: '{"ok":true}\n', doc: { ok: true } }];
  const done = runnerReturn({ pb_key: KEY, cli_exit_code: 0 }, collected);
  assert.equal(done.pb_ran, 2, "the collected command and the next one");
  assert.deepEqual(done.pb_docs, [{ ok: true, committed: true }, { ok: true }]);
  // The same words run again after a real answer are a second command: only a still-running answer folds.
  const again = runnerReturn({ pb_key: KEY, cli_exit_code: 0 }, [{ words: ["snapshot"], exitCode: 0, output: "{}\n", doc: {} }, { words: ["snapshot"], exitCode: 0, output: "{}\n", doc: {} }]);
  assert.equal(again.pb_ran, 2);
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

// The step that judges an agent's return runs as the agent returns it, in pb's hook, so no runner agent is spawned for it:
// the commands are the ones the stage would hand a runner, read from the return's key alone.
test("a build agent's return names the checkpoint that judges it", () => {
  assert.deepEqual(judgingCommands("code-tdd.create-test-placeholders.-.r1.a1"), ["checkpoint --step placeholders --from code-tdd.create-test-placeholders.-.r1.a1"]);
  assert.deepEqual(judgingCommands("code-tdd.implement-tests.t1.r2.a1"), ["checkpoint --step red --from code-tdd.implement-tests.t1.r2.a1"]);
  assert.deepEqual(judgingCommands("code-tdd.implement-code.t1.r1.a3"), ["checkpoint --step green --from code-tdd.implement-code.t1.r1.a3"]);
  assert.deepEqual(judgingCommands("code-tdd.implement-tests.-.r1.a1"), ["checkpoint --step mend --from code-tdd.implement-tests.-.r1.a1"]);
  assert.deepEqual(judgingCommands("code-tdd.implement-code.-.r1.a1"), ["checkpoint --step mend --from code-tdd.implement-code.-.r1.a1"]);
  assert.deepEqual(judgingCommands("code-refactor-apply.refactor-tests.s2.r1.a1"), ["checkpoint --step refactor-step --from code-refactor-apply.refactor-tests.s2.r1.a1"]);
});

// Every command a stage runs after an agent rides on that agent's return: no runner agent is spawned to run it.
test("the commands after an agent ride on its return", () => {
  assert.deepEqual(judgingCommands("code-safety-net.fix.g1.r2.a1"), ["checkpoint --step fix --from code-safety-net.fix.g1.r2.a1"], "a fix that commits is judged as it returns");
  assert.deepEqual(judgingCommands("intake.fix.g1.r2.a1"), [], "a redraft is judged by its course check");
  assert.deepEqual(judgingCommands("intake.classify-task.-.r1.a1"), ["snapshot"]);
  assert.deepEqual(judgingCommands("code-scenarios.enumerate-scenarios-and-test-cases.-.r2.a1"), ["snapshot"]);
  assert.deepEqual(judgingCommands("pr-draft.draft-pull-request.-.r1.a1"), ["snapshot", "pr lint"]);
  assert.deepEqual(judgingCommands("pr-draft.fix.g1.r2.a1"), ["pr lint"]);
  assert.deepEqual(judgingCommands("code-safety-net.update-documentation.-.r1.a2"), ["checkpoint --step docs --from code-safety-net.update-documentation.-.r1.a2", "test --full", "stage finish"]);
  assert.deepEqual(judgingCommands("code-tdd.verify-test-coverage.-.r1.a1", { gaps: [] }), ["stage finish"], "no gap: the build finishes");
  assert.deepEqual(judgingCommands("code-tdd.verify-test-coverage.-.r1.a1", { gaps: [{ test_case_id: "c" }] }), [], "a gap goes back to the placeholders");
  const fullEnv = { test_case_id: "c", full_env_test: { test_file: "tests/a.db.test.mjs", test_function: "x", final_check: "db" } };
  assert.deepEqual(judgingCommands("code-tdd.verify-test-coverage.-.r1.a1", { gaps: [fullEnv] }), ["stage finish"], "a gap a full-env test covers is the task end's, so the build finishes");
});

// A fix its check did not find better is undone as the check returns; a missed finding of several is the stage's to judge.
test("a course check that does not keep its fix rolls the fix back", () => {
  assert.deepEqual(judgingCommands("code-safety-net.course-checker.g1.r2.a1", { verdict: "wrong-direction", mistake: "new-defect" }), ["rollback --from code-safety-net.fix.g1.r2.a1"]);
  assert.deepEqual(judgingCommands("intake.course-checker.g1.r2.a1", { verdict: "broke-something", mistake: "x" }), ["rollback --artifact --from intake.fix.g1.r2.a1"]);
  assert.deepEqual(judgingCommands("code-safety-net.course-checker.g1.r2.a1", { verdict: "better", mistake: "none" }), []);
  assert.deepEqual(judgingCommands("code-safety-net.course-checker.g1.r2.a1", { verdict: "wrong-direction", mistake: "missed-finding" }), []);
  assert.deepEqual(judgingCommands("code-safety-net.course-checker.g1.r2.a1", {}), [], "no verdict, nothing undone");
});

test("a stage's opening commands ride on its first call", () => {
  assert.deepEqual(OPENING, { intake: ["test --baseline"], "code-tdd": ["tdd state"], "code-safety-net": ["test --full", "snapshot"] });
});

// Live: a safety net that stopped red was run again three times, and each attempt read attempt 1's suite and snapshot,
// since the call that reads the args always has attempt 1 in its key: no attempt after the first ran the suite.
test("a stage's opening commands are kept under the attempt pb runs, so a later attempt runs them again", () => {
  assert.equal(openingKey("code-safety-net.runner.args.r1.a1", 1), "code-safety-net.runner.args.r1.a1");
  assert.equal(openingKey("code-safety-net.runner.args.r1.a1", 4), "code-safety-net.runner.args.r1.a4");
  assert.equal(openingKey("intake.runner.args.r1.a1", 2), "intake.runner.args.r1.a2");
  assert.equal(openingKey("code-tdd.runner.args.r1.a1", undefined), "code-tdd.runner.args.r1.a1", "no attempt on record: the key as asked");
});

test("a return no rule names, or a key that is no key, names no command", () => {
  for (const key of ["code-tdd.runner.t1.r1.a1", "code-safety-net.lens.tests.r1.a1", "code-scenarios.refuter.scope-1.r1.a1", "not a key", undefined]) {
    assert.deepEqual(judgingCommands(key), [], String(key));
  }
});
