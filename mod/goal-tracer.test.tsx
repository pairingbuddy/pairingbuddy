// Scenario goal-tracer: in a plan with tracer bullets, the pane's GOAL and the band's first row lead with the task being
// built, then the tracer's id as a short tail, the first thing cut; a plan with no tracer heading shows the task alone.
import { expect, test } from 'claude-code/testing'
import { PLAN_PATH, paneLines, setupPlanReplay } from './testing/replay'
import { BAND, LEDGER_PATH, SNAPSHOT_RUNNING, isSeparatorRule, start } from './testing/band'
import { POLL_MS } from './poll'
import { HEAVY } from './testing/time'

type Harness = Parameters<typeof paneLines>[0]
type On = Parameters<typeof setupPlanReplay>[0]

const TASK_TITLE = 'Task 32: Fetch the dependencies from the lockfile alone in the image builds'
const TRACED = [
  '# Build speed', '', '## Tasks', '',
  '### TB12: CI stack 4: image build cost on pull requests (candidate)', '',
  `- [ ] ${TASK_TITLE}`, '',
].join('\n')

async function showGoal($: Harness, on: On, planText: string, columns: number) {
  const { rig } = setupPlanReplay(on, planText)
  rig.served.set(LEDGER_PATH, JSON.stringify({ ...SNAPSHOT_RUNNING, task: `${TASK_TITLE}.\n\nSteps follow.`, plan: { path: PLAN_PATH, title: TASK_TITLE } }))
  await start($)
  await rig.clock.advance(POLL_MS * 2)
  const lines = await paneLines($, { bodyColumns: columns })
  const goalAt = lines.findIndex(line => line.startsWith('GOAL'))
  const statusAt = lines.findIndex(line => line.startsWith('STATUS'))
  const band = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: columns }, surface: 'terminal' })
  const [first] = (await band.findAll({ type: 'Text' })).filter((node: any) => !isSeparatorRule(node))
  await band.unmount()
  return { goal: lines.slice(goalAt, statusAt), band: (first as any).text as string }
}

test('at-120-columns-the-goal-leads-with-the-task-and-the-tracer-id-follows', HEAVY, async ($, on) => {
  const { goal, band } = await showGoal($, on, TRACED, 120)
  expect(goal[0].startsWith(`GOAL     ${TASK_TITLE}`), goal[0]).toBe(true)
  expect(goal.join(' ').replace(/\s+/g, ' ')).toContain(`${TASK_TITLE} · TB12`)
  expect(goal.join(' '), 'the tracer name is left to /pb-plan').not.toContain('CI stack 4')
  expect(band, band).toBe(`${TASK_TITLE} · TB12`)
})

test('at-80-columns-the-tracer-tail-is-cut-first-and-the-task-leads-the-band', HEAVY, async ($, on) => {
  const { goal, band } = await showGoal($, on, TRACED, 80)
  expect(goal.length, 'GOAL keeps to two lines').toBe(2)
  expect(goal[0].startsWith('GOAL     Task 32: Fetch'), goal[0]).toBe(true)
  expect(band.startsWith('Task 32: Fetch the dependencies'), band).toBe(true)
  expect(band, 'no room left for the tail').not.toContain('TB12')
  expect([...band].length, 'the band row fits beside the control').toBeLessThanOrEqual(76)
})

test('at-120-columns-a-goal-on-one-line-has-the-task-description-gist-under-it', HEAVY, async ($, on) => {
  const { goal } = await showGoal($, on, TRACED, 120)
  expect(goal.length, 'GOAL keeps to two lines').toBe(2)
  expect(goal[1].trim(), goal[1]).toBe('Steps follow.')
})

const UNTRACED = ['# Build speed', '', '## Tasks', '', `- [ ] ${TASK_TITLE}`, ''].join('\n')

for (const columns of [80, 120]) {
  test(`with-no-tracer-heading-over-the-task-the-goal-is-the-task-alone-at-${columns}-columns`, HEAVY, async ($, on) => {
    const { goal, band } = await showGoal($, on, UNTRACED, columns)
    expect(goal[0].startsWith('GOAL     Task 32: Fetch'), goal[0]).toBe(true)
    expect(band.startsWith('Task 32: Fetch'), band).toBe(true)
  })
}
