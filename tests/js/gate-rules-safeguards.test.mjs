// Safeguards for shared-node/gate-rules.mjs, called in process through checkCall: plan Write and Edit calls the checkbox
// rule cannot compare are denied, a plan not on disk yet compares as empty, and the stage-order denials name an answered
// gate's stop and a gate that has not passed.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { INTAKE_DONE, baseLedger, withTypePassed } from "./ledger-fixture.mjs";
import { writeLedger } from "../../shared-node/ledger.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
process.env.CLAUDE_PLUGIN_ROOT = ROOT;
delete process.env.PAIRINGBUDDY_SOLO;
delete process.env.PAIRINGBUDDY_GATE_POLICY;
const { checkCall } = await import("../../shared-node/gate-rules.mjs");
const { humanCommand } = await import("../../shared-node/verbs.mjs");

const PLAN = "docs/plans/plan.md";
const TICK_ROUTE = 'A tick declares a task done, and only pb or the human declares it: pb task end ticks the box as it ends the task, and a task the human finished themselves is theirs to record: "I did task <n>" in /pb-questions.';
const STOP = { code: "human-stopped", reason: "the human answered stop at G:scenarios", seq: 1 };

function runRepo(ledgerFields = {}, planText = null) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gate-rules-safeguards-")));
  mkdirSync(join(root, ".pairingbuddy", "run", "task"), { recursive: true });
  writeLedger(join(root, ".pairingbuddy", "run", "task", "ledger.json"), { ...baseLedger(), policy: { mode: "", source: "" }, plan: { path: PLAN, title: "Plan" }, ...ledgerFields });
  if (planText !== null) {
    mkdirSync(join(root, "docs", "plans"), { recursive: true });
    writeFileSync(join(root, PLAN), planText);
  }
  return root;
}

const call = (root, toolName, toolInput, targets = []) =>
  checkCall({ runRoots: [root], sessionRoot: null, payload: { session_id: "s1", cwd: root, tool_name: toolName, permission_mode: "default", tool_input: toolInput }, targets, canonicalPath: (path) => path });
const denial = (message) => (error) => error.gateDenial === true && error.message === message;

test("write-of-a-plan-not-on-disk-yet-compares-as-empty", () => {
  const root = runRepo();
  const plan = join(root, PLAN);

  assert.equal(call(root, "Write", { file_path: plan, content: "- [ ] Task 1\n" }, [plan]), null);
});

test("write-of-a-new-plan-with-a-ticked-box-is-denied", () => {
  const root = runRepo();
  const plan = join(root, PLAN);

  assert.throws(() => call(root, "Write", { file_path: plan, content: "- [x] Task 1\n" }, [plan]), denial(`Plan checkbox changes are denied: ${PLAN}. ${TICK_ROUTE}`));
});

// A run in a linked worktree: its plan is the main checkout's, so ticking that file's box is denied too.
test("write-ticking-the-main-checkouts-plan-from-a-linked-worktree-is-denied", () => {
  const ref = ".pairingbuddy/plans/widgets/plan.md";
  const main = realpathSync(mkdtempSync(join(tmpdir(), "gate-rules-main-")));
  mkdirSync(join(main, ".git", "worktrees", "w1"), { recursive: true });
  writeFileSync(join(main, ".git", "worktrees", "w1", "commondir"), "../..\n");
  mkdirSync(join(main, ".pairingbuddy", "plans", "widgets"), { recursive: true });
  writeFileSync(join(main, ref), "- [ ] Task 1\n");
  const w1 = runRepo({ plan: { path: ref, title: "Task 1" } });
  writeFileSync(join(w1, ".git"), `gitdir: ${join(main, ".git", "worktrees", "w1")}\n`);
  const plan = join(main, ref);

  assert.throws(() => call(w1, "Write", { file_path: plan, content: "- [x] Task 1\n" }, [plan]), denial(`Plan checkbox changes are denied: ${ref}. ${TICK_ROUTE}`));
});

const SCENARIOS_DONE = {
  taskType: "bug_fix",
  stage: { name: "code-scenarios", status: "done", runId: "wf_1", attempt: 1 },
  stages: [INTAKE_DONE, { name: "code-scenarios", status: "done" }],
  gates: withTypePassed(),
};
const STOPPED_AT_SCENARIOS = { ...SCENARIOS_DONE, gates: withTypePassed({ "G:scenarios": { source: "human", answer: "stop" } }), stop: STOP };
const halted = (root) => `Gate G:scenarios was answered stop. The run stopped: ${STOP.reason}. Only the human can go on from here: if they say they want to, run pb gate eval, which asks them in the session; if it cannot be asked, they pick ${humanCommand(root, "approve G:scenarios")}.`;

test("stage-start-after-an-answered-stop-names-the-stop", () => {
  const root = runRepo(STOPPED_AT_SCENARIOS);

  assert.throws(() => call(root, "Workflow", { name: "pairingbuddy:code-tdd" }), denial(`Stage order: pairingbuddy:code-tdd cannot start now. ${halted(root)}`));
});

test("inline-script-after-an-answered-stop-names-the-stop", () => {
  const root = runRepo(STOPPED_AT_SCENARIOS);

  assert.throws(() => call(root, "Workflow", { script: "agent({agentType:'pairingbuddy:x'})" }), denial(`Inline script containing pairingbuddy: is denied. ${halted(root)}`));
});

test("stage-start-behind-a-gate-that-has-not-passed-is-denied", () => {
  const root = runRepo(SCENARIOS_DONE);

  assert.throws(() => call(root, "Workflow", { name: "pairingbuddy:code-tdd" }),
    denial("Stage order: pairingbuddy:code-tdd cannot start now. Gate G:scenarios has not passed: run pb gate eval, and a human must approve it if it asks."));
});

// ---------- what a call writes ----------

// One rule reads what a call writes, for Write, Edit and Bash alike: a clear write to pb's records is denied with the pb
// route, a command pb cannot read is denied only when its text names one of them, and normal work passes.
const PLAN_TEXT = "- [ ] Task 1\n- [x] Task 2\n";
const RUN_ROUTE = /only pb writes .*pb status --action/;
const CONFIG_ROUTE = /pb config propose test-config\.json/;
const PLAN_ROUTE = /pb task end/;
const SETTINGS = /\.claude\/settings/;
const bash = (command) => ["Bash", { command }];
const WRITES = [
  [bash("echo {} > .pairingbuddy/run/task/ledger.json"), RUN_ROUTE],
  [bash("printf x | tee -a .pairingbuddy/run/task/report.json"), RUN_ROUTE],
  [bash("cp /tmp/x.json .pairingbuddy/run/unit.json"), RUN_ROUTE],
  [bash("mv x.json .pairingbuddy/run/task/report.json"), RUN_ROUTE],
  [bash("cd .pairingbuddy && echo x > run/unit.json"), RUN_ROUTE],
  [bash("bash -c 'echo x > .pairingbuddy/run/unit.json'"), RUN_ROUTE],
  [bash("rm -rf .pairingbuddy/run/task"), RUN_ROUTE],
  [bash(`node -e "require('fs').writeFileSync('.pairingbuddy/run/task/ledger.json', '{}')"`), RUN_ROUTE],
  [bash("jq '.x = 1' a.json > .pairingbuddy/test-config.json"), CONFIG_ROUTE],
  [bash("sed -i '' 's/a/b/' .pairingbuddy/test-config.json"), CONFIG_ROUTE],
  [bash(`python3 -c "open('.pairingbuddy/test-config.json', 'w').write('{}')"`), CONFIG_ROUTE],
  [bash("sed -i 's/- \\[ \\]/- [x]/' docs/plans/plan.md"), PLAN_ROUTE],
  [bash(`perl -pi -e 's/\\[ \\]/[x]/' docs/plans/plan.md`), PLAN_ROUTE],
  [bash("echo '{}' > .claude/settings.json"), SETTINGS],
  [["Write", { file_path: ".pairingbuddy/run/task/ledger.json", content: "{}" }], RUN_ROUTE],
  [["Edit", { file_path: ".pairingbuddy/test-config.json", old_string: "a", new_string: "b" }], CONFIG_ROUTE],
  [["Edit", { file_path: PLAN, old_string: "- [ ] Task 1", new_string: "- [x] Task 1" }], PLAN_ROUTE],
  [["Write", { file_path: PLAN }], PLAN_ROUTE],
  [["Edit", { file_path: PLAN, new_string: "x" }], PLAN_ROUTE],
  [["Edit", { file_path: PLAN, old_string: "Task 9", new_string: "Task 10" }], PLAN_ROUTE],
  [bash("echo x > notes.txt"), null],
  [bash("cat .pairingbuddy/run/task/ledger.json"), null],
  [bash(`node -e "console.log(1)"`), null],
  [bash("node scripts/x.mjs docs/other-plan.md"), null],
  [bash("uv run pytest -q > out.txt"), null],
  [bash("python3 scripts/gen.py > out.txt"), null],
  [bash("echo doubt > .pairingbuddy/run/input/q.txt"), null],
  [bash(`node ${ROOT}/cli/pb.mjs question add --text-file .pairingbuddy/run/input/q.txt`), null],
  [["Write", { file_path: "docs/notes.md", content: "x" }], null],
  [["Edit", { file_path: PLAN, old_string: "Task 2", new_string: "Task 2: renamed" }], null],
];

for (const [[tool, input], denied] of WRITES) {
  test(`${tool} ${input.command ?? input.file_path} is ${denied === null ? "allowed" : "denied"} during a run`, () => {
    const root = runRepo({}, PLAN_TEXT);
    const path = input.file_path === undefined ? undefined : join(root, input.file_path);
    const run = () => call(root, tool, path === undefined ? input : { ...input, file_path: path }, path === undefined ? [] : [path]);

    if (denied === null) assert.doesNotThrow(run);
    else assert.throws(run, (error) => error.gateDenial === true && denied.test(error.message));
  });
}

// A unit open between runs: no ledger, so the plan is the unit's. A tick is still a declaration only pb or the human makes.
function unitRepo() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gate-rules-unit-")));
  mkdirSync(join(root, ".pairingbuddy", "run"), { recursive: true });
  writeFileSync(join(root, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ plan: PLAN, unit: "Widget orders", tasks: [] }));
  mkdirSync(join(root, "docs", "plans"), { recursive: true });
  writeFileSync(join(root, PLAN), "#### PR: Widget orders\n\n- [x] Task 2: List orders\n- [ ] Task 3: Total orders\n");
  return root;
}

test("between runs, the main context's Edit ticking a box of the unit's plan is denied and names both routes", () => {
  const root = unitRepo();
  const plan = join(root, PLAN);

  assert.throws(() => call(root, "Edit", { file_path: plan, old_string: "- [ ] Task 3", new_string: "- [x] Task 3" }, [plan]), denial(`Plan checkbox changes are denied: ${PLAN}. ${TICK_ROUTE}`));
});

test("between runs, a sed -i ticking a box of the unit's plan is denied", () => {
  const root = unitRepo();

  assert.throws(() => call(root, "Bash", { command: `sed -i '' 's/- \\[ \\] Task 3/- [x] Task 3/' ${PLAN}` }), (error) => error.gateDenial === true && error.message.includes(TICK_ROUTE));
});

test("between runs, an edit elsewhere in the repo is allowed", () => {
  const root = unitRepo();
  const notes = join(root, "docs", "orders.md");

  assert.doesNotThrow(() => call(root, "Edit", { file_path: notes, old_string: "- [ ] widget", new_string: "- [x] widget" }, [notes]));
});
