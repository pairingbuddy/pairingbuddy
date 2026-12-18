// Live (2026-12-18): a task stopped as tests-not-built with 8 behaviours no test was written for. The pane's WAITING FOR YOU
// bar dumped all 8 over several lines, and once the human had answered every question the stop raised, the bar, the band
// and the status line still said the human must act. Now the waiting line is a bounded summary (kind, count, the first
// cut at a word), and an answered stop reads as answered, with what comes next (shared-node/needs-you.mjs stopStanding).
import { expect, test } from 'claude-code/testing'
import type { EngineInterface } from 'claude-code'
import { paneLines, setupReplay } from './testing/replay'
import { LEDGER, SNAPSHOT_RUNNING, bandTexts, ROOT } from './testing/band'
import { serve, UNIT, UNIT_FILE } from './testing/big-task'
import { firstGlance } from './testing/glance'
import { HEAVY } from './testing/time'
import { alertOn } from './alert'
import { withAnsweredStop } from '../shared-node/needs-you.mjs'

const BEHAVIOURS = [
  'Reader: read a file whose option names an encoding the reader does not know and say which',
  'Writer: keep the trailing newline',
  'Writer: refuse a path outside the root',
  'Reader: skip a blank first line',
  'Reader: read an empty file',
  'Index: rebuild after a rename',
  'Index: drop a deleted file',
  'Index: keep the order of equal keys',
]
const STOP = { code: 'tests-not-built', reason: `tests-not-built: the task needs behaviour no test was written for: ${BEHAVIOURS.join('; ')}`, seq: 9, why: `the task needs behaviour no test was written for: ${BEHAVIOURS.join('; ')}`, detail: 'The task cannot end.', options: ['Tell the session what each behaviour needs.'], items: BEHAVIOURS, noun: 'behaviour' }
const STOPPED = { ...SNAPSHOT_RUNNING, kind: 'code', taskType: 'new_feature', stage: { name: 'code-safety-net', status: 'done', attempt: 1, startedAt: '2026-11-14T10:00:00.000Z' }, stages: [{ name: 'code-safety-net', status: 'done' }], stop: STOP }
const asked = (ambiguity: string, answer?: string) => ({ gate: 'session', task: 'Task 1', step: 'the session', ambiguity, forStop: { code: STOP.code, seq: STOP.seq }, ...(answer === undefined ? {} : { answer, answeredAt: '2026-11-14T10:00:20.000Z' }) })
const unitWith = (questions: unknown[]) => ({ ...UNIT_FILE, questions })

test('a stop that waits shows one bounded line: its kind, a count and the first behaviour cut at a word', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  await serve($, rig, { [LEDGER]: STOPPED, [UNIT]: unitWith([asked('Which test shows the first behaviour?')]) })

  const glance = firstGlance(await paneLines($, { bodyColumns: 120 }))
  const band = (await bandTexts($, { bodyColumns: 200 })).join('')

  expect(glance[0], JSON.stringify(glance)).toMatch(/^⏸ WAITING FOR YOU · tests of the task could not be built: 8 behaviours · Reader: read a file\b.*\S…$/)
  expect(glance.join(' '), 'the rest of the list is for /pb-report').not.toContain('Writer')
  expect(band).toContain('8 behaviours · Reader: read a file')
  expect(band).not.toContain('Index')
})

test('once every question the stop raised is answered, the pane and the band say so and what comes next, never WAITING FOR YOU', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  await serve($, rig, { [LEDGER]: STOPPED, [UNIT]: unitWith([asked('Which test shows the first behaviour?', 'the reader tests'), asked('Do these have tests?', 'they already have tests in the repo')]) })

  const lines = await paneLines($, { bodyColumns: 120 })
  const band = (await bandTexts($, { bodyColumns: 200 })).join('')

  expect(lines.join('\n')).not.toContain('WAITING FOR YOU')
  expect(firstGlance(lines).join(' '), JSON.stringify(firstGlance(lines))).toContain('tests of the task could not be built: answered · the session goes on')
  expect(band).not.toContain('WAITING FOR YOU')
  expect(band).toContain('answered · the session goes on')
})

// The status line was set when the stop came; it follows the stop once it is answered.
test('the status line says the stop is answered once it is', HEAVY, async () => {
  const state = new Map<string, unknown>()
  const statuses: unknown[] = []
  const engine = {
    session: { root: async () => ROOT },
    store: { get: async () => undefined, set: async () => {} },
    state: { get: async (key: { key: string }) => ({ value: state.get(key.key) }), set: async (key: { key: string }, value: unknown) => void state.set(key.key, value) },
    audio: { play: async () => {} },
    ui: { status: async (line: unknown) => void statuses.push(line), open: async () => ({ isPlaced: true }), notify: async () => {}, log: async () => {} },
  } as unknown as EngineInterface

  await alertOn(engine, STOPPED as never, { alertSound: false })
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(String(statuses.at(-1))).toMatch(/^waiting for you: tests of the task could not be built: 8 behaviours/)

  await alertOn(engine, withAnsweredStop(STOPPED, [asked('Do these have tests?', 'yes')]) as never, { alertSound: false })
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(statuses.at(-1)).toBe('tests of the task could not be built: answered · the session goes on')
})
