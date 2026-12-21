// A single-task run had nothing like /pb-plan: no way to see how it goes about the task, which scenarios and test cases it
// proposed and where each one is. /pb-task writes the task's page (and /pb-plan does, when there is no plan) under the reports
// folder, opens it and says where it is. Inside a plan task, /pb-plan writes it beside the plan page and links the two.
import { expect, test } from 'claude-code/testing'
import { setupPlanReplay, PLAN_FILE } from './testing/replay'
import { LEDGER, ROOT, SNAPSHOT_RUNNING, start } from './testing/band'
import { recordReportCalls } from './testing/report'
import { POLL_MS } from './poll'
import { REPORTS_DIR } from './report'
import { HEAVY } from './testing/time'

const ARTIFACTS = `${ROOT}/.pairingbuddy/run/task/artifacts`
const SCENARIOS_KEY = 'code-scenarios.enumerate-scenarios-and-test-cases.-.r1.a1'
const PLACEHOLDERS_KEY = 'code-tdd.create-test-placeholders.-.r1.a1'
const scenarios = { pb_key: SCENARIOS_KEY, ambiguity: '', notes: '', scenarios: [{ scenario_id: 'totals', description: 'An order sums its lines', test_cases: [{ test_case_id: 'two', description: 'Two lines of 10 and 5 total 15' }, { test_case_id: 'none', description: 'No lines total 0' }] }] }
const row = (id: string, caseId: string) => ({ test_id: id, test_case_id: caseId, scenario_id: 'totals', runner_id: 'node', test_file: 't.test.mjs', test_function: id })
const placeholders = { pb_key: PLACEHOLDERS_KEY, ambiguity: '', commit_subject: '', files_changed: [], tests: [row('sums-two', 'two'), row('sums-none', 'none')] }
const building = {
  ...SNAPSHOT_RUNNING,
  plan: { path: '', title: '' },
  taskType: 'new_feature',
  stage: { name: 'code-tdd', status: 'active', runId: null, attempt: 1, startedAt: SNAPSHOT_RUNNING.stage.startedAt },
  tests: { perTest: { 'sums-two': { red: { stage: 'code-tdd', attempt: 1, done: true, passed: true, exitCodes: [1] } }, 'sums-none': { covered: { stage: 'code-tdd', attempt: 1, done: true } } } },
}

async function singleTask($: any, on: Function, plan?: string) {
  const { rig } = setupPlanReplay(on, plan ?? '')
  if (!plan) rig.served.delete(PLAN_FILE)
  rig.served.set(`${ROOT}/${LEDGER}`, JSON.stringify(plan ? { ...building, plan: { path: 'docs/plans/shop.md', title: 'Task 2: Totals' } } : building))
  rig.served.set(`${ARTIFACTS}/${SCENARIOS_KEY}.json`, JSON.stringify(scenarios))
  rig.served.set(`${ARTIFACTS}/${PLACEHOLDERS_KEY}.json`, JSON.stringify(placeholders))
  const calls = recordReportCalls(on)
  await rig.clock.set(Date.parse(SNAPSHOT_RUNNING.stage.startedAt) + 1000)
  await start($)
  await $.agent.spawn({ prompt: 'p', description: 'pb1 code-tdd GREEN implement-code sums-two r1', subagentType: 'pairingbuddy:implement-code', workflow: { runId: 'wf_1', agentIndex: 1 } })
  await rig.clock.advance(POLL_MS * 2)
  return calls
}

test('pb-task writes the task page with each scenario and test case and its state, opens it and answers with its path', HEAVY, async ($, on) => {
  const { writes, calls } = await singleTask($, on)

  const result: any = await $.command.run({ command: 'pb-task', args: '' })

  expect(writes.length, 'one page is written').toBe(1)
  const [{ path, text }] = writes
  expect(path, 'under the reports folder, named for the task').toMatch(new RegExp(`^${ROOT}/${REPORTS_DIR}/\\d{4}-\\d{2}-\\d{2}-\\d{6}-task\\.html$`))
  expect(text, 'the scenario').toContain('<h3>An order sums its lines</h3>')
  expect(text, 'what is worked on now leads').toMatch(/<strong>Now<\/strong> <span class="pill is-running">● GREEN<\/span> <a href="#now">Two lines of 10 and 5 total 15<\/a>/)
  expect(text, 'a test that passed before any code').toContain('<span class="pill is-done">✓ needed no new code</span>')
  expect(calls.some(c => c.kind === 'run' && c.argv[0] === 'open' && c.argv[1] === path), 'and opens it').toBe(true)
  expect(result?.text).toBe(`Pairing Buddy task: ${path} · opened in your browser`)
})

test('pb-plan with no plan shows the task page instead of saying there is nothing', HEAVY, async ($, on) => {
  const { writes } = await singleTask($, on)

  const result: any = await $.command.run({ command: 'pb-plan', args: '' })

  expect(writes.map(w => w.path.split('-').pop()), 'the task page alone').toEqual(['task.html'])
  expect(result?.text).toBe(`Pairing Buddy task: ${writes[0].path} · opened in your browser`)
})

test('inside a plan task pb-plan writes the task page beside the plan page, and the two link each other', HEAVY, async ($, on) => {
  const plan = ['# Shop', '', '## Tasks', '', '### T1: Cart', '', '- [x] Task 1: Add an item', '- [ ] Task 2: Totals', ''].join('\n')
  const { writes } = await singleTask($, on, plan)

  await $.command.run({ command: 'pb-plan', args: '' })

  const planPage = writes.find(w => w.path.endsWith('-plan.html'))
  const taskPage = writes.find(w => w.path.endsWith('-task.html'))
  expect(Boolean(planPage && taskPage), `both pages: ${writes.map(w => w.path)}`).toBe(true)
  expect(planPage!.text, 'the task being built links to its page').toContain(`<a href="${taskPage!.path.split('/').pop()}">its tests</a>`)
  expect(taskPage!.text, 'and its page links back').toContain(`<a href="${planPage!.path.split('/').pop()}">← the whole plan</a>`)
})

// The report's test part was a wall of text: it now reads from the same artifacts and renderer as the task page.
test('pb-report groups the tests under their scenarios, as the task page does', HEAVY, async ($, on) => {
  const { writes } = await singleTask($, on)

  await $.command.run({ command: 'pb-report', args: '' })

  const text = writes[0]?.text ?? ''
  expect(text, 'the scenario is a group').toContain('<summary><h3>An order sums its lines</h3>')
  expect(text, 'its test case is a row with its state').toContain('<span class="pill is-done">✓ needed no new code</span>')
  expect(text, 'no separate SCENARIOS list').not.toContain('<h2>SCENARIOS</h2>')
})

test('pb-task with no run writes nothing and says plainly there is no task to show', HEAVY, async ($, on) => {
  const { rig } = setupPlanReplay(on, '')
  rig.served.clear()
  const { writes } = recordReportCalls(on)
  await start($)
  await rig.clock.advance(POLL_MS * 2)

  const task: any = await $.command.run({ command: 'pb-task', args: '' })
  const plan: any = await $.command.run({ command: 'pb-plan', args: '' })

  expect(writes, 'nothing is written').toEqual([])
  expect([task?.text, plan?.text]).toEqual(['Pairing Buddy: no task to show yet', 'Pairing Buddy: no plan or task to show yet'])
})
