// What stands between a stage's attempt and done (finishProblems in shared-node/stage-run.mjs), read from a ledger and an
// artifacts folder, with no git and no CLI. pb-stage.test.mjs keeps the CLI wiring: the refusal leaves a stop, the stage
// as it was and no report ("every gap is named at once"), and a checkpoint the tests refused is no evidence.
import "./isolated-tmpdir.mjs";
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { MOVED_SUITE, finishProblems } from "../../shared-node/stage-run.mjs";
import { loadStages } from "../../shared-node/stages.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const CONTRACT = loadStages(ROOT);
const CONFIG = "code-config";
const NET = "code-safety-net";
const ATTEMPT = 2;
const HEAD = "a".repeat(40);
const OTHER_HEAD = "b".repeat(40);
const key = (stage, role, attempt = ATTEMPT) => `${stage}.${role}.-.r1.a${attempt}`;
const CONFIG_KEY = key(CONFIG, "apply-config-change");
const DOCS_KEY = key(NET, "update-documentation");

const dirs = [];
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

function artifactsDir(files = {}) {
  const dir = join(mkdtempSync(join(tmpdir(), "pb-evidence-")), "run", "task", "artifacts");
  dirs.push(dir);
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, `${name}.json`), text);
  return dir;
}

const aReturn = (pbKey) => ({ [pbKey]: JSON.stringify({ pb_key: pbKey, ambiguity: "", commit_subject: "set a", files_changed: ["a.txt"] }) });
const stage = (name = CONFIG) => ({ name, status: "active", runId: "wf_1", attempt: ATTEMPT, startedAt: null });
const ledger = (over = {}) => ({ taskType: "config_change", stage: stage(), checkpoints: [], tests: {}, ...over });
const checkpoint = (step, pbKey, stageName, attempt = ATTEMPT) => ({ step, key: pbKey, stage: stageName, attempt, committed: false, sha: null });
const fullRun = (over = {}) => ({ stage: NET, attempt: ATTEMPT, passed: true, head: HEAD, ...over });
const problems = (theLedger, files) => finishProblems(CONTRACT, theLedger, artifactsDir(files), HEAD, () => ({})).join("\n");

describe("stage finish refuses without its evidence (the rule, with no repo)", () => {
  test("a missing artifact", () => {
    assert.match(problems(ledger(), {}), /artifact:apply-config-change/);
  });

  test("an artifact from another attempt, naming that attempt", () => {
    assert.match(problems(ledger(), aReturn(key(CONFIG, "apply-config-change", ATTEMPT - 1))), /attempt 1.*attempt 2|attempt 2.*attempt 1/);
  });

  test("an artifact from another stage at this attempt", () => {
    assert.match(problems(ledger(), aReturn(key(NET, "apply-config-change"))), /artifact:apply-config-change/);
  });

  test("an artifact that cannot be read", () => {
    assert.match(problems(ledger(), { [CONFIG_KEY]: "{nope" }), /artifact:apply-config-change/);
  });

  test("an artifact whose pb_key is not its name", () => {
    assert.match(problems(ledger(), { [CONFIG_KEY]: JSON.stringify({ pb_key: key(CONFIG, "apply-config-change", 1) }) }), /artifact:apply-config-change/);
  });

  test("no checkpoint", () => {
    assert.match(problems(ledger(), aReturn(CONFIG_KEY)), /checkpoint:config/);
  });

  test("a checkpoint from another attempt", () => {
    const found = problems(ledger({ checkpoints: [checkpoint("config", key(CONFIG, "apply-config-change", 1), CONFIG, 1)] }), aReturn(CONFIG_KEY));

    assert.match(found, /checkpoint:config/);
  });

  test("the config stage with its return and its checkpoint has nothing left", () => {
    assert.equal(problems(ledger({ checkpoints: [checkpoint("config", CONFIG_KEY, CONFIG)] }), aReturn(CONFIG_KEY)), "");
  });
});

describe("the safety net's evidence (the rule, with no repo)", () => {
  const net = (over = {}) => ledger({ stage: stage(NET), checkpoints: [checkpoint("docs", DOCS_KEY, NET)], tests: { full: fullRun() }, ...over });

  test("with the docs return, the docs checkpoint and a green full suite at HEAD, nothing is left", () => {
    assert.equal(problems(net(), aReturn(DOCS_KEY)), "");
  });

  test("no docs checkpoint", () => {
    assert.match(problems(net({ checkpoints: [] }), aReturn(DOCS_KEY)), /checkpoint:docs/);
  });

  test("no full suite", () => {
    assert.match(problems(net({ tests: {} }), aReturn(DOCS_KEY)), /tests:full has no run at attempt 2/);
  });

  test("a full suite from another attempt", () => {
    assert.match(problems(net({ tests: { full: fullRun({ attempt: 1 }) } }), aReturn(DOCS_KEY)), /tests:full has no run at attempt 2/);
  });

  test("a full suite from another stage", () => {
    assert.match(problems(net({ tests: { full: fullRun({ stage: CONFIG }) } }), aReturn(DOCS_KEY)), /tests:full has no run/);
  });

  test("a full suite that failed", () => {
    assert.match(problems(net({ tests: { full: fullRun({ passed: false }) } }), aReturn(DOCS_KEY)), /tests:full failed at attempt 2/);
  });

  test("a full suite that ran before HEAD moved, naming both", () => {
    assert.match(problems(net({ tests: { full: fullRun({ head: OTHER_HEAD }) } }), aReturn(DOCS_KEY)), new RegExp(`the full suite ran at ${OTHER_HEAD.slice(0, 7)}, not at HEAD ${HEAD.slice(0, 7)}`));
  });

  test("a full suite that failed under other inputs than now runs again rather than send the run back", () => {
    const found = finishProblems(CONTRACT, net({ tests: { full: fullRun({ passed: false, inputs: "then" }) } }), artifactsDir(aReturn(DOCS_KEY)), HEAD, null, "now");

    assert.deepEqual(found.map((problem) => MOVED_SUITE.test(problem)), [true]);
  });

  test("a full suite that failed under the inputs of now still fails", () => {
    const found = finishProblems(CONTRACT, net({ tests: { full: fullRun({ passed: false, inputs: "now" }) } }), artifactsDir(aReturn(DOCS_KEY)), HEAD, null, "now");

    assert.match(found.join("\n"), /tests:full failed at attempt 2/);
  });

  test("a full suite with no recorded HEAD", () => {
    assert.match(problems(net({ tests: { full: fullRun({ head: null }) } }), aReturn(DOCS_KEY)), /the full suite ran at unknown, not at HEAD/);
  });

  test("a missing docs return, with the rest of the evidence in place", () => {
    assert.match(problems(net(), {}), /artifact:update-documentation/);
  });
});

describe("a stage with no recorded run (the rule, with no repo)", () => {
  test("is refused whatever its returns", () => {
    const found = problems(ledger({ stage: { ...stage(), runId: null }, checkpoints: [checkpoint("config", CONFIG_KEY, CONFIG)] }), aReturn(CONFIG_KEY));

    assert.match(found, /no recorded run/);
  });

  test("every gap is named at once", () => {
    assert.match(problems(ledger(), {}), /artifact:apply-config-change[^]*checkpoint:config/);
  });
});

// A task that states its type (the human's answer at G:type, a plan's approved Type: line, or the line pb writes into a
// task it makes itself) is classified already: intake runs no classifier, so its evidence is not asked for.
describe("intake with a stated type (the rule, with no repo)", () => {
  const intake = (task) => ({ taskType: null, task, stage: stage("intake"), checkpoints: [], tests: {} });

  test("asks no classification when the human stated the type", () => {
    assert.equal(problems(intake("Add a cache\n\nType: new_feature (your answer at G:type)"), {}), "");
  });

  test("still asks for one when the task states no type", () => {
    assert.match(problems(intake("Add a cache"), {}), /artifact:classify-task/);
  });
});
