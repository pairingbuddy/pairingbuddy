// Scenario: one source per fact (ARCHITECTURE.md, the third principle). Each fact pb acts on lives in one place and is read
// through one function. The structural tests grep the code: only that function reads the source. The behaviour tests
// cover the facts that drifted live.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { readLedger } from "../../shared-node/ledger.mjs";
import { ROOT, runGate } from "./gate-harness.mjs";
import { CONFIG, makeLedger, stageCall, withPlugin, withRepo } from "./workflow-fixture.mjs";

const CODE_DIRS = ["cli", "shared-node", "hooks", "mod", "workflows-src"];

// Every source file pb runs, by path relative to the repo, with its text. Tests and generated bundles are left out.
function sources() {
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!["node_modules", "testing", "fixtures", "assets"].includes(entry.name)) walk(path);
      } else if (/\.(mjs|ts|tsx)$/.test(entry.name) && !/\.test\./.test(entry.name)) {
        files.push({ path, text: readFileSync(join(ROOT, path), "utf8") });
      }
    }
  };
  CODE_DIRS.forEach(walk);
  return files;
}

const SOURCES = sources();

// The files whose text matches pattern.
const readersOf = (pattern) => SOURCES.filter(({ text }) => pattern.test(text)).map(({ path }) => path).sort();

// ---------- the task text ----------

test("the task text: only stage-args.mjs hands a stage its task, from the ledger", () => {
  assert.deepEqual(readersOf(/withoutFailing\(ledger\.task\)/), ["shared-node/stage-args.mjs"]);
  assert.deepEqual(readersOf(/Wrong attempt for|Wrong pluginRoot for|Placeholder task for/), [], "pb fills attempt, pluginRoot and task, so the gate refuses none of them");
});

const startPayload = (dir, args) => stageCall(dir, CONFIG, args);
const updated = (result) => JSON.parse(result.stdout).hookSpecificOutput;

test("the task text: a stage starts on the ledger's task, whatever the session relayed", async () => {
  await withPlugin({}, async (plugin) => {
    await withRepo({ ledger: { ...makeLedger(), task: "Task 23: round half up" } }, async (repo) => {
      const result = await runGate(startPayload(repo.dir, { attempt: 7, pluginRoot: "/elsewhere", task: { description: "Task 23: an older wording the session kept" } }), { pluginRoot: plugin });

      const out = updated(result);
      assert.equal(out.permissionDecision, "allow", result.stdout);
      assert.deepEqual(out.updatedInput.args, { attempt: 1, pluginRoot: plugin, task: { description: "Task 23: round half up" } });
      assert.equal(readLedger(repo.ledgerPath).stage.attempt, 1, "the attempt is pb's own");
    });
  });
});

test("the task text: with a human present the start still asks, carrying pb's args", async () => {
  await withPlugin({}, async (plugin) => {
    await withRepo({ ledger: { ...makeLedger(), task: "Task 23: round half up" } }, async (repo) => {
      const result = await runGate({ ...startPayload(repo.dir, {}), permission_mode: "default" }, { pluginRoot: plugin });

      const out = updated(result);
      assert.equal(out.permissionDecision, "ask", result.stdout);
      assert.equal(out.updatedInput.args.task.description, "Task 23: round half up");
    });
  });
});

test("the task text: a run that stored none keeps the session's first task in the ledger, and hands on that", async () => {
  await withPlugin({}, async (plugin) => {
    await withRepo({ ledger: { ...makeLedger(), task: "" } }, async (repo) => {
      const result = await runGate(startPayload(repo.dir, { task: { description: "Fix the rounding" } }), { pluginRoot: plugin });

      assert.equal(updated(result).updatedInput.args.task.description, "Fix the rounding");
      assert.equal(readLedger(repo.ledgerPath).task, "Fix the rounding");
    });
  });
});
