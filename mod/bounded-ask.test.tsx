// Scenario every-dialog-shows: live, 2026-12-21, every /pb-questions in the build with 16 parked units said "0 parked units
// answered" at once and no dialog ever showed. A parked publish ask carries the PR summary, the drafter note and every earlier
// answer, thousands of characters; the dialog refused it, and the walk read the refusal as the human's Stop. Every dialog is
// bounded to the dialog's limits, the full text a click away on the page, and an error that is not the human's Esc is named.
import { expect, test } from 'claude-code/testing'
import { setupReplay, type Rig } from './testing/replay'
import { ROOT, SNAPSHOT_RUNNING, start } from './testing/band'
import { HEAVY } from './testing/time'
import { recordReportCalls } from './testing/report'
import { ASK_TEXT_MAX } from '../shared-node/bounded-ask.mjs'
import { answerWord } from '../shared-node/parked-view.mjs'

const PARKED = '.pairingbuddy/parked/001-export'
const LONG = `Pull request: feat: add export\n${'The drafter note and every earlier answer. '.repeat(100)}`

function serve(rig: Rig, files: Record<string, unknown>) {
  for (const [path, value] of Object.entries(files)) rig.served.set(`${ROOT}/${path}`, JSON.stringify(value))
}
const parkedAsking = (question: string, labels = ['publish', 'keep local']) => ({
  [`${PARKED}/parked.json`]: { id: '001-export', unit: 'Export', kind: 'publish', branch: 'feat/export' },
  [`${PARKED}/.pairingbuddy/run/task/ledger.json`]: { ...SNAPSHOT_RUNNING, kind: 'publish', needsHuman: { gate: 'G:publish', reason: 'publish', question: { question, header: 'Publish', options: labels.map(label => ({ label })) } } },
})

// The dialog as the engine bounds it (claude-code.d.ts AskOptions and AskUserQuestion): a header of 12 characters at most,
// 2 to 4 options; and the question within the bound pb holds every dialog to. Anything past them is refused, not drawn.
function boundedDialog(rig: Rig, reply: string) {
  const asked: { question: string; header: string; options: string[] }[] = []
  rig.onToolCall = (e: any) => {
    if (e.tool !== 'AskUserQuestion') return undefined
    const [q] = e.questions
    const options = q.options.map((o: { label: string }) => o.label)
    if (q.question.length > ASK_TEXT_MAX || q.header.length > 12 || options.length < 2 || options.length > 4) return { deny: 'the dialog could not be drawn' }
    asked.push({ question: q.question, header: q.header, options })
    return { result: { questions: e.questions, answers: { [q.question]: reply } } }
  }
  return asked
}

test('a parked ask thousands of characters long still shows, cut with an ellipsis and the page a command away', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  serve(rig, parkedAsking(LONG))
  on('process.run', async () => ({ value: { stdout: '{"ok":true}', stderr: '', exitCode: 0 } }))
  const asked = boundedDialog(rig, 'Publish')
  await start($)

  const result: any = await $.command.run({ command: 'pb-questions', args: '' })

  expect(asked.length, 'the dialog showed').toBe(1)
  expect(asked[0].question).toMatch(/^1 needs your answer\.\n\n.*Pull request: feat: add export/)
  expect(asked[0].question).toMatch(/…[^]*\n\(in full: \/pb-questions see all\)\n/)
  expect(asked[0].question, 'what typed words do stays in view').toMatch(/"Stop answering" ends here\.$/)
  expect(result?.text).toMatch(/1 parked unit answered/)
})

test('a dialog that cannot open says what failed, never 0 parked units answered', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  serve(rig, parkedAsking('Pull request: feat: add export'))
  on('process.run', async () => ({ value: { stdout: '', stderr: '', exitCode: 0 } }))
  rig.onToolCall = (e: any) => (e.tool === 'AskUserQuestion' ? { deny: 'the terminal is busy with another dialog' } : undefined)
  await start($)

  const result: any = await $.command.run({ command: 'pb-questions', args: '' })

  expect(result?.text).not.toMatch(/answered/)
  expect(result?.text).toMatch(/^Pairing Buddy: couldn't open the dialog \(.*the terminal is busy with another dialog.*\)/)
})

test('a choice longer than a dialog label is cut, and choosing it records the choice in full', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  const long = 'Accept the changed test config and carry on with the build as it stands now'
  serve(rig, {
    [`${PARKED}/parked.json`]: { id: '001-export', unit: 'Export', kind: 'decision', branch: 'feat/export' },
    [`${PARKED}/.pairingbuddy/run/task/ledger.json`]: { ...SNAPSHOT_RUNNING, needsHuman: { gate: 'G:type', reason: 'x', question: { question: 'Is that the right type?', header: 'Task type', options: [{ label: long }, { label: 'redo' }] } } },
  })
  const runs: string[][] = []
  on('process.run', async (_: unknown, e: { argv: string[] }) => (runs.push(e.argv), { value: { stdout: '{"ok":true}', stderr: '', exitCode: 0 } }))
  let shown: string[] = []
  rig.onToolCall = (e: any) => {
    if (e.tool !== 'AskUserQuestion') return undefined
    shown = e.questions[0].options.map((o: { label: string }) => o.label)
    return { result: { questions: e.questions, answers: { [e.questions[0].question]: shown[0] } } }
  }
  await start($)

  await $.command.run({ command: 'pb-questions', args: '' })

  expect(shown[0].length).toBeLessThan(long.length)
  expect(shown[0].endsWith('…')).toBe(true)
  expect(runs.filter(argv => argv[0] === 'node').map(argv => argv.slice(2))).toEqual([['human', 'parked', '001-export', answerWord(long)]])
})

test('/pb-questions see all opens the page that holds a parked ask in full, with no unit open', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  serve(rig, parkedAsking(LONG))
  const { writes } = recordReportCalls(on)
  const asked = boundedDialog(rig, 'Publish')
  await start($)

  const result: any = await $.command.run({ command: 'pb-questions', args: 'see all' })

  expect(asked.length, 'no dialog').toBe(0)
  expect(writes.length, 'the questions page').toBe(1)
  expect(writes[0].text).toContain('The drafter note and every earlier answer. '.repeat(3).trim())
  expect(result?.text).toMatch(/^Pairing Buddy: 1 needs your answer, opened in your browser: /)
})

test('/pb-questions see all shows a parked question the dialog cuts in full, from the question file pb wrote', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  serve(rig, parkedAsking('Pull request: feat: add export\nEvery decision…\n(in full: question.md)\nOpen it?'))
  rig.served.set(`${ROOT}/${PARKED}/.pairingbuddy/run/question.md`, `# Publish\n\n${'Decided by pb: the export writes csv. '.repeat(60)}`)
  const { writes } = recordReportCalls(on)
  await start($)

  await $.command.run({ command: 'pb-questions', args: 'see all' })

  expect(writes[0].text).toContain('Decided by pb: the export writes csv. '.repeat(60).trim())
})
