// Scenario: auto-never-waits. Under auto with a unit open, no gate inside a unit waits for the human while work can go on:
// every decision it would ask about waits on the unit's questions, and the session is never told to ask the human
// straight from a gate. Only pb being stuck (a stop, retries spent, a changed config, an unreadable record) still stops,
// and G:publish and G:type still ask, where the parking rule sets the unit aside when other work can go on.
import "./isolated-tmpdir.mjs";
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./pb-in-process.mjs";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { writeLedger } from "../../shared-node/ledger.mjs";
import { sha256 } from "./tap-fixture.mjs";
import { pbJson } from "./pb-json.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const CLI = join(ROOT, "cli", "pb.mjs");
const CONFIG_TEXT = '{"runners":{}}\n';
const TASK = "Task 9: Rounding";

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const STAGES = [{ name: "code-scenarios", status: "done", attempt: 1 }, { name: "code-tdd", status: "done", attempt: 1 }, { name: "code-safety-net", status: "done", attempt: 1 }];

function makeRepo(over = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "auto-never-waits-")));
  tempDirs.push(dir);
  execFileSync("git", ["init", "-q"], { cwd: dir });
  const taskDir = join(dir, ".pairingbuddy", "run", "task");
  mkdirSync(join(taskDir, "artifacts"), { recursive: true });
  writeFileSync(join(dir, ".pairingbuddy", "test-config.json"), CONFIG_TEXT);
  writeFileSync(join(dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "T1a", tasks: [], commits: [] }));
  writeLedger(join(taskDir, "ledger.json"), {
    v: 1, seq: 0, sha: "0".repeat(64), kind: "code", taskType: "bug_fix",
    owner: { sessionId: null, lastSeen: null }, task: TASK, plan: { path: "", title: "" }, configHash: sha256(CONFIG_TEXT),
    policy: { mode: "auto", source: "permission_mode" },
    stage: { name: "code-safety-net", status: "done", runId: "wf_1", attempt: 1, startedAt: null },
    stages: STAGES, gates: { "G:scenarios": { source: "auto" } }, tests: {}, commits: [], retries: {}, spend: { agents: 0, tokens: 0 },
    stop: null, needsHuman: null, ...over,
  });
  return { dir, artifacts: join(taskDir, "artifacts"), taskDir, unit: () => JSON.parse(readFileSync(join(dir, ".pairingbuddy", "run", "unit.json"), "utf8")) };
}

function gateEval(repo) {
  const { PAIRINGBUDDY_GATE_POLICY: _inherited, ...env } = process.env;
  const result = spawnSync(process.execPath, [CLI, "gate", "eval"], { cwd: repo.dir, env: { ...env, CLAUDE_PLUGIN_ROOT: ROOT, PAIRINGBUDDY_SOLO: "", CLAUDE_CODE_ENTRYPOINT: "" }, encoding: "utf8" });
  assert.equal(result.status, 0, `pb gate eval exits 0: ${result.stdout} ${result.stderr}`);
  return pbJson(result.stdout);
}

const report = (repo, body) => writeFileSync(join(repo.taskDir, "report.json"), JSON.stringify({ survivors: [], gaps: [], uncovered: [], unrefuted: [], ...body }));

// A decision only the human makes, with the words its queued question must carry.
const DECISIONS = [
  { name: "a decide finding that survived", set: (repo) => report(repo, { survivors: [{ id: "code-1", class: "decide", title: "Public API changes shape", where: "api.py:1" }] }), words: /only you can decide.*Public API changes shape/ },
];

describe("under auto with a unit open, G:task-end never waits on a decision: it queues it", () => {
  for (const { name, set, words } of DECISIONS) {
    test(name, () => {
      const repo = makeRepo();
      set(repo);

      const passed = gateEval(repo);

      assert.equal(passed.result, "auto-pass", `the gate passes: ${JSON.stringify(passed)}`);
      const texts = (repo.unit().questions ?? []).map(({ ambiguity }) => ambiguity).join(" | ");
      assert.match(texts, words);
    });
  }
});

// What the review and the coverage loop leave on pb's own limits is no question at any gate and no stop, under any
// policy: the gate passes on it, and it is a doubt G:publish lists (gates.mjs reviewDoubts, queued at pb task end), or a
// scenario with no test, which joins the one list of behaviour with no test at task end (gates.mjs untestedScenarios).
const OWN_LIMITS = [
  { name: "coverage gaps the build left", set: (repo) => writeFileSync(join(repo.artifacts, "code-tdd.verify-test-coverage.-.r1.a1.json"), JSON.stringify({ pb_key: "code-tdd.verify-test-coverage.-.r1.a1", ambiguity: "", gaps: [{ scenario_id: "s1", description: "rounds half up" }] })), words: /rounds half up|s1/, untested: true },
  { name: "a lens the review did not cover", set: (repo) => report(repo, { uncovered: ["family"] }), words: /did not read family/ },
  { name: "a high-severity finding past the refuter cap", set: (repo) => report(repo, { unrefuted: [{ id: "code-2", severity: "high", title: "Rounds money with floats", where: "money.py:4" }] }), words: /past the refuter cap.*Rounds money with floats/ },
  { name: "coverage gaps the review found", set: (repo) => report(repo, { gaps: [{ scenario_id: "s2", description: "keeps the sign" }] }), words: /keeps the sign|s2\b/, untested: true },
];

describe("pb's own limits are a doubt at G:publish, never a question at a gate", () => {
  for (const { name, set, words, untested = false } of OWN_LIMITS) {
    for (const mode of ["auto", "default"]) {
      test(`${name} (${mode})`, async () => {
        const repo = makeRepo({ policy: { mode, source: "permission_mode" } });
        set(repo);

        const passed = gateEval(repo);

        assert.ok(["auto-pass", "needs-human"].includes(passed.result));
        assert.doesNotMatch(String(passed.reason ?? ""), words, "the gate does not ask about it");
        assert.doesNotMatch((repo.unit().questions ?? []).map(({ ambiguity }) => ambiguity).join(" | "), words, "nothing about it waits at the gate");
        const { reviewDoubts, untestedScenarios } = await import("../../shared-node/gates.mjs");
        const { loadStages } = await import("../../shared-node/stages.mjs");
        const { readLedger } = await import("../../shared-node/ledger.mjs");
        const ledger = readLedger(join(repo.taskDir, "ledger.json"));
        if (untested) assert.match(JSON.stringify(untestedScenarios(repo.dir, ledger, loadStages(ROOT))), words, "it joins the behaviour with no test, which the build closes or G:publish lists");
        else assert.match(reviewDoubts(repo.dir, ledger, loadStages(ROOT)).map(({ ambiguity }) => ambiguity).join(" | "), words, "it is a doubt for G:publish");
      });
    }
  }
});

describe("what pb itself is stuck on still stops, and queues nothing", () => {
  test("an unreadable report", () => {
    const repo = makeRepo();
    writeFileSync(join(repo.taskDir, "report.json"), "{ not json");

    assert.equal(gateEval(repo).result, "needs-human");
    assert.equal(repo.unit().questions, undefined);
  });
});

describe("the session is never told to ask the human straight from a gate under auto", () => {
  const skill = readFileSync(join(ROOT, "skills", "coding", "SKILL.md"), "utf8");

  test("the coding skill sends a needs-human gate through pb status --action, which parks the unit when other work can go on", () => {
    const step = skill.split("\n").find((line) => line.startsWith("4. When it says a gate is due"));
    assert.ok(step, "the gate step is in the skill");
    assert.match(step, /On `needs-human`, run `pb status --action` and do what it says/);
    assert.doesNotMatch(step, /On `needs-human`, ask the human with AskUserQuestion/);
  });

  test("every place the coding skill says to use AskUserQuestion takes the question from pb, never the session's own", () => {
    const sentences = skill.split(/(?<=[.!?])\s+/).filter((sentence) => /ask[^.]*with AskUserQuestion/i.test(sentence));
    assert.ok(sentences.length > 0);
    for (const sentence of sentences) assert.match(sentence, /pb status --action|`action`|pb gate eval|it gives/, `the question comes from pb: ${sentence}`);
  });

  test("a failed final check is no longer said to stop auto: it waits on the unit's questions", () => {
    assert.doesNotMatch(skill, /the task-end question asks the human, under the auto policy too/);
    assert.match(skill, /under the auto policy with a unit open it waits on the unit's questions/);
  });
});
