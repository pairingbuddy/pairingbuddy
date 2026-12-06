// A stop between stages (pb publish failed for good): the band leads with the same red stop as the pane, naming the step
// that failed, and never says "all steps done".
import { expect, test } from 'claude-code/testing'
import { paneLines, setupReplay } from './testing/replay'
import { LEDGER, SNAPSHOT_RUNNING, bandTexts } from './testing/band'
import { serve } from './testing/big-task'
import { firstGlance } from './testing/glance'
import { HEAVY } from './testing/time'

const STOPPED = {
  ...SNAPSHOT_RUNNING,
  kind: 'publish',
  stage: { ...SNAPSHOT_RUNNING.stage, name: 'pr-draft', status: 'done' },
  stages: [{ name: 'pr-draft', status: 'done' }],
  stop: { code: 'attempt-cap', reason: 'attempt-cap: pb publish failed 3 times, its cap of 3 attempts', seq: 2 },
}

test('a stopped publish reads as stopped in the band too, naming publishing', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  await serve($, rig, { [LEDGER]: STOPPED })

  const lines = await paneLines($, { bodyColumns: 120 })
  const band = (await bandTexts($, { bodyColumns: 120 })).join('')

  expect(firstGlance(lines)[0], JSON.stringify(firstGlance(lines))).toBe('✗ STOPPED · publishing the pull request kept failing')
  expect(band).toContain('✗ STOPPED · publishing the pull request kept failing')
  expect(band).not.toContain('all steps done')
})
