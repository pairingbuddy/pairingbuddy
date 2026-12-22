// Scenario: pb asks the human only for real decisions. A taste or scope call only the human can make is theirs (publish
// approval, a plan change, a type ambiguity, a config change that changes behaviour); every place pb used to stop or ask
// on its own limits now has pb fix it or list it as a doubt at G:publish. One table over the reason codes, and a grep:
// no pb message tells the human to run a pb verb pb could run itself. Pure checks on synthetic inputs.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

import { STOP_CODES, DECISION_STOPS } from "../../shared-node/stop-codes.mjs";
import { STOP_ROUTES, RETRY, isSelfFault } from "../../shared-node/auto-route.mjs";
import { STALL_AFTER } from "../../shared-node/limits.mjs";
import { refusalRoute } from "../../shared-node/step-recovery.mjs";
import { mendChoice } from "../../shared-node/check-red.mjs";
import { VERB_CLASSES } from "../../shared-node/verbs.mjs";
import { evidenceRefusals } from "../../shared-node/publish.mjs";
import { readTestConfig } from "../../shared-node/test-run.mjs";
import { isKnownConfig } from "../../shared-node/config-known.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const HEAD = "a".repeat(40);
const task = (over = {}) => ({ title: "Task A", stages: ["code-safety-net"], gateSources: {}, blocking: [], fullSuite: { passed: true, head: HEAD }, ...over });
const facts = (over = {}) => ({
  unit: { branch: "feat/x", tasks: [task()], commits: [HEAD] },
  runStop: null, coordination: null, commits: [HEAD], taskRunOpen: false, changedConfigs: [], approval: "human", voidReason: null, lint: { status: "ok", ok: true, failures: [] },
  safetyNets: ["code-safety-net"], planBoxes: null, planProblem: null, head: HEAD, dirty: [], ...over,
});
const sha = (text) => createHash("sha256").update(text).digest("hex");

// The human's own edit of test-config.json, which the gate lets no session write: recorded, and the run goes on.
function humanEditedConfig() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "real-decisions-")));
  mkdirSync(join(root, ".pairingbuddy", "run"), { recursive: true });
  const before = `${JSON.stringify({ runners: { node: { command: "node", test_directory: "tests", run_args: [] } }, default_runner: "node" })}\n`;
  const after = `${JSON.stringify({ runners: { node: { command: "node", test_directory: "tests", run_args: [], timeout_seconds: 60 } }, default_runner: "node" })}\n`;
  writeFileSync(join(root, ".pairingbuddy", "test-config.json"), after);
  readTestConfig(root, sha(before));
  return isKnownConfig(root, "test-config.json", sha(before), sha(after));
}

// [what pb used to stop or ask on, what it does now, the proof]
const OWN_LIMITS = [
  ["check-red: pb's own mend left a check red", "fix: the build is sent back to mend it", () => !STOP_CODES.includes("check-red") && mendChoice({ cause: { known: false } }) === "build"],
  ["pr-label-missing: a draft label the repo lacks", "fix: the draft is written again with the repo's labels", () => !STOP_CODES.includes("pr-label-missing")],
  ["commit-plan-unusable: the config change changed nothing", "fix: a no-change that says why is taken, a silent one refused", () => !STOP_CODES.includes("commit-plan-unusable")],
  ["blocked: a step named its blocker twice", "fix: the step's normal tries", () => ["red", "green", "placeholders", "fix", "docs"].every((step) => refusalRoute({ step, blocked: true, refused: 2, maxTries: STALL_AFTER }) === "refuse")],
  ["config-changed: accept your own config edit", "fix: the human's edit is recorded", humanEditedConfig],
  ["config-approval: Confirm the change? (empty config_globs)", "doubt: the diff goes to G:publish", () => !VERB_CLASSES.human.includes("human approve-config")],
  ["publish: no full suite at HEAD, the human runs pb test --full", "fix: the draft stage runs it, every time", () => evidenceRefusals(facts({ unit: { branch: "feat/x", tasks: [task({ fullSuite: undefined })], commits: [HEAD] } })).every((reason) => !/pb test --full|the human/.test(reason))],
  ["publish: a failing PR lint blocks the auto pass", "doubt: G:publish shows the misses", () => evidenceRefusals(facts({ approval: "auto", lint: { status: "failed", ok: false, failures: [{ rule: "hype" }] } })).every((reason) => !/lint/.test(reason))],
  ["attempt-cap: a pb failure the stage reruns", "fix: rerun while tries make progress", () => STOP_ROUTES["attempt-cap"] !== undefined && isSelfFault({ kind: "stop", code: "step-failed" })],
];

for (const [was, now, proof] of OWN_LIMITS) {
  test(`own limit: ${was} is now ${now}`, () => {
    assert.equal(proof(), true);
  });
}

test("every stop pb still writes is a real decision or a failure pb reruns itself", () => {
  for (const code of STOP_CODES) assert.ok(DECISION_STOPS.includes(code) || STOP_ROUTES[code] === RETRY || ["gate-off", "pb-changed", "human-stopped", "no-selector-template", "attempt-cap"].includes(code), code);
  assert.deepEqual([...DECISION_STOPS].sort(), ["blocked", "human-stopped", "tests-not-built", "tests-red"], "the decisions left: a rejected push, the human's stop, and a build or suite whose tries stalled");
});

// ---------- grep: pb runs its own commands ----------

const scanned = (dir) => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  if (statSync(path).isDirectory()) return ["node_modules", "fixtures", "testing", "assets"].includes(name) ? [] : scanned(path);
  return /\.(mjs|js|ts|tsx|md)$/.test(name) && !/\.test\./.test(name) ? [path] : [];
});
const FILES = ["cli", "shared-node", "hooks", "workflows-src", "skills", "commands"].flatMap((dir) => scanned(join(ROOT, dir)));
// A pb verb that is not the human's own (pb human ...), told to the human to type or run.
const HUMAN_RUNS_PB = /\b(?:ask|tell)s? the human to (?:type|run)\b[^.\n]{0,60}\bpb (?!human\b)|\bthe human (?:types|runs|re-runs) (?:\S+ ){0,2}pb (?!human\b)|\bhuman'?s (?:own )?pb (?!human\b)[a-z]/i;
// The human's typed line is built only for the human's own verbs.
const TYPED_PB_VERB = /\btypedCommand\([^,]+,\s*(["`])(?!human |\1)/;

test("grep: no pb message tells the human to run a pb verb pb could run itself", () => {
  const found = FILES.flatMap((path) => readFileSync(path, "utf8").split("\n").map((line, i) => ({ line, at: `${relative(ROOT, path)}:${i + 1}` })))
    .filter(({ line }) => HUMAN_RUNS_PB.test(line) || TYPED_PB_VERB.test(line))
    .map(({ line, at }) => `${at}: ${line.trim().slice(0, 140)}`);
  assert.deepEqual(found, []);
});

test("the grep finds the phrasings it guards", () => {
  assert.ok(HUMAN_RUNS_PB.test("Nothing was touched: ask the human to type pb test --full"));
  assert.ok(HUMAN_RUNS_PB.test("then the human runs pb test --full in this publish run"));
  assert.ok(!HUMAN_RUNS_PB.test("the human types pb human accept"));
  assert.ok(TYPED_PB_VERB.test('typedCommand(root, "test --full")'));
  assert.ok(!TYPED_PB_VERB.test('typedCommand(root, `human ${verb}`)'));
});
