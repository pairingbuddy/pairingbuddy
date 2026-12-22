// Scenario pb-changed: the plugin checkout moved under a running session, so the session runs one pb build and the CLI
// it calls another, and pb left .pairingbuddy/pb-changed.json (shared-node/session-build.mjs). The pane and the band say
// it in one short line, and the fix is the restart.
import { expect, test } from 'claude-code/testing'
import { BAND, LEDGER_PATH, ROOT, SNAPSHOT_RUNNING, bandRowTexts, start } from './testing/band'
import { paneLines } from './testing/replay'
import { firstGlance } from './testing/glance'
import { HEAVY } from './testing/time'
import { RESTART_FIX, RESTART_HEAD } from '../shared-node/build-drift.mjs'
import { FIX_LINES_MOST } from './pane'

const MARKER_PATH = `${ROOT}/.pairingbuddy/pb-changed.json`
const MARKER = { sessionId: 's1', from: '1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', to: '2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', at: '2026-12-18T10:00:00.000Z' }

function engineWithMarker(on: Function) {
  const files = new Map<string, string>([[LEDGER_PATH, JSON.stringify(SNAPSHOT_RUNNING)], [MARKER_PATH, JSON.stringify(MARKER)]])
  on('session.root', () => ({ value: ROOT }))
  on('session.start', () => ({ cwd: ROOT }))
  on('command.register', (_: unknown, e: { name: string }) => ({ value: { command: e.name } }))
  on('ui.open', () => ({ value: { isPlaced: false } }))
  on('fs.read', (_: unknown, e: { path: string }) => (files.has(e.path) ? { value: files.get(e.path) } : { deny: `ENOENT ${e.path}` }))
  on('fs.exists', (_: unknown, e: { path: string }) => ({ value: files.has(e.path) }))
  on('fs.list', () => ({ value: [] }))
  on('fs.stat', (_: unknown, e: { path: string }) => (files.has(e.path) ? { value: { kind: 'file', size: files.get(e.path)!.length, mtimeMs: 0, isLink: false } } : { deny: `ENOENT ${e.path}` }))
}

const RESTART_BAR = `${RESTART_HEAD} · pb changed under this session (1111111 → 2222222)`
const FIX = `fix: ${RESTART_FIX}`

test('the pane tops with the restart in the stop colour, its fix right under it, above FOR YOU and GOAL, said once', HEAVY, async ($, on) => {
  engineWithMarker(on)
  await start($)

  const lines = await paneLines($, { bodyColumns: 120 })
  const firstRow = lines.findIndex(line => /^(FOR YOU|GOAL|STATUS)/.test(line))

  expect(lines[0].trim()).toBe(RESTART_BAR)
  expect(lines.slice(1, firstRow).map(line => line.trim()).join(' ')).toBe(FIX)
  expect(lines.join(' ').split('/restart').length - 1, 'the fix is said once').toBe(1)
  expect(firstGlance(lines)[0]).toBe(RESTART_BAR)
})

test('a narrow pane keeps the fix under the bar within its bound, cut with an ellipsis', HEAVY, async ($, on) => {
  engineWithMarker(on)
  await start($)

  const lines = await paneLines($, { bodyColumns: 30 })
  const firstRow = lines.findIndex(line => /^(FOR YOU|GOAL|STATUS)/.test(line))
  const fix = lines.slice(lines.findIndex(line => line.trim().startsWith('fix:')), firstRow)

  expect(fix.length).toBeLessThanOrEqual(FIX_LINES_MOST)
  expect(fix.join(' ').trim().endsWith('…')).toBe(true)
})

test('the band carries "⚠ restart needed" first, with the fix under it', HEAVY, async ($, on) => {
  engineWithMarker(on)
  await start($)

  const band = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 200 }, surface: 'terminal' })
  const rows = await bandRowTexts(band)
  await band.unmount()
  const text = rows.join('\n')

  expect(text.startsWith(RESTART_HEAD), `the band leads with the restart: ${text}`).toBe(true)
  expect(text).toContain(RESTART_BAR)
  expect(text.indexOf('fix: Run /restart')).toBeGreaterThan(text.indexOf(RESTART_BAR))
})
