// Scenario questions-for-you: doubts an auto-mode gate set aside wait on the open unit (run/unit.json questions) until
// G:publish asks them. While they wait, the pane's FOR YOU row and the band's marker count them (mod/for-you.test.tsx), so
// the human sees there is something for them before the pull request, though nothing stops the run.
import { expect, test } from 'claude-code/testing'
import { paneLines, setupReplay, type Rig } from './testing/replay'
import { BAND, LEDGER, ROOT, SNAPSHOT_RUNNING, bandTexts, start } from './testing/band'
import { POLL_MS } from './poll'
import { HEAVY } from './testing/time'

const UNIT = '.pairingbuddy/run/unit.json'
const QUESTION_SOUND = { asset: 'mod/assets/question.wav' }
const question = (n: number) => ({ gate: 'G:task-end', task: 'Task 1: one', step: 'a reviewer', ambiguity: `Doubt ${n}?` })
const unitWith = (questions: unknown[], more?: number) => ({
  unit: null, plan: null, tracer: null, branch: 'feat/x', base: 'main', baseSha: 'abc', tasks: [], commits: [],
  questions, ...(more === undefined ? {} : { questionsMore: more }),
})
// Outside auto, where every open question needs an answer (under auto only one the run waits on: recovering-stop.test.tsx).
const running = { ...SNAPSHOT_RUNNING, policy: { mode: 'default', source: 'permission_mode' }, kind: 'code', taskType: 'new_feature', stage: { name: 'code-tdd', status: 'active', runId: null, attempt: 1, startedAt: '2026-11-14T10:00:00.000Z' } }

function serve(rig: Rig, files: Record<string, unknown>) {
  rig.served.clear()
  for (const [path, value] of Object.entries(files)) rig.served.set(`${ROOT}/${path}`, JSON.stringify(value))
}

async function shown($: any, on: Function, unit: unknown) {
  const rig = setupReplay(on)
  serve(rig, { [LEDGER]: running, [UNIT]: unit })
  await rig.clock.set(Date.parse('2026-11-14T10:01:00.000Z'))
  await start($)
  await rig.clock.advance(POLL_MS * 2)
  return { lines: await paneLines($), band: (await bandTexts($)).join('') }
}

// The pane's FOR YOU row's first line, or undefined when it has none.
const forYouLine = (lines: string[]) => lines.find(line => line.startsWith('FOR YOU'))

test('questions-the-unit-holds-are-counted-in-the-for-you-row-and-the-band', HEAVY, async ($, on) => {
  const { lines, band } = await shown($, on, unitWith([question(1), question(2), question(3)]))

  expect(forYouLine(lines), `the row counts them and says how to answer: ${JSON.stringify(lines)}`).toMatch(/3 need your answer · \/pb-questions$/)
  expect(band, 'the band counts them too, and says how to answer').toContain('◆ 3 need you · /pb-questions')
})

// Live case (2026-12-10): an older pb left questionsMore: 6 with no text, and the pane counted six questions /pb-questions
// could not show. Only questions the unit lists are counted.
test('a bare count of questions with no text is never counted in the row or the band', HEAVY, async ($, on) => {
  const { lines, band } = await shown($, on, unitWith([question(1)], 6))

  expect(forYouLine(lines), `only the listed one counts: ${JSON.stringify(lines)}`).toMatch(/1 needs your answer · \/pb-questions$/)
  expect(band).toContain('◆ 1 needs you · /pb-questions')
})

test('questions-a-green-task-probably-settled-are-counted-apart-from-the-ones-to-answer', HEAVY, async ($, on) => {
  const { lines, band } = await shown($, on, unitWith([{ ...question(1), likelySettled: true }, question(2), { ...question(3), likelySettled: true }]))

  const at = lines.findIndex(line => line.startsWith('FOR YOU'))
  expect(lines.slice(at, at + 3).map(line => line.trim()), JSON.stringify(lines)).toEqual(['FOR YOU  1 needs your answer · /pb-questions', 'Task 1', '2 probably settled, one click to close'])
  expect(band, 'the band counts only the one to answer').toContain('◆ 1 needs you · /pb-questions')
})

// Questions that wait while the run goes on are no stop: the band's marker is in the colour a wait takes, but no block.
test('the-band-marks-questions-in-the-colour-a-wait-takes-with-no-block', HEAVY, async ($, on) => {
  await shown($, on, unitWith([question(1), question(2)]))
  const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const nodes = (await band.findAll({ type: 'Text' })) as { text: string; props: Record<string, unknown> }[]
  await band.unmount()

  const count = nodes.find(node => node.text.startsWith('◆ '))
  expect([count?.text, count?.props.color, count?.props.inverse], 'the marker in amber, not a block').toEqual(['◆ 2 need you · /pb-questions', 'warning', undefined])
  expect(nodes.some(node => node.props.inverse === true), 'no bar: the run goes on').toBe(false)
})

test('a question the human answered is no longer counted', HEAVY, async ($, on) => {
  const { lines, band } = await shown($, on, unitWith([question(1), { ...question(2), answer: 'Yes.', answeredAt: 't' }]))

  expect(forYouLine(lines), `only the open one counts: ${JSON.stringify(lines)}`).toMatch(/1 needs your answer · \/pb-questions$/)
  expect(band).toContain('◆ 1 needs you · /pb-questions')
})

test('a new question sends one notice and the soft question chime, never repeated, and no status line', HEAVY, async ($, on) => {
  const notified: any[] = []
  const played: unknown[] = []
  const statuses: unknown[] = []
  on('ui.notify', (_: unknown, e: any) => (notified.push(e), { value: { isSent: true, channel: 'terminal_bell' } }))
  on('audio.play', (_: unknown, e: unknown) => (played.push(e), { value: undefined }))
  on('ui.status', (_: unknown, e: unknown) => (statuses.push(e), { value: undefined }))
  const store = new Map<string, unknown>()
  on('store.get', (_: unknown, e: { key: string }) => ({ value: store.get(e.key) }))
  on('store.set', (_: unknown, e: { key: string; value: unknown }) => (store.set(e.key, e.value), { value: undefined }))
  const rig = setupReplay(on)
  serve(rig, { [LEDGER]: running, [UNIT]: unitWith([question(1)]) })
  await rig.clock.set(Date.parse('2026-11-14T10:01:00.000Z'))
  await start($)
  await rig.clock.advance(POLL_MS * 3)

  expect(notified.map(({ text }) => text), 'one notice for the question').toEqual(['Question for you: Doubt 1? · /pb-questions'])

  serve(rig, { [LEDGER]: running, [UNIT]: unitWith([{ ...question(1), answer: 'Yes.', answeredAt: 't' }, question(2)]) })
  await rig.clock.advance(POLL_MS * 3)

  expect(notified.map(({ text }) => text), 'the next question gets its own, the first is not repeated').toEqual(['Question for you: Doubt 1? · /pb-questions', 'Question for you: Doubt 2? · /pb-questions'])
  expect(played.map((e: any) => e.clip), 'the soft question chime, once per poll that found new questions, never the stop sound').toEqual([QUESTION_SOUND, QUESTION_SOUND])
  expect(statuses.filter(Boolean), 'no warning status line either').toEqual([])
})

// The question chime has its own off switch, and the alertSound switch silences every sound, the chime included.
for (const options of [{ questionSound: false }, { alertSound: false }]) {
  test(`a new question plays no chime with ${JSON.stringify(options)}, and still sends its notice`, { ...HEAVY, options }, async ($, on) => {
    const notified: any[] = []
    const played: unknown[] = []
    on('ui.notify', (_: unknown, e: any) => (notified.push(e), { value: { isSent: true, channel: 'terminal_bell' } }))
    on('audio.play', (_: unknown, e: unknown) => (played.push(e), { value: undefined }))
    const store = new Map<string, unknown>()
    on('store.get', (_: unknown, e: { key: string }) => ({ value: store.get(e.key) }))
    on('store.set', (_: unknown, e: { key: string; value: unknown }) => (store.set(e.key, e.value), { value: undefined }))
    const rig = setupReplay(on)
    serve(rig, { [LEDGER]: running, [UNIT]: unitWith([question(1)]) })
    await rig.clock.set(Date.parse('2026-11-14T10:01:00.000Z'))
    await start($)
    await rig.clock.advance(POLL_MS * 3)

    expect(notified.map(({ text }) => text), 'the notice still goes out').toEqual(['Question for you: Doubt 1? · /pb-questions'])
    expect(played, 'no chime with the sound turned off').toEqual([])
  })
}

// Live 2026-11-27: the count rode inside the red bar and pushed its end past the edge. The bar holds only the state and why;
// the count is the FOR YOU row's, under it.
test('a-stop-keeps-the-question-count-out-of-its-bar', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  serve(rig, { [LEDGER]: { ...running, stop: { code: 'step-failed', reason: 'r', seq: 3, why: 'GREEN for t1 was refused 3 times' } }, [UNIT]: unitWith([question(1), question(2)]) })
  await rig.clock.set(Date.parse('2026-11-14T10:01:00.000Z'))
  await start($)
  await rig.clock.advance(POLL_MS * 2)
  const pane = await $.ui.mount({ plugin: 'pairingbuddy', component: 'Pane', requestId: 'pairingbuddy', props: { title: 'Pairing Buddy', isFocused: false, bodyColumns: 120, placement: 'dock' }, surface: 'terminal' })
  const nodes = (await pane.findAll({ type: 'Text' })) as { text: string; props: Record<string, unknown> }[]
  await pane.unmount()

  const bar = nodes.filter(node => node.props.inverse === true && node.text !== 'FOR YOU').map(node => node.text).join('').trimEnd()
  const count = nodes.find(node => node.text.includes('need your answer'))
  expect(bar, 'the bar is the state and why alone').toBe('✗ STOPPED · GREEN for t1 was refused 3 times')
  expect([count?.text, count?.props.color], 'the count on the FOR YOU row').toEqual(['2 need your answer · /pb-questions', 'warning'])
})
