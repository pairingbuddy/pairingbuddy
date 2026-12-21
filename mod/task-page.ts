import type { EngineInterface } from 'claude-code'
import { renderTaskPage } from '../shared-node/task-page.mjs'
import { taskRuns } from '../shared-node/task-runs.mjs'
import { planNow } from '../shared-node/plan-now.mjs'
import { isRun } from '../shared-node/stall.mjs'
import { readInputs, readKeptRuns, readReportLists, sessionHome, type Spawn } from './inputs'
import { fromSnapshot, REPORTS_DIR } from './report'
import { openPlan, planLine, planPageName, stampOf } from './plan-page'
import type { View } from './view'

// The pane's one note line, as mod state. Repeated on purpose: the kit needs the key spelled as literals in the file that
// writes it. PANE_NOTE is also written in ./poll, ./report and ./plan-page and read as noteAtom in register.tsx; keep the copies in step.
const PANE_NOTE = { plugin: 'pairingbuddy', key: 'pane-note' }
// Repeated on purpose: see LAST_RUN in ./report; keep the copies in step.
const LAST_RUN = { plugin: 'pairingbuddy', key: 'last-run' } as const

// The task page's name beside a plan page written at the same moment, which links to it.
export const taskPageName = (now: number) => `${stampOf(now)}-task.html`

// What a /pb-task came to: written (and whether it opened), failed in its own words, or no task to show.
export type TaskOutcome = { path: string; opened: boolean } | { failed: string } | { none: true }

const OPENED = 'opened in your browser'
const NOT_OPENED = "couldn't open it"

// The one line /pb-task answers with (and /pb-plan, with no plan): the page's absolute path, so it can be clicked when the
// open did not work. none: the words for nothing to show.
export function taskLine(outcome: TaskOutcome, none = 'no task to show yet'): string {
  if ('none' in outcome) return `Pairing Buddy: ${none}`
  if ('failed' in outcome) return `Pairing Buddy: ${outcome.failed}`
  return `Pairing Buddy task: ${outcome.path} · ${outcome.opened ? OPENED : NOT_OPENED}`
}

type Written = { path: string } | { failed: string } | { none: true }

// A function declaration, not an arrow: the mod loader rejects an exported arrow taking $ across files.
// Writes the current task's page under the reports folder, named for `now`: the live run's, else the last polled run's, and
// in a task of several runs (a code run and its publish run) the code run's, whose tests they are. planHref and planTask: the
// plan page written beside it and the plan task this run builds, so the page links back. Never throws.
export async function writeTaskPage($: EngineInterface, spawns: Spawn[], now: number, plan: { planHref?: string; planTask?: string } = {}): Promise<Written> {
  try {
    const live = await readInputs($, spawns)
    const snapshot = (await $.state.get(LAST_RUN)).value as Parameters<typeof fromSnapshot>[0]
    const inputs = isRun(live.ledger) ? live : fromSnapshot(snapshot, live)
    if (!inputs.ledger) return { none: true }
    const lists = await readReportLists($, inputs.ledger)
    const runs = taskRuns({ ledger: inputs.ledger, kept: await readKeptRuns($), unitKey: (snapshot as { unit?: { key?: string } } | null)?.unit?.key ?? null, scenarios: lists.scenarios, scenarioTree: lists.scenarioTree, testRows: lists.testRows })
    const code = runs.find((run: { ledger?: { kind?: string } }) => run.ledger?.kind !== 'publish') ?? { ledger: inputs.ledger, scenarioTree: lists.scenarioTree, testRows: lists.testRows }
    // Only the live run's agents say what is worked on now; a finished or kept run has nothing running.
    const own = code.ledger === live.ledger && isRun(live.ledger)
    // The scenarios as the task first stood and its newest test rows, as the report reads them.
    const html = renderTaskPage({
      ledger: code.ledger,
      spawns: own ? spawns : [],
      tree: runs.map((run: { scenarioTree?: unknown }) => run.scenarioTree).find(Boolean) ?? code.scenarioTree,
      rows: [...runs].reverse().map((run: { testRows?: unknown }) => run.testRows).find(Boolean) ?? code.testRows,
      tests: own ? inputs.tests : [],
      ...plan,
    })
    const path = `${await sessionHome($)}/${REPORTS_DIR}/${taskPageName(now)}`
    try {
      await $.fs.write(path, html)
    } catch {
      return { failed: "couldn't write the task page" }
    }
    return { path }
  } catch {
    return { failed: "couldn't show the task" }
  }
}

// What /pb-plan answers. With a plan: the plan page, and the task being built written beside it, which its row links to.
// With none: the task page, so a single-task run has a page too.
export async function showPlan($: EngineInterface, spawns: Spawn[], view: View, planPath: string | null, now: number): Promise<string> {
  if (!view.plan) return taskLine(await openTaskPage($, spawns, now), 'no plan or task to show yet')
  // Only a task the plan page draws as running now (the pane's own rule, planNow) gets the link and so its page.
  const drawn = planNow({ units: view.plan.units, states: view.planStates ?? [], open: view.planOpen, openPr: view.planOpenPr, building: view.planBuilding, publishing: view.planPublishing === true, planPath: planPath ?? view.planPath, waiting: view.planWaiting ?? [], cap: view.planCap })
  const task = view.planBuilding && drawn.now?.task != null ? await writeTaskPage($, spawns, now, { planHref: planPageName(now), planTask: view.planBuilding }) : null
  const taskPage = task && 'path' in task ? task.path.split('/').pop() : undefined
  return planLine(await openPlan($, view, planPath, now, taskPage))
}

// Writes the task page and opens it. Never throws: a failure is the pane note, in its own words.
export async function openTaskPage($: EngineInterface, spawns: Spawn[], now: number): Promise<TaskOutcome> {
  const written = await writeTaskPage($, spawns, now)
  if (!('path' in written)) {
    if ('failed' in written) await $.state.set(PANE_NOTE, written.failed)
    return written
  }
  // `open` is the macOS opener, as /pb-report uses it; elsewhere the page is written but nothing opens it.
  let opened = false
  try {
    opened = (await $.process.run(['open', written.path])).exitCode === 0
  } catch {
    // A rejected run counts as not opened.
  }
  await $.state.set(PANE_NOTE, `wrote ${written.path.split('/').pop()} · ${opened ? OPENED : NOT_OPENED}`)
  return { path: written.path, opened }
}
