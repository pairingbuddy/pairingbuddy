// Live (2027-01-01): under auto a stage's step failed ("a step came back with nothing usable"). pb status --action said
// nothing waits on the human and the session was already reworking it, but the band and the pane said "✗ STOPPED" with
// "Tell the session what to change", and the human thought they had to act. The views now read pb status --action's one
// answer (shared-node/auto-read.mjs, run on its own): a stop it leaves to the session reads as recovering; only a stop
// that leaves nothing to go on is STOPPED with what the human does.
import { expect, test } from 'claude-code/testing'
import { paneLines, setupReplay } from './testing/replay'
import { LEDGER, SNAPSHOT_RUNNING, bandTexts } from './testing/band'
import { serve, UNIT, UNIT_FILE } from './testing/big-task'
import { firstGlance } from './testing/glance'
import { HEAVY } from './testing/time'

const OPTIONS = ['Read the refusal: it names what the step got wrong. Tell the session what to change.']
const STOP = { code: 'step-failed', reason: 'step-failed: the orders step', seq: 9, why: 'a step came back with nothing usable', detail: 'An agent of the stage came back with nothing the CLI could judge, on every try.', options: OPTIONS }
const STOPPED = { ...SNAPSHOT_RUNNING, kind: 'code', taskType: 'new_feature', stage: { name: 'code-scenarios', status: 'done', attempt: 1, startedAt: '2026-11-14T10:00:00.000Z' }, stages: [{ name: 'code-scenarios', status: 'done' }], stop: STOP }
// A question that only asks the human's approval of another unit's pull request: nothing waits on it.
const APPROVAL = { gate: 'session', task: 'between tasks', ambiguity: 'Approve the widget unit pull request?' }

// pb status --action's answer, as auto-read prints it; every run of it is kept.
function answering(on: Function, nothingCanGoOn: boolean) {
  const runs: string[][] = []
  on('process.run', async (_: unknown, e: { argv: string[] }) => (runs.push(e.argv), { value: { stdout: `${nothingCanGoOn}\n`, stderr: '', exitCode: 0 } }))
  return runs
}

async function shown($: any, on: Function, nothingCanGoOn: boolean, ledger: unknown = STOPPED) {
  const rig = setupReplay(on)
  const runs = answering(on, nothingCanGoOn)
  await serve($, rig, { [LEDGER]: ledger, [UNIT]: { ...UNIT_FILE, questions: [APPROVAL] } })
  return { lines: await paneLines($, { bodyColumns: 160 }), band: (await bandTexts($, { bodyColumns: 200 })).join(''), runs }
}

test('a failed step the session recovers from under auto reads as recovering, with no STOPPED and nothing for the human to do', HEAVY, async ($, on) => {
  const { lines, band, runs } = await shown($, on, false)

  expect(runs.some(argv => argv.some(arg => arg.endsWith('/shared-node/auto-read.mjs'))), JSON.stringify(runs)).toBe(true)
  expect(firstGlance(lines).join(' '), JSON.stringify(lines)).toContain('a step kept failing: recovering · the session goes on')
  expect(lines.join('\n')).not.toMatch(/STOPPED|WAITING FOR YOU|Read the refusal/)
  expect(band).toContain('recovering · the session goes on')
  expect(band).not.toMatch(/STOPPED|WAITING/)
})

test('the same stop with nothing able to go on is STOPPED, with what the human does', HEAVY, async ($, on) => {
  const { lines, band } = await shown($, on, true)

  expect(firstGlance(lines)[0], JSON.stringify(lines)).toMatch(/^✗ STOPPED/)
  expect(lines.join('\n')).toContain('Read the refusal')
  expect(band).toContain('STOPPED')
})

test('outside auto the stop is the human\'s, and pb is not asked', HEAVY, async ($, on) => {
  const { lines, runs } = await shown($, on, false, { ...STOPPED, policy: { mode: 'default', source: 'permission_mode' } })

  expect(firstGlance(lines)[0], JSON.stringify(lines)).toMatch(/^✗ STOPPED/)
  expect(runs.filter(argv => argv.some(arg => arg.endsWith('/shared-node/auto-read.mjs')))).toEqual([])
})

// The FOR YOU row follows the band's one answer: "needs your answer" only for what the run waits on, else the quiet notice.
const forYouRow = (lines: string[]) => lines.find(line => line.startsWith('FOR YOU'))

test('an open question nothing waits on stays quiet beside a recovering stop: counted for you, never "needs your answer"', HEAVY, async ($, on) => {
  const { lines, band } = await shown($, on, false)

  expect(forYouRow(lines), JSON.stringify(lines)).toMatch(/1 question for you · \/pb-questions/)
  expect(band).toContain('1 question for you · /pb-questions')
  expect(`${lines.join('\n')}${band}`).not.toMatch(/STOPPED|WAITING FOR YOU|needs your answer|needs you/)
})

test('under auto an open question is quiet while the run goes on with no stop', HEAVY, async ($, on) => {
  const { lines, band } = await shown($, on, false, { ...STOPPED, stop: null })

  expect(forYouRow(lines), JSON.stringify(lines)).toMatch(/1 question for you · \/pb-questions/)
  expect(`${lines.join('\n')}${band}`).not.toMatch(/needs your answer|needs you/)
})

test('with nothing able to go on, the open question needs your answer', HEAVY, async ($, on) => {
  const { lines, band } = await shown($, on, true)

  expect(forYouRow(lines), JSON.stringify(lines)).toMatch(/1 needs your answer · \/pb-questions/)
  expect(band).toContain('1 needs you · /pb-questions')
})

test('outside auto an open question needs your answer, as before', HEAVY, async ($, on) => {
  const { lines, band } = await shown($, on, false, { ...STOPPED, stop: null, policy: { mode: 'default', source: 'permission_mode' } })

  expect(forYouRow(lines), JSON.stringify(lines)).toMatch(/1 needs your answer · \/pb-questions/)
  expect(band).toContain('1 needs you · /pb-questions')
})
