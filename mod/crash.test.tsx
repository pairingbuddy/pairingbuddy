// Scenario pb-crash: a pb verb failed with a bug in pb. The pane and the band show the red stopped state with the verb and
// what pb said, never "working" while nothing can move.
import { expect, test } from 'claude-code/testing'
import { paneLines, setupReplay } from './testing/replay'
import { LEDGER, SNAPSHOT_RUNNING, bandTexts } from './testing/band'
import { serve } from './testing/big-task'
import { firstGlance } from './testing/glance'
import { HEAVY } from './testing/time'

const CRASH = '.pairingbuddy/run/task/crash.json'
const crash = { verb: 'gate eval', message: 'refusing to write invalid ledger', at: '2026-11-14T10:00:20.000Z' }
const BETWEEN = { ...SNAPSHOT_RUNNING, stage: { ...SNAPSHOT_RUNNING.stage, status: 'done' } }

test('a pb crash reads as stopped, with the verb and what pb said, not as working', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  await serve($, rig, { [LEDGER]: BETWEEN, [CRASH]: crash })

  const lines = await paneLines($, { bodyColumns: 120 })
  const band = (await bandTexts($, { bodyColumns: 120 })).join('')

  expect(firstGlance(lines)[0], JSON.stringify(firstGlance(lines))).toBe('✗ STOPPED · pb gate eval crashed')
  expect(lines.join('\n'), 'WHY says what pb said').toContain('refusing to write invalid ledger')
  expect(band).toContain('✗ STOPPED · pb gate eval crashed')
  expect(band).not.toContain('between steps')
})
