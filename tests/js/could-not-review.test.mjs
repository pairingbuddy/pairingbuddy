// Scenario: could-not-review. A lens that says it could not see what it was asked to review checked nothing, so its empty
// findings are no pass. Live: the four lenses of a merge review said they could not run git, none compared the file with
// the merge's parents, they judged from the diff alone, and G:task-end passed under auto.
import "./isolated-tmpdir.mjs";
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./pb-in-process.mjs";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { mergeLensReturns } from "../../shared-node/lens-merge.mjs";
import { lensRound } from "../../shared-node/lens-round.mjs";
import { buildKey } from "../../shared-node/keys.mjs";
import { lensRecordOf } from "../../shared-node/stage-run.mjs";
import { readLedger, writeLedger } from "../../shared-node/ledger.mjs";
import { sha256 } from "./tap-fixture.mjs";
import { pbJson } from "./pb-json.mjs";

const lensReturn = (name, result) => ({ lens: { name }, result: { ambiguity: null, not_checked: null, findings: [], ...result } });

describe("a lens that could not review", () => {
  test("is not covered, and is named as unreviewed, whatever findings it gave", () => {
    const blind = { could_not_review: true, not_checked: "I could not run git to read the merge's parents", findings: [{ rule: "R", severity: "low", kind: "risk", title: "guess", claim: "A guess from the diff.", where: "a.txt:1" }] };

    const round = mergeLensReturns([lensReturn("code", blind), lensReturn("existing-behaviour", {})], { refute: "none" });

    assert.deepEqual(round.uncovered, ["code"]);
    assert.deepEqual(round.unreviewed, ["code"]);
    assert.deepEqual(round.survivors, [], "a finding guessed without the subject is not kept");
  });

  test("a lens that saw its subject and found nothing is covered", () => {
    const round = mergeLensReturns([lensReturn("code", { could_not_review: false, not_checked: "one test file was long" })], { refute: "none" });

    assert.deepEqual(round.uncovered, []);
    assert.deepEqual(round.unreviewed, []);
  });

  // The pane says so too: a lens that could not review shows as not checked, never as a lens that found nothing.
  test("the pane shows it as not checked", () => {
    const stage = "code-safety-net";
    const ledger = { v: 1, stage: { name: stage, status: "done", runId: "run-1", attempt: 1, startedAt: null }, stages: [], fixes: { rollbacks: [] }, stop: null };
    const call = (item, fields) => ({ input: { pb_key: buildKey({ stage, role: "lens", item, round: 1, attempt: 1 }), ambiguity: null, not_checked: null, findings: [], ...fields } });

    const round = lensRound({ ledger, calls: [call("code", { could_not_review: true }), call("tests", {})], spawns: [], ended: true });

    assert.deepEqual(round.lenses.map(({ id, state }) => [id, state]), [["code", "uncovered"], ["tests", "returned"]]);
  });

  test("the task's lens record names the lenses that could not review", () => {
    const ledger = { stage: { name: "code-safety-net", attempt: 1 }, taskType: "code_mend" };
    const report = { survivors: [], refuted: [], unrefuted: [], uncovered: ["code"], unreviewed: ["code"] };

    assert.deepEqual(lensRecordOf(ledger, report).unreviewed, ["code"]);
  });
});

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const CLI = join(ROOT, "cli", "pb.mjs");
const SAFETY_NET = "code-safety-net";
const CONFIG_TEXT = '{"runners":{}}\n';

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

// A run that finished its safety net under auto, with no unit open, so G:task-end is due and nothing is set aside.
function makeRepo() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "could-not-review-")));
  tempDirs.push(dir);
  execFileSync("git", ["init", "-q"], { cwd: dir });
  const taskDir = join(dir, ".pairingbuddy", "run", "task");
  mkdirSync(join(taskDir, "artifacts"), { recursive: true });
  writeFileSync(join(dir, ".pairingbuddy", "test-config.json"), CONFIG_TEXT);
  const ledgerPath = join(taskDir, "ledger.json");
  writeLedger(ledgerPath, {
    v: 1, seq: 0, sha: "0".repeat(64), kind: "code", taskType: "code_mend",
    owner: { sessionId: null, lastSeen: null }, task: "Mend 1 in x: review the files resolved by hand in the merge at abcdef1",
    plan: { path: "", title: "" }, configHash: sha256(CONFIG_TEXT),
    policy: { mode: "auto", source: "permission_mode" },
    stage: { name: SAFETY_NET, status: "done", runId: "wf_1", attempt: 1, startedAt: null },
    stages: [{ name: "intake", status: "done", attempt: 1 }, { name: SAFETY_NET, status: "done", attempt: 1 }],
    gates: { "G:type": { source: "auto" } }, tests: {}, commits: [], retries: {}, spend: { agents: 0, tokens: 0 },
    stop: null, needsHuman: null,
  });
  return { dir, artifacts: join(taskDir, "artifacts"), ledger: () => readLedger(ledgerPath) };
}

function gateEval(repo) {
  const { PAIRINGBUDDY_GATE_POLICY: _inherited, ...env } = process.env;
  const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, "gate", "eval"], { cwd: repo.dir, env: { ...env, CLAUDE_PLUGIN_ROOT: ROOT, PAIRINGBUDDY_SOLO: "", CLAUDE_CODE_ENTRYPOINT: "" }, encoding: "utf8" });
  assert.equal(status, 0, `pb gate eval exits 0: ${stdout} ${stderr}`);
  return pbJson(stdout);
}

const netKey = (item) => `${SAFETY_NET}.lens.${item}.r1.a1`;
function reviewed(artifacts, blind) {
  for (const lens of ["code", "existing-behaviour", "corpus-misalignment", "done-conditions"]) {
    const said = blind.includes(lens) ? { could_not_review: true, not_checked: "I could not run git, so I could not compare the file with the merge's parents" } : {};
    writeFileSync(join(artifacts, `${netKey(lens)}.json`), JSON.stringify({ pb_key: netKey(lens), ambiguity: null, not_checked: null, findings: [], ...said }));
  }
}

describe("G:task-end after a review that could not see its subject", () => {
  test("does not pass: the task was not reviewed", () => {
    const repo = makeRepo();
    reviewed(repo.artifacts, ["code", "existing-behaviour", "corpus-misalignment", "done-conditions"]);

    const asked = gateEval(repo);

    assert.equal(asked.result, "needs-human", JSON.stringify(asked));
    assert.equal(asked.gate, "G:task-end");
    assert.match(asked.reason, /could not see what (it was|they were) asked to review/);
    assert.match(asked.reason, /existing code kept/, "it names the reviews in plain words");
    assert.equal(repo.ledger().gates["G:task-end"], undefined, "no pass is recorded");
  });

  test("one lens that could not see it is enough", () => {
    const repo = makeRepo();
    reviewed(repo.artifacts, ["code"]);

    assert.equal(gateEval(repo).result, "needs-human");
  });

  test("a review whose lenses all saw the subject passes as before", () => {
    const repo = makeRepo();
    reviewed(repo.artifacts, []);

    assert.equal(gateEval(repo).result, "auto-pass");
  });
});
