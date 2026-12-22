// Scenario pb-changed: the plugin checkout moved under a running session, so the session runs one pb build and the CLI
// it calls another, and pb left .pairingbuddy/pb-changed.json (shared-node/session-build.mjs). The pane and the band say
// it in one short line, and the fix is the restart.
import { expect, test } from 'claude-code/testing'
import { BAND, LEDGER_PATH, ROOT, SNAPSHOT_RUNNING, bandRowTexts, start } from './testing/band'
import { paneLines } from './testing/replay'
import { firstGlance } from './testing/glance'
import { HEAVY } from './testing/time'
import { RESTART_FIX } from '../shared-node/build-drift.mjs'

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

test('the pane says pb changed under the session, with both builds, and gives the restart as the fix', HEAVY, async ($, on) => {
  engineWithMarker(on)
  await start($)

  const status = firstGlance(await paneLines($, { bodyColumns: 120 }))

  expect(status[0]).toBe('✗ STOPPED · pb changed under this session (1111111 → 2222222)')
  expect(status.slice(1).join(' ')).toContain(`fix: ${RESTART_FIX}`)
})

test('the band leads with the same one line', HEAVY, async ($, on) => {
  engineWithMarker(on)
  await start($)

  const band = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 120 }, surface: 'terminal' })
  const row = (await bandRowTexts(band)).join('')
  await band.unmount()

  expect(row, `the band leads with the stop: ${row}`).toMatch(/^✗ STOPPED · pb changed under this session \(1111111 → 2222222\)/)
})
