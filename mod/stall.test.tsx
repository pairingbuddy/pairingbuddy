// Scenario stall: with no human, the session ended its turn on a step that was its own, after the Stop hook told it again
// as often as it tells. The pane and the band say WAITING FOR YOU with the step it stopped on and what the human does,
// until the run moves past it.
import { expect, test } from 'claude-code/testing'
import { paneLines, setupReplay } from './testing/replay'
import { LEDGER, SNAPSHOT_RUNNING, bandTexts } from './testing/band'
import { serve } from './testing/big-task'
import { firstGlance } from './testing/glance'
import { HEAVY } from './testing/time'

const PUBLISH = 'Every stage and gate is done and G:publish is approved. Run node /x/cli/pb.mjs publish.'
// Every step done, nothing running: the session stopped where it should have published.
const between = { ...SNAPSHOT_RUNNING, stage: { ...SNAPSHOT_RUNNING.stage, status: 'done' } }
const stalled = { ...between, stalls: [{ action: PUBLISH, at: '2026-11-14T10:00:20.000Z', session: 's-1', seq: between.seq }] }

test('a stall the ledger last recorded reads as waiting for you, with the step and what to do', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  await serve($, rig, { [LEDGER]: stalled })

  const lines = await paneLines($, { bodyColumns: 120 })
  const band = (await bandTexts($, { bodyColumns: 120 })).join('')

  expect(firstGlance(lines)[0]).toBe('⏸ WAITING FOR YOU · the session stalled at: pb publish')
  expect(lines.join('\n')).toContain('Tell it to go on, or say why it should not.')
  expect(band, 'the band').toContain('WAITING FOR YOU')
})

test('with a unit open and no run, the stall kept for the unit reads as waiting for you', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  const unit = { branch: 'feat/x', baseSha: 'abc', tasks: [{ title: 'Task 1', stages: ['code-config'] }] }
  const stall = { action: 'A unit is open with no run. Run node /x/cli/pb.mjs status --action.', at: '2026-11-14T10:00:20.000Z', session: 's-1', unit: 'feat/x 1' }
  await serve($, rig, { '.pairingbuddy/run/unit.json': unit, '.pairingbuddy/run/stall.json': stall })

  const lines = await paneLines($, { bodyColumns: 120 })

  expect(firstGlance(lines)[0]).toBe('⏸ WAITING FOR YOU · the session stalled at: pb status')
  expect(lines.join('\n')).toContain('Tell it to go on, or say why it should not.')
})

test('after a publish, with no unit open, the stall kept between units reads as waiting for you', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  const action = 'The unit is published and the plan has tasks left: open the next unit. Run node /x/cli/pb.mjs plan next docs/plan.md, then open the run for its next task, "Task 2", as it says, and go on with the plan.'
  const stall = { action, at: '2026-11-14T10:00:20.000Z', session: 's-1', unit: 'between units' }
  await serve($, rig, { '.pairingbuddy/run/stall.json': stall })

  const lines = await paneLines($, { bodyColumns: 120 })
  const band = (await bandTexts($, { bodyColumns: 120 })).join('')

  expect(firstGlance(lines)[0]).toBe('⏸ WAITING FOR YOU · the session stalled at: open the next unit')
  expect(lines.join('\n')).toContain('Tell it to go on, or say why it should not.')
  expect(band, 'the band').toContain('WAITING FOR YOU')
})
