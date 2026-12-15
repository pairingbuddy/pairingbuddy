import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "./pb-in-process.mjs";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { readLedger, writeLedger } from "../../shared-node/ledger.mjs";
import { makeRepo, pb as pbCli, env as cliEnv } from "./cli-repo-fixture.mjs";
import { withIntake } from "./ledger-fixture.mjs";
import { pbFrom, spikePlugin } from "./spike-plugin-fixture.mjs";
import { pbJson } from "./pb-json.mjs";

// Scenario spike-state-verb: pb spike state reports unit progress from the ledger.
// Real tests run on temp repos only.

const U1 = { id: "u1", name: "Probe", description: "Does the probe work?", execution: { language: "node", run_command: "node probe.mjs", working_directory: "spike/u1" } };
const U2 = { id: "u2", name: "Second", description: "Does the second probe work?", execution: { language: "node", run_command: "node second.mjs", working_directory: "spike/u2" } };

const SPIKE = { goal: "Learn X", code_location: "spike", exploration_mode: "questions", doc_path: "docs/spikes/learn-x.md", units: [U1, U2] };
const ACTIVE_STAGE = { name: "code-spike-unit", status: "active", runId: "wf_1", attempt: 1, startedAt: null };

function spikeStateIn(plugin, { taskType = "spike", stage = ACTIVE_STAGE, explored = [] } = {}) {
  const repo = makeRepo({ ledger: { taskType, stage, stages: [{ name: "code-spike-unit", status: "active", explored }] } });
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "task", "spike.json"), JSON.stringify(SPIKE));
  return pbFrom(plugin, repo, "spike", "state");
}

test("spike-state-prints-next-unit", (t) => {
  const plugin = spikePlugin(t);

  const r = spikeStateIn(plugin, { explored: ["u1"] });

  assert.equal(r.code, 0, `spike state succeeds, stdout ${r.stdout}, stderr ${r.stderr}`);
  assert.deepEqual(pbJson(r.stdout), { ok: true, taskType: "spike", spike: ".pairingbuddy/run/task/spike.json", units: ["u1", "u2"], explored: ["u1"], next: U2, findings: [] }, "state lists the unit ids, the explored ids and the first unexplored unit in full");
});

test("spike-state-refuses-when-all-explored", (t) => {
  const plugin = spikePlugin(t);

  const r = spikeStateIn(plugin, { explored: ["u1", "u2"] });

  assert.equal(r.code, 1, `spike state refuses with exit 1, stdout ${r.stdout}, stderr ${r.stderr}`);
  assert.match(r.stderr, /every unit is explored/, "the refusal names that every unit is explored, not the catch-all");
});

test("spike-state-refuses-non-spike-or-no-stage", async (t) => {
  const plugin = spikePlugin(t);

  await t.test("a non-spike task with an active stage is refused as not a spike task", () => {
    const r = spikeStateIn(plugin, { taskType: "refactoring" });

    assert.equal(r.code, 1, `refused with exit 1, stdout ${r.stdout}, stderr ${r.stderr}`);
    assert.match(r.stderr, /spike tasks only, and this task is refactoring/, "the refusal names that the verb is for spike tasks only");
  });

  await t.test("a spike task with no active stage is refused as having nothing to report on", () => {
    const r = spikeStateIn(plugin, { stage: { ...ACTIVE_STAGE, status: "done" } });

    assert.equal(r.code, 1, `refused with exit 1, stdout ${r.stdout}, stderr ${r.stderr}`);
    assert.match(r.stderr, /no stage is active, so there is nothing to report on/, "the refusal names the missing active stage");
  });
});

test("spike-state-extra-argument-is-a-usage-error", (t) => {
  const plugin = spikePlugin(t);
  const repo = makeRepo({ ledger: { taskType: "spike", stage: ACTIVE_STAGE, stages: [{ name: "code-spike-unit", status: "active", explored: [] }] } });
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "task", "spike.json"), JSON.stringify(SPIKE));

  const r = pbFrom(plugin, repo, "spike", "state", "extra");

  assert.notEqual(r.code, 0, `an extra argument is refused, stdout ${r.stdout}`);
  assert.match(r.stderr, /usage: pb spike state/, "the usage line is printed");
});

test("spike-still-opens-no-publish-run", () => {
  const repo = makeRepo({ openTask: false, remote: true });
  assert.equal(pbCli(repo, "unit", "open", "--type", "spike", "--slug", "x").code, 0, "unit open");
  assert.equal(pbCli(repo, "run", "open", "--kind", "code").code, 0, "run open");
  const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo.dir, encoding: "utf8", env: cliEnv() }).trim();
  const configText = readFileSync(join(repo.dir, ".pairingbuddy", "test-config.json"), "utf8");
  const ledgerPath = join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json");
  writeLedger(ledgerPath, withIntake({
    ...readLedger(ledgerPath),
    taskType: "spike",
    task: "Task A",
    configHash: createHash("sha256").update(configText).digest("hex"),
    stage: { name: "code-spike-document", status: "done", runId: "wf_2", attempt: 1, startedAt: null },
    stages: ["code-spike-unit", "code-spike-document"].map((name) => ({ name, status: "done", attempt: 1 })),
    gates: { "G:unit": { source: "auto" }, "G:task-end": { source: "auto" } },
    tests: { full: { stage: "code-spike-document", attempt: 1, passed: true, red: false, runs: [], head } },
  }));

  const ended = pbCli(repo, "task", "end");
  const printed = pbJson(ended.stdout || "{}");
  const { action } = pbJson(pbCli(repo, "status", "--action").stdout);

  assert.equal(ended.code, 0, `task end succeeds, stderr ${ended.stderr}`);
  assert.equal(printed.closed, "kept-local", "a spike's task end reports the unit closed");
  assert.doesNotMatch(action ?? "", /run open --kind publish/, "after a spike task ends, the next action names no publish run");
});
