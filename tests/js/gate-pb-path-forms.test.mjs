// The gate auto-allows a pb command worded with either of two paths: the running pb's own (pbCommand, how a stage words
// it) and CLAUDE_PLUGIN_ROOT's, which can name another copy of pb. Any third path is refused as before.
import "./isolated-tmpdir.mjs";
import { OTHER_PLUGIN_ROOT } from "./other-plugin-root.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { checkCall, noRunAllowReason } from "../../shared-node/gate-rules.mjs";
import { writeLedger } from "../../shared-node/ledger.mjs";
import { shellWord } from "../../shared-node/shell-word.mjs";
import { pbCommand } from "../../shared-node/verbs.mjs";
import { baseLedger } from "./ledger-fixture.mjs";

const RUNNER = "Runner CLI command, auto-allowed by the Pairing Buddy gate.";
const MAIN = "Main-context CLI command, auto-allowed by the Pairing Buddy gate during a run.";
const SUBAGENT = "Planning agent CLI command, auto-allowed by the Pairing Buddy gate.";
const dirs = [];
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const atPath = (path) => (words) => `node ${shellWord(join(path, "cli", "pb.mjs"))} ${words}`;
const OWN = pbCommand;
const PLUGIN_ROOT_FORM = atPath(OTHER_PLUGIN_ROOT);
const UNRELATED = atPath(join(tmpdir(), "unrelated-pb"));

function runRoot() {
  const root = mkdtempSync(join(tmpdir(), "pb-path-forms-"));
  dirs.push(root);
  mkdirSync(join(root, ".pairingbuddy", "run", "task"), { recursive: true });
  writeLedger(join(root, ".pairingbuddy", "run", "task", "ledger.json"), {
    ...baseLedger(),
    policy: { mode: "", source: "" },
    stage: { name: "code-tdd", status: "active", runId: "wf_1", attempt: 1 },
    stages: [{ name: "code-tdd", status: "active" }],
  });
  return root;
}

function duringRun(root, command, caller = {}) {
  const payload = { session_id: "s1", cwd: root, tool_name: "Bash", permission_mode: "default", ...caller, tool_input: { command } };
  try {
    return checkCall({ runRoots: [root], sessionRoot: null, payload, targets: [], canonicalPath: (path) => path });
  } catch (error) {
    return `denied: ${error.message}`;
  }
}

const noRun = (command, caller = {}) => noRunAllowReason({ session_id: "s1", cwd: tmpdir(), tool_name: "Bash", ...caller, tool_input: { command } });

const runner = { agent_id: "a1", agent_type: "pairingbuddy:runner" };
const planner = { agent_id: "a2", agent_type: "pairingbuddy:brainstorm-requirements" };

test("the running pb is another copy than CLAUDE_PLUGIN_ROOT names", () => {
  assert.notEqual(OWN("status"), PLUGIN_ROOT_FORM("status"));
});

const CASES = [
  { name: "a runner verb", words: "stage finish", judge: (root, command) => duringRun(root, command, runner), allowed: RUNNER },
  { name: "a runner verb with one test id", words: "tdd skip t1", judge: (root, command) => duringRun(root, command, runner), allowed: RUNNER },
  { name: "a main verb during a run", words: "status", judge: (root, command) => duringRun(root, command), allowed: MAIN },
  { name: "the read-only human config show", words: "human config show", judge: (root, command) => duringRun(root, command), allowed: MAIN },
  { name: "a main verb with no run", words: "plan list", judge: (_root, command) => noRun(command), allowed: "no-run" },
  { name: "a planning agent's verb", words: "plan draft", judge: (_root, command) => noRun(command, planner), allowed: SUBAGENT },
  { name: "a planning agent's verb during a run", words: "plan draft", judge: (root, command) => duringRun(root, command, planner), allowed: SUBAGENT },
];

for (const { name, words, judge, allowed } of CASES) {
  const isAllowed = (got) => (allowed === "no-run" ? typeof got === "string" && got !== SUBAGENT : got === allowed);

  test(`${name} is auto-allowed worded with the running pb's own path`, () => {
    const got = judge(runRoot(), OWN(words));
    assert.ok(isAllowed(got), String(got));
  });

  test(`${name} is auto-allowed worded with CLAUDE_PLUGIN_ROOT's path`, () => {
    const got = judge(runRoot(), PLUGIN_ROOT_FORM(words));
    assert.ok(isAllowed(got), String(got));
  });

  test(`${name} worded with an unrelated path is not auto-allowed`, () => {
    const got = judge(runRoot(), UNRELATED(words));
    assert.ok(!isAllowed(got), String(got));
  });
}
