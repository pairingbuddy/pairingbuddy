// Scenario worktree-path-shown: the pane's unit row shows the unit's worktree path so the human can cd there.
import { expect, test } from 'claude-code/testing'
import { paneLines, setupReplay } from './testing/replay'
import { LEDGER_PATH, ROOT, SNAPSHOT_RUNNING, start } from './testing/band'
import { POLL_MS } from './poll'

const UNIT_JSON = '.pairingbuddy/run/unit.json'
const WORKTREE = '/work/shop/worktrees/feat-pay'

test('pane unit row shows the worktree path', async ($, on) => {
  const rig = setupReplay(on)
  rig.served.set(LEDGER_PATH, JSON.stringify(SNAPSHOT_RUNNING))
  rig.served.set(`${ROOT}/${UNIT_JSON}`, JSON.stringify({ unit: 'Pay', branch: 'feat/pay', base: 'main', baseSha: 'abc1234def5678', worktree: WORKTREE, tasks: [], commits: [] }))
  await start($)
  await rig.clock.advance(POLL_MS * 2)

  const lines = await paneLines($)

  const from = lines.findIndex(line => line.startsWith('PLAN'))
  expect(from, `the pane draws the open unit under PLAN: ${JSON.stringify(lines)}`).not.toBe(-1)
  expect(lines.slice(from, from + 3),'the open unit shows its branch, base and the worktree path to cd to, one row each').toEqual([
    'PLAN     branch feat/pay',
    '         base main',
    `         worktree ${WORKTREE}`,
  ])
})

test('pane worktree path cut with ellipsis inside row limit', () => {
  throw new Error('not implemented')
})

test('pane unit row without worktree is unchanged', () => {
  throw new Error('not implemented')
})
