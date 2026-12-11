// Scenario no-repeat: one fact is shown in one place. While the pane is shown, the band below it says nothing the pane
// already says (the task, the step, the time, the questions); with the pane closed, the band leads with the task.
import { expect, test } from 'claude-code/testing'
import { PLAN_PATH, paneLines, setupPlanReplay } from './testing/replay'
import { BAND, LEDGER_PATH, SNAPSHOT_RUNNING, isSeparatorRule, start } from './testing/band'
import { PANE_ID } from './pane-open'
import { POLL_MS } from './poll'
import { facts, repeatedFact } from './testing/no-repeat'
import { HEAVY } from './testing/time'

type Harness = Parameters<typeof paneLines>[0]
type On = Parameters<typeof setupPlanReplay>[0]

const TASK_TITLE = 'Task 32: Fetch the dependencies from the lockfile alone'
const PLAN = ['# Build speed', '', '## Tasks', '', '### TB12: CI stack 4: image build cost', '', `- [ ] ${TASK_TITLE}`, ''].join('\n')

async function screen($: Harness, on: On, paneShown: boolean) {
  const { rig } = setupPlanReplay(on, PLAN)
  on('ui.panes', () => ({ value: paneShown ? [{ id: PANE_ID, title: 'Pairing Buddy', isShown: true, isFocused: false, isPlaced: true }] : [] }))
  rig.served.set(LEDGER_PATH, JSON.stringify({ ...SNAPSHOT_RUNNING, task: `${TASK_TITLE}.\n\nSteps follow.`, plan: { path: PLAN_PATH, title: TASK_TITLE } }))
  await start($)
  await rig.clock.advance(POLL_MS * 2)
  const pane = await paneLines($, { bodyColumns: 120 })
  const band = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 120 }, surface: 'terminal' })
  const texts = (await band.findAll({ type: 'Text' })).filter((node: any) => !isSeparatorRule(node)).map((node: any) => node.text as string)
  await band.unmount()
  return { pane, band: texts.join('') }
}


test('with-the-pane-shown-the-band-repeats-nothing-the-pane-says', HEAVY, async ($, on) => {
  const { pane, band } = await screen($, on, true)
  const paneText = pane.join('\n')
  expect(band, 'the task is on GOAL').not.toContain('Task 32')
  for (const fact of facts(band)) expect(paneText.includes(fact), `the band repeats "${fact}"`).toBe(false)
})

test('with-the-pane-closed-the-band-leads-with-the-task', HEAVY, async ($, on) => {
  const { band } = await screen($, on, false)
  expect(band.startsWith(`${TASK_TITLE} · TB12`), band).toBe(true)
})

test('the-pane-s-why-row-opens-on-what-the-stop-bar-does-not-already-say', HEAVY, async ($, on) => {
  const { rig } = setupPlanReplay(on, PLAN)
  on('ui.panes', () => ({ value: [] }))
  const stop = { code: 'step-failed', seq: 9, reason: 'step-failed', why: 'build test by test: GREEN for fixture-x was refused 3 times', detail: 'GREEN for fixture-x was refused 3 times, so the stage stopped. The last refusal: test fixture-x is not GREEN: exit 1', options: ['Read the refusal.'] }
  rig.served.set(LEDGER_PATH, JSON.stringify({ ...SNAPSHOT_RUNNING, task: TASK_TITLE, plan: { path: PLAN_PATH, title: TASK_TITLE }, stop }))
  await start($)
  await rig.clock.advance(POLL_MS * 2)
  const pane = (await paneLines($, { bodyColumns: 160 })).join('\n')
  expect(pane, 'the bar says why').toContain('GREEN for fixture-x was refused 3 times')
  expect(pane.split('GREEN for fixture-x was refused 3 times').length - 1, `said once: ${pane}`).toBe(1)
  expect(pane, 'WHY says what is new').toContain('The last refusal: test fixture-x is not GREEN')
})

test('the-pane-names-the-task-and-its-tracer-once-each', HEAVY, async ($, on) => {
  const { pane } = await screen($, on, true)
  const text = pane.join('\n')
  const count = (needle: string) => text.split(needle).length - 1
  expect(count('Fetch the dependencies from the lockfile alone'), `the task's title is on GOAL alone: ${text}`).toBe(1)
  expect(text, 'PLAN still marks where the task sits').toMatch(/▸ Task 32\b/)
  expect(count('CI stack 4: image build cost'), `the tracer's name is on PLAN alone: ${text}`).toBeLessThanOrEqual(1)
})


test('within-the-pane-no-fact-is-shown-on-two-rows-at-any-height', HEAVY, async ($, on) => {
  const { rig } = setupPlanReplay(on, PLAN)
  on('ui.panes', () => ({ value: [{ id: PANE_ID, title: 'Pairing Buddy', isShown: true, isFocused: false, isPlaced: true }] }))
  rig.served.set(LEDGER_PATH, JSON.stringify({ ...SNAPSHOT_RUNNING, task: TASK_TITLE, plan: { path: PLAN_PATH, title: TASK_TITLE } }))
  await start($)
  await rig.clock.advance(POLL_MS * 2)
  for (const room of [undefined, 40, 24, 16, 12]) {
    const repeat = repeatedFact(await paneLines($, { bodyColumns: 160, ...(room === undefined ? {} : { room }) }))
    expect(repeat, `room ${room}: ${JSON.stringify(repeat)}`).toBeUndefined()
  }
})
