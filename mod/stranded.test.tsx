// Scenario stranded: a stage is active but the session that ran it is gone (killed, or closed mid-stage). Nothing will finish
// it, so the pane and the band say the human is needed to take the run over, not "● working".
import { expect, mock, test } from 'claude-code/testing'
import { LEDGER_PATH, ROOT, SELF_ID, SNAPSHOT_RUNNING, bandTexts, engine, start, without } from './testing/band'
import { paneLines } from './testing/replay'
import { firstGlance } from './testing/glance'
import { POLL_MS } from './poll'
import { HEAVY } from './testing/time'

const STARTED = Date.parse(SNAPSHOT_RUNNING.stage.startedAt)
const MINUTE = 60_000

// The first glance's lead: a loud state's bar, else STATUS.
const statusOf = (lines: string[]) => firstGlance(lines)[0]

// The run as SNAPSHOT_RUNNING left it (its ledger last written at epoch 0), seen this many minutes after its stage started.
async function seenAfter($: any, on: Function, minutes: number, open?: () => unknown) {
  const run = engine(on, SNAPSHOT_RUNNING, open)
  const clock = mock.clock(on, { now: STARTED + minutes * MINUTE })
  await start($)
  await clock.advance(POLL_MS)
  return run
}

test('a stage whose session is gone reads as stopped in red: take over the run', HEAVY, async ($, on) => {
  await seenAfter($, on, 11)

  expect(statusOf(await paneLines($, { bodyColumns: 120 })), 'STATUS asks the human to take over').toBe('✗ STOPPED · take over the run: its session is gone')
})

test('a stage moved within the last ten minutes still reads as working', HEAVY, async ($, on) => {
  await seenAfter($, on, 9)

  expect(statusOf(await paneLines($, { bodyColumns: 120 })), 'STATUS stays calm').toBe('● working')
})

test('a stage this session is still running an agent for reads as working', HEAVY, async ($, on) => {
  engine(on, SNAPSHOT_RUNNING)
  const clock = mock.clock(on, { now: STARTED + 11 * MINUTE })
  await start($)
  await $.agent.spawn({ prompt: 'p', description: 'd', name: 'pb1 code-scenarios enumerate-scenarios-and-test-cases - r1', subagentType: 'pairingbuddy:enumerate-scenarios-and-test-cases' })
  await clock.advance(POLL_MS)

  expect(statusOf(await paneLines($, { bodyColumns: 120 })), 'its own agent is still on it').toMatch(/^● working/)
})

test('the band leads with it too', HEAVY, async ($, on) => {
  // The pane is not seated, so the band carries what is needed, not "opened details".
  await seenAfter($, on, 11, () => ({ value: { isPlaced: false } }))

  const row = (await bandTexts($, { bodyColumns: 120 })).join('')

  expect(row, `the band asks for the human: ${row}`).toMatch(/^✗ STOPPED · take over the run/)
})

// The run as seenAfter serves it, with the project's shim (.pairingbuddy/bin/pb, which pb run open writes) beside it.
async function withShim($: any, on: Function, minutes: number) {
  const files = new Map<string, string>([[LEDGER_PATH, JSON.stringify(SNAPSHOT_RUNNING)], [`${ROOT}/.pairingbuddy/bin/pb`, '#!/bin/sh\n']])
  on('session.root', () => ({ value: ROOT }))
  on('session.id', () => ({ value: SELF_ID }))
  on('session.start', () => ({ cwd: ROOT }))
  on('command.register', (_: unknown, e: { name: string }) => ({ value: { command: e.name } }))
  on('ui.open', () => ({ value: { isPlaced: false } }))
  on('fs.read', (_: unknown, e: { path: string }) => (files.has(e.path) ? { value: files.get(e.path) } : { deny: `ENOENT ${e.path}` }))
  on('fs.exists', (_: unknown, e: { path: string }) => ({ value: files.has(e.path) }))
  on('fs.list', () => ({ value: [] }))
  on('fs.stat', (_: unknown, e: { path: string }) => (files.has(e.path) ? { value: { kind: 'file', size: 1, mtimeMs: 0, isLink: false } } : { deny: `ENOENT ${e.path}` }))
  const clock = mock.clock(on, { now: STARTED + minutes * MINUTE })
  await start($)
  await clock.advance(POLL_MS)
}

test('with the project shim, STATUS gives the line that takes the run over', HEAVY, async ($, on) => {
  await withShim($, on, 11)

  const glance = firstGlance(await paneLines($, { bodyColumns: 120 }))

  expect(glance[1], 'the adopt line, under the bar').toBe('type: !.pairingbuddy/bin/pb human adopt')
})

test('while stranded the SPENT time stops at the last move and says it is paused, in the pane and the band', HEAVY, async ($, on) => {
  engine(on, SNAPSHOT_RUNNING, () => ({ value: { isPlaced: false } }))
  const clock = mock.clock(on, { now: STARTED + 11 * MINUTE })
  await start($)
  await clock.advance(POLL_MS)
  await clock.advance(MINUTE)

  const spent = (await paneLines($, { bodyColumns: 120 })).find(line => line.startsWith('SPENT'))
  const band = (await bandTexts($, { bodyColumns: 200 })).join('')

  expect(spent, 'nothing has run since the stage started').toBe('SPENT    0 agents · 0:00 paused')
  expect(band, `the band says the same: ${band}`).toContain('0:00 paused · 0 agents')
})

test('the band leaves the stop to the pane the alert opened, and asks for the human once it is closed', HEAVY, async ($, on) => {
  const run = await seenAfter($, on, 11)

  const whileShown = (await bandTexts($, { bodyColumns: 120 })).join('')
  run.shown.clear()
  const row = (await bandTexts($, { bodyColumns: 120 })).join('')

  expect(whileShown, `the pane's bar has the stop: ${whileShown}`).not.toContain('STOPPED')
  expect(row, `the band asks for the human, not "opened details": ${row}`).toMatch(/^✗ STOPPED · take over the run/)
})

// Live: the pb copy the session ran was moved on with no restart, the mod reloaded mid-stage and forgot the agents it saw,
// and the pane said the session that was showing it was gone. The engine tests answer this session's id as SELF_ID.
const OWNED_HERE = { ...SNAPSHOT_RUNNING, owner: { ...SNAPSHOT_RUNNING.owner, sessionId: SELF_ID } }

test('a run this session owns never reads as its session gone, also after a reload emptied the agents it saw', HEAVY, async ($, on) => {
  engine(on, OWNED_HERE)
  const clock = mock.clock(on, { now: STARTED + MINUTE })
  await start($)
  await $.agent.spawn({ prompt: 'p', description: 'pb1 code-scenarios - runner - r1', subagentType: 'pairingbuddy:runner', workflow: { runId: 'wf_1', agentIndex: 1 } })
  // A reload runs session.start again, with the module's memory new.
  await start($)
  await clock.advance(11 * MINUTE)

  const lines = await paneLines($, { bodyColumns: 120 })

  expect(statusOf(lines), 'no red bar for a live session').toBe('● working')
  expect(lines.join('\n'), 'no take-over line').not.toContain('human adopt')
})

test('a run just switched to, with no owner yet or an old owner record, never reads as its session gone', HEAVY, async ($, on) => {
  const switched = [{ ...SNAPSHOT_RUNNING, owner: { sessionId: null, lastSeen: null } }, without(SNAPSHOT_RUNNING, 'owner'), without(SNAPSHOT_RUNNING, 'v')]
  const run = engine(on, switched[0])
  const clock = mock.clock(on, { now: STARTED + 11 * MINUTE })
  await start($)

  for (const ledger of switched) {
    run.serve(ledger)
    await clock.advance(POLL_MS)

    expect(statusOf(await paneLines($, { bodyColumns: 120 })), JSON.stringify(ledger.owner ?? null)).toBe('● working')
  }
})

// T4d run: the safety net's workflow threw, the session that ran it was alive, and the pane said its session was gone.
// A stage this session ran agents for, and none of them still runs, has a workflow that ended without finishing.
test('a stage whose workflow ended in this session reads as restart the step, not take over', HEAVY, async ($, on) => {
  engine(on, SNAPSHOT_RUNNING)
  const clock = mock.clock(on, { now: STARTED + MINUTE })
  await start($)
  const spawned = await $.agent.spawn({ prompt: 'p', description: 'pb1 code-scenarios - runner - r1', subagentType: 'pairingbuddy:runner', workflow: { runId: 'wf_1', agentIndex: 1 } })
  await $.turn.complete({ answer: '', durationMs: 1000, isAborted: false, turnId: 't1', agentId: spawned.agentId, reason: 'answer' })
  await clock.advance(11 * MINUTE)

  expect(statusOf(await paneLines($, { bodyColumns: 120 })), 'STATUS asks for the step again').toBe('✗ STOPPED · restart the step: its workflow ended without finishing')
})

// Two live sessions on one repo: the owner, blocked in a long Workflow call, writes no ledger for ten minutes, but its process
// (recorded in the owner record) still runs on this machine, so the other session's pane makes no claim it is gone.
const OWNER_PROCESS = { v: 1, pid: 4242, start: 'Wed Dec 16 22:18:33 2026', host: 'this-host' }
// Each test asks about its own pid: the mod reads a pid's start at most once a minute, and the tests share one clock.
const withPid = (pid: number) => ({ ...SNAPSHOT_RUNNING, owner: { ...SNAPSHOT_RUNNING.owner, process: { ...OWNER_PROCESS, pid } } })

// This host's answers: its name, and the start time of a pid (exit 1 when no process has it).
function host(on: Function, starts: Record<number, string>) {
  const asked: string[] = []
  on('process.run', (_: unknown, e: { argv: string[] }) => {
    asked.push(e.argv.join(' '))
    if (e.argv[0] === 'hostname') return { value: { stdout: 'this-host\n', stderr: '', exitCode: 0 } }
    const start = starts[Number(e.argv.at(-1))]
    return { value: start === undefined ? { stdout: '', stderr: '', exitCode: 1 } : { stdout: `${start}\n`, stderr: '', exitCode: 0 } }
  })
  return asked
}

test('a quiet stage whose owner process still runs on this machine reads as working, not gone', HEAVY, async ($, on) => {
  engine(on, withPid(4242))
  const asked = host(on, { 4242: OWNER_PROCESS.start })
  const clock = mock.clock(on, { now: STARTED + 11 * MINUTE })
  await start($)
  await clock.advance(POLL_MS)

  expect(statusOf(await paneLines($, { bodyColumns: 120 })), 'the owner is still there').toBe('● working')
  expect(asked.some(line => /\bps -o lstart= -p 4242$/.test(line)), `it asked ps: ${asked.join(' | ')}`).toBe(true)
})

test('a quiet stage whose owner process is gone reads as stopped: take over the run', HEAVY, async ($, on) => {
  engine(on, withPid(4243))
  host(on, {})
  const clock = mock.clock(on, { now: STARTED + 11 * MINUTE })
  await start($)
  await clock.advance(POLL_MS)

  expect(statusOf(await paneLines($, { bodyColumns: 120 }))).toBe('✗ STOPPED · take over the run: its session is gone')
})

test('a quiet stage whose owner pid now belongs to another process (another start time) reads as stopped too', HEAVY, async ($, on) => {
  engine(on, withPid(4244))
  host(on, { 4244: 'Thu Dec 17 09:00:00 2026' })
  const clock = mock.clock(on, { now: STARTED + 11 * MINUTE })
  await start($)
  await clock.advance(POLL_MS)

  expect(statusOf(await paneLines($, { bodyColumns: 120 }))).toBe('✗ STOPPED · take over the run: its session is gone')
})

test('a stage still moving asks this machine nothing', HEAVY, async ($, on) => {
  engine(on, withPid(4245))
  const asked = host(on, { 4245: OWNER_PROCESS.start })
  const clock = mock.clock(on, { now: STARTED + MINUTE })
  await start($)
  await clock.advance(POLL_MS)

  expect(asked, 'no process is run while nothing would be claimed').toEqual([])
})
