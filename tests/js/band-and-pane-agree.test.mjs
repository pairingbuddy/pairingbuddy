// Task 114: band and pane STATUS use one phrase for the same state at the end of the code run and in the publish run.
//
// The band and the pane both read mod/view.ts. Node cannot load it as is (its extensionless './pane' import is a tsx module), so
// the test stands a stub in for './pane', which keeps only the wording of STATUS_LOOKS the band and STATUS text read, and loads
// the real buildView.
import { registerHooks } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import contract from "../../shared-node/stages-contract.mjs";
import { graphFor } from "../../shared-node/stage-graph.mjs";

const LOOKS = {
  needsYou: { mark: "▲", head: "▲ NEEDS YOU", bandHead: "▲ NEEDS YOU", sep: " · " },
  stopped: { mark: "✕", head: "✕ STOPPED", bandHead: "✕ STOPPED", sep: " · " },
  done: { mark: "✓", head: "✓ DONE", bandHead: "✓ DONE", sep: " · " },
  working: { mark: "●", head: "● working", bandHead: "●", sep: " · " },
  quiet: { mark: "○", head: "○", bandHead: "○", sep: " " },
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "./pane") return { url: `data:text/javascript,export const QUESTION_COLOUR = "blue";export const STATUS_LOOKS = ${encodeURIComponent(JSON.stringify(LOOKS))}`, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});

const TASK_TYPE = "config_change";
const OPEN_UNIT = { id: "unit-1" };

const stagesOf = (status) => graphFor(contract, TASK_TYPE).stages.map((name) => ({ name, status }));

// A live code run whose every stage is done: no stage is active, so the run is between steps with nothing left to do.
const endOfCodeLedger = () => {
  const stages = stagesOf("done");
  return { kind: "code", taskType: TASK_TYPE, stages, stage: { ...stages.at(-1) }, gates: {}, stop: null, needsHuman: null };
};

const inputsFor = (ledger) => ({ ledger, spawns: [], calls: [], tests: [], testsComplete: false, now: Date.parse("2026-11-16T10:05:00.000Z"), unit: OPEN_UNIT });

const bandText = (view) => view.band.map((segment) => segment.text).join(" | ");

test("end-of-code-run-same-phrase", async () => {
  const { buildView } = await import("../../mod/view.ts");

  const view = buildView(inputsFor(endOfCodeLedger()));

  const band = bandText(view);
  const status = view.status.what ?? "";
  assert.match(status, /pull request/i, `STATUS names writing the pull request as the next step, got: ${status}`);
  assert.match(band, /pull request/i, `the band names writing the pull request as the next step, got: ${band}`);
  assert.doesNotMatch(band, /all steps done/, `the band does not say all steps done while STATUS says working, got: ${band}`);
  assert.doesNotMatch(status, /all steps done/, `STATUS does not say all steps done, got: ${status}`);
});

test("publish-run-status-not-working-all-done", async () => {
  const { buildView } = await import("../../mod/view.ts");
  const ledger = { ...endOfCodeLedger(), kind: "publish" };

  const view = buildView(inputsFor(ledger));

  const band = bandText(view);
  const status = view.status.what ?? "";
  assert.doesNotMatch(status, /all steps done/, `STATUS never reads 'working · all steps done' in the publish run, got: ${status}`);
  assert.equal(view.rows.now, status, `the band's NOW phrase and STATUS give the same phrase, band: ${band}, STATUS: ${status}`);
  assert.doesNotMatch(band, /all steps done/, `the band does not say all steps done in the publish run, got: ${band}`);
});

test("mid-run-working-status-unchanged", async () => {
  const { buildView } = await import("../../mod/view.ts");
  const stages = stagesOf("done");
  stages[1] = { ...stages[1], status: "active" };
  const ledger = { kind: "code", taskType: TASK_TYPE, stages, stage: { ...stages[1], attempt: 1, startedAt: "2026-11-16T10:00:30.000Z" }, gates: {}, stop: null, needsHuman: null };

  const view = buildView(inputsFor(ledger));

  const band = bandText(view);
  assert.equal(view.status.state, "working", `STATUS says working while a stage runs, got: ${view.status.state}`);
  assert.equal(view.running, true, "the view shows the stage as running");
  assert.doesNotMatch(band, /pull request/i, `the band does not jump ahead to the pull request mid-run, got: ${band}`);
  assert.doesNotMatch(view.status.what ?? "", /pull request/i, `STATUS does not jump ahead to the pull request mid-run, got: ${view.status.what}`);
});
