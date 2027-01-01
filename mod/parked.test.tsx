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

async function shown($: any, on: Function, files: Record<string, unknown>, stub?: (on: Function) => void) {
  const rig = setupReplay(on)
  stub?.(on)
  serve(rig, files)
  await rig.clock.set(Date.parse('2026-11-14T10:01:00.000Z'))
  await start($)
  await rig.clock.advance(POLL_MS * 2)
  return { lines: await paneLines($), band: (await bandTexts($)).join('') }
}

// Under auto the next unit builds: nothing waits on the approval, so it is the quiet notice, never "needs your answer".
test('a parked unit waiting for its approval is shown while the next unit builds', HEAVY, async ($, on) => {
  const { lines, band } = await shown($, on, { [LEDGER]: running, ...parkedFiles })

  const at = lines.findIndex(line => line.startsWith('FOR YOU'))
  expect(lines.slice(at, at + 2).map(line => line.trim()), `the FOR YOU row counts and names it: ${JSON.stringify(lines)}`).toEqual(['FOR YOU  1 question for you · /pb-questions', 'Export'])
  expect(band, 'the band says it too').toContain('1 question for you · /pb-questions')
  expect(band).not.toContain('needs you')
})

test('with no run open, the parked units waiting are still counted, and STATUS says no run', HEAVY, async ($, on) => {
  const { lines, band } = await shown($, on, parkedFiles)

  expect(lines.find(line => line.startsWith('FOR YOU'))).toMatch(/1 needs your answer/)
  expect(lines.find(line => line.startsWith('STATUS'))).toMatch(/no run/)
  expect(band, 'the band says it with no run as well').toContain('◆ 1 needs you · /pb-questions')
})

// Auto is a fact of the session: with no run open, the session's record (shared-node/session-mode.mjs) says it.
const sessionMode = (auto: boolean, sessionId = 's1') => ({ '.pairingbuddy/run/session-mode.json': { v: 1, mode: auto ? 'auto' : 'default', auto, source: 'permission_mode', at: '2026-11-14T10:00:00.000Z', sessionId, process: null } })
const inSession = (on: Function) => on('session.id', () => ({ value: 's1' }))

test('with no run open under auto, a parked unit nothing waits on is the quiet notice', HEAVY, async ($, on) => {
  const { lines, band } = await shown($, on, { ...parkedFiles, ...sessionMode(true) }, inSession)

  expect(lines.find(line => line.startsWith('FOR YOU')), JSON.stringify(lines)).toMatch(/1 question for you · \/pb-questions/)
  expect(`${lines.join('\n')}${band}`).not.toMatch(/needs your answer|needs you/)
})

for (const [whose, files] of [['not auto', sessionMode(false)], ['another session\'s', sessionMode(true, 'another')]] as const) {
  test(`with no run open and a session record ${whose}, a parked unit needs your answer as before`, HEAVY, async ($, on) => {
    const { lines } = await shown($, on, { ...parkedFiles, ...files }, inSession)
    expect(lines.find(line => line.startsWith('FOR YOU')), JSON.stringify(lines)).toMatch(/1 needs your answer/)
  })
}

// A unit held on top of a unit not published yet waits on that unit: no answer of the human's moves it, so it is not counted.
test('a held unit stacked on an unpublished parked unit is not counted as waiting on the human', HEAVY, async ($, on) => {
  const held = { id: '002-orders', unit: 'Orders', kind: 'aside', branch: 'feat/orders', stackedOn: { unit: 'Export', branch: 'feat/export', local: true }, hold: { reason: 'skipped: its base is not published', at: '2026-11-14T09:00:00.000Z', why: null } }
  const { lines } = await shown($, on, { ...parkedFiles, '.pairingbuddy/parked/002-orders/parked.json': held })

  const at = lines.findIndex(line => line.startsWith('FOR YOU'))
  expect(lines.slice(at, at + 2).map(line => line.trim()), JSON.stringify(lines)).toEqual(['FOR YOU  1 needs your answer · /pb-questions', 'Export'])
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

// The one approval at the end: the drafts pb opened under auto are one item, and Mark all ready runs pb human ready all.
const draftsFile = { '.pairingbuddy/run/drafts.json': { drafts: [{ unit: 'Export', url: 'https://github.com/example/repo/pull/1', branch: 'feat/export' }, { unit: 'Import', url: 'https://github.com/example/repo/pull/2', branch: 'feat/import' }] } }

test('/pb-questions offers the drafts as one item, and Mark all ready runs pb human ready all', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  serve(rig, draftsFile)
  const runs = recordRuns(on)
  const seen = playDialogs(rig, ['Mark all ready'])
  await start($)

  await $.command.run({ command: 'pb-questions', args: '' })

  expect(seen[0]?.options).toEqual(['Mark all ready', 'Skip this one', 'Stop answering'])
  expect(seen[0]?.question).toMatch(/Export, Import/)
  expect(runs.filter(argv => argv[0] === 'node').map(argv => argv.slice(2))).toEqual([['human', 'ready', 'all']])
})

test('/pb-questions takes typed words on the drafts as the rework of one unit before it is marked ready', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  serve(rig, draftsFile)
  const runs = recordRuns(on)
  playDialogs(rig, ['Import: keep the old rounding'])
  await start($)

  await $.command.run({ command: 'pb-questions', args: '' })

  expect(runs.filter(argv => argv[0] === 'node').map(argv => argv.slice(2))).toEqual([['human', 'ready', 'rework', 'Import: keep the old rounding']])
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

// A parked unit's [HUMAN] task is the person's to do; once they did it, "I did it" records it (pb human parked <id> done).
test('/pb-questions asks a parked unit waiting on a [HUMAN] task with "I did it", which records it done', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  serve(rig, { [`${PARKED}/parked.json`]: { id: '001-export', unit: 'Import', kind: 'human-task', branch: null, why: 'its first task, "[HUMAN] Pick the format", is a human task' } })
  const runs = recordRuns(on)
  const seen = playDialogs(rig, ['I did it'])
  await start($)

  const result: any = await $.command.run({ command: 'pb-questions', args: '' })

  expect(seen[0]?.question).toMatch(/"Import" waits for you: its first task, "\[HUMAN\] Pick the format", is a human task/)
  expect(seen[0]?.options.slice(0, 1)).toEqual(['I did it'])
  expect(runs.filter(argv => argv[0] === 'node').map(argv => argv.slice(2))).toEqual([['human', 'parked', '001-export', 'done']])
  expect(result?.text).toMatch(/1 parked unit answered/)
})

// Live, 2026-12-16: "the same tests still fail" named no test, and offered Go on, which replays the same failure on the same
// pb. The ask names what failed, where, the output and what was tried, offers no Go on, and takes typed guidance.
const SAME_FAILURE = {
  reason: 'tests-red: x', code: 'tests-red', seq: 3, why: 'build test by test: the same tests still fail',
  detail: 'The build was sent back because the full suite fails, and the build tried to mend them in its code and in its tests, and the same tests still fail: tests/js/worktree.test.mjs > opens a worktree per unit.',
  output: "test tests/js/worktree.test.mjs exited 1. Its output:\n✖ opens a worktree per unit\n  AssertionError [ERR_ASSERTION]: 'main' !== 'feat/x'\n      at TestContext.<anonymous> (file:///repo/tests/js/worktree.test.mjs:42:10)",
}

test('/pb-questions asks about a stopped parked unit with its evidence, no Go on, and takes typed guidance', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  serve(rig, { [`${PARKED}/parked.json`]: { id: '001-export', unit: 'T11w Worktrees by default', kind: 'decision', branch: 'feat/worktrees-by-default' }, [`${PARKED}/.pairingbuddy/run/task/ledger.json`]: { ...SNAPSHOT_RUNNING, stop: SAME_FAILURE } })
  const runs = recordRuns(on)
  const seen = playDialogs(rig, ['The worktree must branch from the unit base, not main'])
  await start($)

  await $.command.run({ command: 'pb-questions', args: '' })

  const [ask] = seen
  expect(ask.options, 'nothing that replays the failure').toEqual(['Skip this one', 'Stop answering'])
  expect(ask.question).toMatch(/What failed: tests\/js\/worktree\.test\.mjs > opens a worktree per unit/)
  expect(ask.question).toMatch(/Where: tests\/js\/worktree\.test\.mjs:42/)
  expect(ask.question).toMatch(/Output: .*AssertionError/)
  expect(ask.question).toMatch(/Tried: .*in its code and in its tests/)
  expect(ask.question).toMatch(/Type what should change \(recommended\): pb clears the stop/)
  expect(runs.filter(argv => argv[0] === 'node').map(argv => argv.slice(2))).toEqual([['human', 'parked', '001-export', 'go-on', 'The worktree must branch from the unit base, not main']])
})

// Live, 2026-12-16: a unit set aside on a line only the human types asked "Go on", which answers nothing. The ask is that
// line's own question, with its real answer wired to it. Outside auto mode only: in auto mode pb settles such a unit itself
// (shared-node/parked-view.mjs settlesItself), so nobody is asked.
test('/pb-questions asks the real question behind a unit set aside on a line only the human types, and records its answer', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  serve(rig, {
    [`${PARKED}/parked.json`]: { id: '001-export', unit: 'T9a One exploration', kind: 'decision', branch: 'feat/t9a', held: true, failure: 'pb handed the human a line only they type' },
    [`${PARKED}/.pairingbuddy/run/task/ledger.json`]: { ...SNAPSHOT_RUNNING, policy: { mode: 'default', source: 'constant' } },
    [`${PARKED}/.pairingbuddy/run/human-wait.json`]: { verb: 'test', message: 'test-config.json changed since the run pinned it: type !pb human accept', lines: ['!pb human accept'], diff: '-  "timeout_seconds": 60\n+  "timeout_seconds": 600' },
  })
  const runs = recordRuns(on)
  const seen = playDialogs(rig, ['Accept'])
  await start($)

  await $.command.run({ command: 'pb-questions', args: '' })

  expect(seen[0]?.options).toEqual(['Accept', 'Skip this one', 'Stop answering'])
  expect(seen[0]?.question).toMatch(/test-config\.json changed since the run pinned it/)
  expect(seen[0]?.question).toMatch(/\+ {2}"timeout_seconds": 600/)
  expect(runs.filter(argv => argv[0] === 'node').map(argv => argv.slice(2))).toEqual([['human', 'parked', '001-export', 'accept']])
})

// A parked wait and the unit's own questions: no menu between them, and the first dialog is the parked unit's question.
test('/pb-questions goes from the parked units straight to the unit questions, with no menu between', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  serve(rig, { ...parkedFiles, '.pairingbuddy/run/unit.json': { unit: 'T1a Solo', tasks: [], questions: [{ gate: 'G:task-end', task: 'Task 1: t1', step: 'a reviewer', ambiguity: 'Doubt 1?' }] } })
  recordRuns(on)
  const seen = playDialogs(rig, ['Publish', 'Stop answering'])
  await start($)

  await $.command.run({ command: 'pb-questions', args: '' })

  expect(seen.map(ask => ask.question.split('\n')[0])).toEqual(['2 need your answer.', 'Task 1: t1 · a reviewer:'])
})
