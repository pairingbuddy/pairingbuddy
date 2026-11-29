// Task 114: a stage skipped because its answer was preset is named as skipped in the band, the pane STEPS and the report,
// never as next or not reached.
import { registerHooks } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import contract from "../../shared-node/stages-contract.mjs";
import { graphFor, nextStage } from "../../shared-node/stage-graph.mjs";

const TASK_TYPE = "config_change";

// The band's "between steps · next: ..." names the stage nextStage picks, so the rule is tested where it lives.
test("between-steps-skips-preset-intake", () => {
  const graph = graphFor(contract, TASK_TYPE);
  const [intake, firstReal] = graph.stages;
  const ledger = { taskType: TASK_TYPE, stages: [{ name: intake, status: "skipped" }], stage: { name: intake, status: "skipped" } };

  const next = nextStage(graph, ledger);

  assert.equal(intake, "intake", "the graph starts with intake");
  assert.equal(next, firstReal, `with intake skipped the next step is ${firstReal}, not ${next}`);
});

// The pane's STEPS rows come from mod/view.ts. Node cannot load it as is (its extensionless './pane' import is a tsx module), so the
// test stands a stub in for './pane', which STEPS does not use, and loads the real stepLines.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "./pane") return { url: "data:text/javascript,export const QUESTION_COLOUR = 0;export const STATUS_LOOKS = {}", shortCircuit: true };
    return nextResolve(specifier, context);
  },
});

test("steps-list-marks-intake-skipped", async () => {
  const { stepLines } = await import("../../mod/view.ts");
  const ledger = { taskType: TASK_TYPE, stages: [{ name: "intake", status: "skipped" }], stage: { name: "intake", status: "skipped" } };

  const live = stepLines(ledger).find((line) => line.includes("work out the task type"));
  const atSignOff = stepLines(ledger, true).find((line) => line.includes("work out the task type"));

  assert.match(live, /skipped/i, `the STEPS row for intake reads as skipped while the run is live, got: ${live}`);
  assert.doesNotMatch(live, /^○/, `a skipped intake is not a pending open circle, got: ${live}`);
  assert.match(atSignOff, /skipped/i, `the STEPS row for intake still reads as skipped at sign-off, got: ${atSignOff}`);
  assert.doesNotMatch(atSignOff, /^○/, `a skipped intake is not a pending open circle at sign-off, got: ${atSignOff}`);
});

// The report's STEPS table comes from shared-node/report.mjs: a stage skipped for a preset answer has a record with no start.
test("report-lists-intake-as-skipped", async () => {
  const { renderReport } = await import("../../shared-node/report.mjs");
  const { rowsOf, sectionOf } = await import("./report-fixture.mjs");
  const at = (clock) => `2026-11-16T${clock}.000Z`;
  const ledger = {
    kind: "code",
    taskType: TASK_TYPE,
    runId: "code-run",
    task: "Change a setting.",
    stage: { name: "code-scenarios", status: "done", attempt: 1, startedAt: at("10:00:30") },
    stages: [{ name: "intake", status: "skipped" }, { name: "code-scenarios", status: "done", attempt: 1, startedAt: at("10:00:30") }],
    gates: {},
    tests: {},
    commits: [],
    spend: { agents: 1, tokens: 1, tokensKnown: true },
    stop: null,
    needsHuman: null,
    fixes: { rollbacks: [] },
  };

  const html = renderReport({ runs: [{ ledger, endedAt: at("10:05:00") }], spawns: [], commits: [], changed: [] });

  const intake = rowsOf(sectionOf(html, "STEPS")).find((row) => row[0] === "work out the task type");
  assert.ok(intake, "the STEPS table lists the intake step");
  assert.match(intake.join(" "), /skipped/i, `the report lists a skipped intake as skipped, got: ${intake.join(" | ")}`);
  assert.doesNotMatch(intake.join(" "), /not reached/, `the report does not call a skipped intake not reached, got: ${intake.join(" | ")}`);
});

test("unskipped-stage-still-next", () => {
  const graph = graphFor(contract, TASK_TYPE);
  const [intake] = graph.stages;
  const ledger = { taskType: TASK_TYPE, stages: [], stage: { name: intake, status: "pending" } };

  const next = nextStage(graph, ledger);

  assert.equal(next, intake, `with nothing run and nothing preset the first stage is next, got: ${next}`);
});
