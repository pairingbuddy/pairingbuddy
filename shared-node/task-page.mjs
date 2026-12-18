// The current task as a page: its goal, how far its tests are, what is worked on now, then each scenario with its test cases
// and their states (shared-node/task-tests.mjs, which the report's TESTS reads too). /pb-task writes it, and /pb-plan writes it
// beside the plan page so the task being built links to it. Pure; no I/O, no node: imports.
import { CONTROLS, CONTROLS_SCRIPT, PAGE_CSS, escape, progressBar } from "./page-design.mjs";
import { TASK_TESTS_CSS, nowHtml, taskTests, testGroupsHtml } from "./task-tests.mjs";
import { countSentence } from "./test-words.mjs";
import { currentStep, stageOf } from "./glance.mjs";
import { goalOf } from "./end-state.mjs";
import { plainName } from "./plain-names.mjs";

const PAGE_OWN_CSS = `header{display:flex;flex-direction:column;gap:8px;padding-bottom:12px;border-bottom:1px solid var(--line)}
header p{color:var(--muted)}
header .back{font-size:.9rem}`;

const BUILD_STEP = "code-tdd";

// The step the run is on, by its plain name, while it is active; none once it is over.
const activeStep = (ledger) => (ledger?.stage?.status === "active" && stageOf(ledger) ? plainName(stageOf(ledger)) ?? stageOf(ledger) : null);

// ledger: the run's ledger; spawns: the session's, which tell the test and step worked on now; tree: the standing scenarios
// (standing-scenarios.mjs scenarioTree); rows: the standing placeholders return's test rows; tests: the test list as pb runs
// it; planHref and planTask: the plan page beside it and the plan task this run builds, when it is one of a plan's.
export function renderTaskPage({ ledger, spawns = [], tree, rows, tests = [], planHref, planTask } = {}) {
  const building = ledger?.stage?.name === BUILD_STEP && ledger?.stage?.status === "active";
  const step = currentStep(spawns, stageOf(ledger));
  const current = building && step ? { item: step.item, phase: step.phase } : null;
  const model = taskTests({ tree, rows, tests: ledger?.tests, current, halted: ledger?.stop ?? null, order: tests });
  const { total, done, covered } = model.counts;
  const goal = goalOf(ledger?.task) || "The current task";
  const back = planHref ? `<p class="back"><a href="${escape(planHref)}">← the whole plan</a>${planTask ? ` · ${escape(planTask)}` : ""}</p>\n` : "";
  // One count, said once: the bar fills done and already passed out of the total, and its label is the pane's sentence.
  const counts = total > 0 ? `${progressBar(done + covered, total, "tests", countSentence({ total, done, covered, settled: !building }))}\n` : "";
  const body = model.groups.length > 0 ? testGroupsHtml(model, { settled: !building }) : `<p class="muted">No scenarios yet: the run lists them in its step “${escape(plainName("code-scenarios"))}”.</p>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Task</title>
<style>
${PAGE_CSS}
${TASK_TESTS_CSS}
${PAGE_OWN_CSS}
</style></head>
<body>
<main>
<header>
${back}<h1>${escape(goal)}</h1>
${counts}${CONTROLS}
</header>
${nowHtml(model, { step: activeStep(ledger) })}
${body}
</main>
${CONTROLS_SCRIPT}
</body></html>`;
}
