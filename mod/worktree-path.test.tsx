// Scenario worktree-path-shown: the pane's unit row shows the unit's worktree path so the human can cd there.
import { expect, test } from 'claude-code/testing'
import { paneLines, setupReplay } from './testing/replay'
import { LEDGER_PATH, ROOT, SNAPSHOT_RUNNING, start } from './testing/band'
import { POLL_MS } from './poll'
import { cellsOf } from './testing/big-task'
import { HEAVY } from './testing/time'

const UNIT_JSON = '.pairingbuddy/run/unit.json'
const WORKTREE = '/work/shop/worktrees/feat-pay'

// Serves the open unit's record, with the given worktree path, to the replay.
const serveUnit = (rig: ReturnType<typeof setupReplay>, worktree: string) =>
  rig.served.set(`${ROOT}/${UNIT_JSON}`, JSON.stringify({ unit: 'Pay', branch: 'feat/pay', base: 'main', baseSha: 'abc1234def5678', worktree, tasks: [], commits: [] }))

test('pane unit row shows the worktree path', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  rig.served.set(LEDGER_PATH, JSON.stringify(SNAPSHOT_RUNNING))
  serveUnit(rig, WORKTREE)
  await start($)
  await rig.clock.advance(POLL_MS * 2)

  const lines = await paneLines($)

  const from = lines.findIndex(line => line.startsWith('PLAN'))
  expect(from, `the pane draws the open unit under PLAN: ${JSON.stringify(lines)}`).not.toBe(-1)
  expect(lines.slice(from, from + 3), 'the open unit shows its branch, base and the worktree path to cd to, one row each').toEqual([
    'PLAN     branch feat/pay',
    '         base main',
    `         worktree ${WORKTREE}`,
  ])
})

test('pane worktree path cut with ellipsis inside row limit', HEAVY, async ($, on) => {
  const columns = 40
  const rig = setupReplay(on)
  rig.served.set(LEDGER_PATH, JSON.stringify(SNAPSHOT_RUNNING))
  serveUnit(rig, `${WORKTREE}/a/very/long/nested/path/that/runs/well/past/the/row/limit`)
  await start($)
  await rig.clock.advance(POLL_MS * 2)

  const lines = await paneLines($, { bodyColumns: columns })

  const row = lines.find(line => line.includes('worktree '))
  expect(row, `the unit row names the worktree: ${JSON.stringify(lines)}`).toBeDefined()
  expect(cellsOf(row as string), `the worktree row is cut to fill exactly ${columns} columns: ${row}`).toBe(columns)
  expect(row, 'the cut path is marked by an ellipsis').toMatch(/^ +worktree \/work\/\S*…$/)
})

test('pane unit row without worktree is unchanged', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  rig.served.set(LEDGER_PATH, JSON.stringify(SNAPSHOT_RUNNING))
  rig.served.set(`${ROOT}/${UNIT_JSON}`, JSON.stringify({ unit: 'Pay', branch: 'feat/pay', base: 'main', baseSha: 'abc1234def5678', tasks: [], commits: [] }))
  await start($)
  await rig.clock.advance(POLL_MS * 2)

  const lines = await paneLines($)

  const from = lines.findIndex(line => line.startsWith('PLAN'))
  expect(from, `the pane draws the open unit under PLAN: ${JSON.stringify(lines)}`).not.toBe(-1)
  expect(lines.slice(from, from + 2), 'the unit still shows its branch and base').toEqual(['PLAN     branch feat/pay', '         base main'])
  expect(lines.filter(line => line.includes('worktree')), 'a unit with no worktree shows no worktree row').toEqual([])
})
