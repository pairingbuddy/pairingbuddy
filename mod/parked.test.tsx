// Scenario parked-units-wait-in-one-queue: a unit waiting on the human is parked while the work goes on (the overnight build,
// 2026-12-12). The pane's FOR YOU row and the band count the parked units waiting for the human, live run or none, and /pb-questions asks
// about each first: publish, keep it local, or typed words that rework it. The answer is recorded by pb human parked.
import { expect, test } from 'claude-code/testing'
import { paneLines, setupReplay, type Rig } from './testing/replay'
import { LEDGER, ROOT, SNAPSHOT_RUNNING, bandTexts, start } from './testing/band'
import { POLL_MS } from './poll'
import { HEAVY } from './testing/time'

const PARKED = '.pairingbuddy/parked/001-export'
const entry = { unit: 'Export', kind: 'publish', branch: 'feat/export', why: 'its pull request waits for the human\'s approval' }
const asked = { gate: 'G:publish', reason: 'publish', question: { question: 'Pull request: feat: add export', header: 'Publish', options: [{ label: 'publish' }, { label: 'keep local' }] } }
const parkedLedger = { ...SNAPSHOT_RUNNING, kind: 'publish', needsHuman: asked }
const running = { ...SNAPSHOT_RUNNING, kind: 'code', taskType: 'new_feature', stage: { name: 'code-tdd', status: 'active', runId: null, attempt: 1, startedAt: '2026-11-14T10:00:00.000Z' } }

function serve(rig: Rig, files: Record<string, unknown>) {
  rig.served.clear()
  for (const [path, value] of Object.entries(files)) rig.served.set(`${ROOT}/${path}`, JSON.stringify(value))
}

const parkedFiles = { [`${PARKED}/parked.json`]: { ...entry, id: '001-export' }, [`${PARKED}/.pairingbuddy/run/task/ledger.json`]: parkedLedger }

async function shown($: any, on: Function, files: Record<string, unknown>) {
  const rig = setupReplay(on)
  serve(rig, files)
  await rig.clock.set(Date.parse('2026-11-14T10:01:00.000Z'))
  await start($)
  await rig.clock.advance(POLL_MS * 2)
  return { lines: await paneLines($), band: (await bandTexts($)).join('') }
}

test('a parked unit waiting for its approval is shown while the next unit builds', HEAVY, async ($, on) => {
  const { lines, band } = await shown($, on, { [LEDGER]: running, ...parkedFiles })

  const at = lines.findIndex(line => line.startsWith('FOR YOU'))
  expect(lines.slice(at, at + 2).map(line => line.trim()), `the FOR YOU row counts and names it: ${JSON.stringify(lines)}`).toEqual(['FOR YOU  1 needs your answer · /pb-questions', 'Export'])
  expect(band, 'the band says it too').toContain('◆ 1 needs you · /pb-questions')
})

test('with no run open, the parked units waiting are still counted, and STATUS says no run', HEAVY, async ($, on) => {
  const { lines, band } = await shown($, on, parkedFiles)

  expect(lines.find(line => line.startsWith('FOR YOU'))).toMatch(/1 needs your answer/)
  expect(lines.find(line => line.startsWith('STATUS'))).toMatch(/no run/)
  expect(band, 'the band says it with no run as well').toContain('◆ 1 needs you · /pb-questions')
})

function recordRuns(on: Function) {
  const runs: string[][] = []
  on('process.run', async (_: unknown, e: { argv: string[] }) => (runs.push(e.argv), { value: { stdout: '{"ok":true}', stderr: '', exitCode: 0 } }))
  return runs
}

function playDialogs(rig: { onToolCall?: (e: any) => unknown }, replies: string[]) {
  const seen: { question: string; options: string[] }[] = []
  rig.onToolCall = (e: any) => {
    if (e.tool !== 'AskUserQuestion') return undefined
    const [q] = e.questions
    seen.push({ question: q.question, options: q.options.map((o: { label: string }) => o.label) })
    const reply = replies[seen.length - 1]
    return reply === undefined ? { deny: 'dismissed' } : { result: { questions: e.questions, answers: { [q.question]: reply } } }
  }
  return seen
}

test('/pb-questions asks about a parked unit first, and Publish records the approval through pb human parked', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  serve(rig, parkedFiles)
  const runs = recordRuns(on)
  const seen = playDialogs(rig, ['Publish'])
  await start($)

  const result: any = await $.command.run({ command: 'pb-questions', args: '' })

  expect(seen[0]?.options.slice(0, 2)).toEqual(['Publish', 'Keep it local'])
  expect(seen[0]?.question).toMatch(/Export/)
  expect(seen[0]?.question, 'the first dialog opens with the same count as the pane').toMatch(/^1 needs your answer\.\n\n/)
  expect(runs.filter(argv => argv[0] === 'node').map(argv => argv.slice(2))).toEqual([['human', 'parked', '001-export', 'publish']])
  expect(result?.text).toMatch(/1 parked unit answered/)
})

test('/pb-questions takes typed words for a parked unit as what to rework', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  serve(rig, parkedFiles)
  const runs = recordRuns(on)
  playDialogs(rig, ['Write JSON too'])
  await start($)

  await $.command.run({ command: 'pb-questions', args: '' })

  expect(runs.filter(argv => argv[0] === 'node').map(argv => argv.slice(2))).toEqual([['human', 'parked', '001-export', 'rework', 'Write JSON too']])
})

// Live, 2026-12-16: the dialog for a parked unit at G:type invited typed words, then refused them. Typed words there are a
// redo with them as guidance, and the help line says so.
test('/pb-questions takes typed words for a parked unit at G:type as a redo with them, and says so', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  const typeAsk = { gate: 'G:type', reason: 'the classifier does not report certain', question: { question: 'Is that the right type?', header: 'Task type', options: [{ label: 'approve' }, { label: 'redo' }, { label: 'stop' }] } }
  serve(rig, { [`${PARKED}/parked.json`]: { id: '001-export', unit: 'T12a', kind: 'decision', branch: 'feat/t12a' }, [`${PARKED}/.pairingbuddy/run/task/ledger.json`]: { ...SNAPSHOT_RUNNING, needsHuman: typeAsk } })
  const runs = recordRuns(on)
  const typed = 'new_feature: stopping with a clear message when the Workflow tool is missing is new behaviour and needs its own test'
  const seen = playDialogs(rig, [typed])
  await start($)

  const result: any = await $.command.run({ command: 'pb-questions', args: '' })

  expect(seen[0]?.question).toMatch(/"Type something": pb classifies the task again with your words as guidance/)
  expect(runs.filter(argv => argv[0] === 'node').map(argv => argv.slice(2))).toEqual([['human', 'parked', '001-export', 'redo', typed]])
  expect(result?.text).toMatch(/1 parked unit answered/)
})

test('/pb-questions with only a parked unit waiting on a [HUMAN] task names it, with no unit open', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  serve(rig, { [`${PARKED}/parked.json`]: { id: '001-export', unit: 'Import', kind: 'human-task', branch: null, why: 'its first task, "[HUMAN] Pick the format", is a human task' } })
  recordRuns(on)
  await start($)

  const result: any = await $.command.run({ command: 'pb-questions', args: '' })

  expect(result?.text).toMatch(/1 parked unit waits for you: Import \(its first task, "\[HUMAN\] Pick the format", is a human task\)/)
})
