// Scenario answer-any-time: /pb-questions, one command with no words, goes straight to the first question that needs an
// answer, one dialog at a time; "see all" opens them all on a page instead. No menu stands in front (live, 2026-12-16: the
// human read "Answer them now / See them all first" as noise). An answer is recorded through pb human answer, so the mod
// itself writes nothing outside the reports folder.
import { expect, test } from 'claude-code/testing'
import { setupReplay } from './testing/replay'
import { ROOT, start } from './testing/band'
import { recordReportCalls } from './testing/report'
import { REPORTS_DIR } from './report'
import { HEAVY } from './testing/time'

const UNIT = `${ROOT}/.pairingbuddy/run/unit.json`
const question = (n: number, extra = {}) => ({ gate: 'G:task-end', task: `Task ${n}: t${n}`, step: 'a reviewer', ambiguity: `Doubt ${n}?`, ...extra })
const unitWith = (questions: unknown[], more?: number) => JSON.stringify({ unit: 'T1a Solo', plan: 'docs/plan.md', tasks: [], commits: [], questions, ...(more === undefined ? {} : { questionsMore: more }) })

function recordRuns(on: Function, reply: { exitCode: number; stdout?: string; stderr?: string }) {
  const runs: { argv: string[]; cwd?: string }[] = []
  on('process.run', async (_: unknown, e: { argv: string[]; init?: { cwd?: string } }) => {
    runs.push({ argv: e.argv, cwd: e.init?.cwd })
    return { value: { stdout: reply.stdout ?? '', stderr: reply.stderr ?? '', exitCode: reply.exitCode } }
  })
  return runs
}

// The walk: /pb-questions asks the open questions one dialog at a time. The test plays the person: each entry of
// `replies` answers one dialog with a label or typed words, and `null` dismisses it (Esc).
function recordWrites(on: Function) {
  const writes: { path: string; text: string }[] = []
  on('fs.write', async (_: unknown, e: { path: string; text: string }) => (writes.push(e), { value: undefined }))
  return writes
}

function playDialogs(rig: { onToolCall?: (e: any) => unknown }, replies: (string | null)[]) {
  const asked: { question: string; header: string; options: string[] }[] = []
  rig.onToolCall = (e: any) => {
    if (e.tool !== 'AskUserQuestion') return undefined
    const [q] = e.questions
    asked.push({ question: q.question, header: q.header, options: q.options.map((o: { label: string }) => o.label) })
    const reply = replies[asked.length - 1]
    if (reply === null || reply === undefined) return { deny: 'dismissed' }
    return { result: { questions: e.questions, answers: { [q.question]: reply } } }
  }
  return asked
}

test('pb-questions stops the walk at once when a question dialog is dismissed with Esc, and records nothing more', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  rig.served.set(UNIT, unitWith([question(1), question(2), question(3)]))
  recordWrites(on)
  const runs = recordRuns(on, { exitCode: 0, stdout: JSON.stringify({ ok: true, open: 2 }) })
  const asked = playDialogs(rig, ['Yes.', null, 'never asked'])
  await start($)

  const result: any = await $.command.run({ command: 'pb-questions', args: '' })

  expect(asked.length, 'no dialog after the dismissed one').toBe(2)
  expect(runs.filter(r => r.argv[0] === 'node').map(r => r.argv[4])).toEqual(['1'])
  expect(result?.text).toBe('Pairing Buddy: answered 1 · 2 still open · /pb-questions to come back')
})

// A bare count an older pb left (questionsMore) is no question the walk can show, so it is never counted as still open.
test('pb-questions counts as still open only the questions it can show', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  rig.served.set(UNIT, unitWith([question(1), question(2)], 6))
  recordWrites(on)
  recordRuns(on, { exitCode: 0, stdout: JSON.stringify({ ok: true, open: 1 }) })
  const asked = playDialogs(rig, ['Yes.', 'Stop answering'])
  await start($)

  const result: any = await $.command.run({ command: 'pb-questions', args: '' })

  expect(asked[0].question, 'the first dialog counts the listed ones').toMatch(/^2 need your answer\.\n\n/)
  expect(result?.text).toBe('Pairing Buddy: answered 1 · 1 still open · /pb-questions to come back')
})

test('pb-questions skips a question when told and goes on to the next, leaving the skipped one open', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  rig.served.set(UNIT, unitWith([question(1), question(2, { answer: 'Done.', answeredAt: 't' }), question(3)]))
  recordWrites(on)
  const runs = recordRuns(on, { exitCode: 0, stdout: JSON.stringify({ ok: true, open: 1 }) })
  const asked = playDialogs(rig, ['Skip this one', 'Only on main.'])
  await start($)

  const result: any = await $.command.run({ command: 'pb-questions', args: '' })

  expect(asked.map(a => a.header), 'only open questions, counted among themselves').toEqual(['Q 1 of 2', 'Q 2 of 2'])
  expect(runs.filter(r => r.argv[0] === 'node').map(r => r.argv.slice(4))).toEqual([['3', 'Only on main.']])
  expect(result?.text).toBe('Pairing Buddy: answered 1 · 1 still open · /pb-questions to come back')
})

test('pb-questions offers up to two of the reviewer suggested answers first, and records the one chosen as the answer', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  rig.served.set(UNIT, unitWith([question(1, { options: ['Always draft', 'Draft on main only', 'Never draft'] })]))
  recordWrites(on)
  const runs = recordRuns(on, { exitCode: 0, stdout: JSON.stringify({ ok: true, open: 0 }) })
  const asked = playDialogs(rig, ['Draft on main only'])
  await start($)

  await $.command.run({ command: 'pb-questions', args: '' })

  expect(asked[0].options).toEqual(['Always draft', 'Draft on main only', 'Skip this one', 'Stop answering'])
  expect(runs.filter(r => r.argv[0] === 'node').map(r => r.argv.slice(4))).toEqual([['1', 'Draft on main only']])
})

test('pb-questions goes straight to the first question, with the count on top, and walks them one dialog at a time', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  rig.served.set(UNIT, unitWith([question(1), question(2), question(3)]))
  recordWrites(on)
  const runs = recordRuns(on, { exitCode: 0, stdout: JSON.stringify({ ok: true, open: 2 }) })
  const asked = playDialogs(rig, ['Drafts, always.', 'Stop answering'])
  await start($)

  const result: any = await $.command.run({ command: 'pb-questions', args: '' })

  expect(asked.map(a => a.header), 'no menu: the questions themselves').toEqual(['Q 1 of 3', 'Q 2 of 3'])
  expect(asked[0].question, 'the first question opens with the count and ends by saying how to answer it').toBe('3 need your answer.\n\nTask 1: t1 · a reviewer:\nDoubt 1?\n\nTo answer, pick a suggestion or choose "Type something" and write your answer. "Skip this one" leaves it for later; "Stop answering" ends here.')
  expect(runs.filter(r => r.argv[0] === 'node').map(r => r.argv.slice(2))).toEqual([['human', 'answer', '1', 'Drafts, always.']])
  expect(result?.text).toBe('Pairing Buddy: answered 1 · 2 still open · /pb-questions to come back')
})

test('pb-questions closed with Esc at the first question records nothing, writes no page, and says so', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  rig.served.set(UNIT, unitWith([question(1)]))
  const writes = recordWrites(on)
  const runs = recordRuns(on, { exitCode: 0 })
  const asked = playDialogs(rig, [null])
  await start($)

  const result: any = await $.command.run({ command: 'pb-questions', args: '' })

  expect(asked.length).toBe(1)
  expect(runs).toEqual([])
  expect(writes).toEqual([])
  expect(result?.text).toBe('Pairing Buddy: answered 0 · 1 still open · /pb-questions to come back')
})

test('pb-questions with no questions at all asks nothing and says so', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  rig.served.set(UNIT, unitWith([]))
  const writes = recordWrites(on)
  const asked = playDialogs(rig, [])
  await start($)

  const result: any = await $.command.run({ command: 'pb-questions', args: '' })

  expect(asked).toEqual([])
  expect(writes).toEqual([])
  expect(result?.text).toBe('Pairing Buddy: no questions for you right now')
})

test('pb-questions with none open but some answered offers to see what was answered, and opens the page on that choice', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  rig.served.set(UNIT, unitWith([question(1, { answer: 'Yes.', answeredAt: 't' }), question(2, { answer: 'No.', answeredAt: 't' })]))
  const { writes } = recordReportCalls(on)
  const asked = playDialogs(rig, ['See what you answered'])
  await start($)

  const result: any = await $.command.run({ command: 'pb-questions', args: '' })

  expect(asked[0]).toEqual({ question: 'No questions are open. You answered 2.', header: 'Questions', options: ['See what you answered', 'Close'] })
  expect(writes.length).toBe(1)
  expect(result?.text).toBe(`Pairing Buddy: 2 questions you answered, opened in your browser: ${writes[0].path}`)
})

// Under auto mode with a run open, the gate denies the session's own AskUserQuestion. The bottom tool.check stands in for that
// verdict, as the engine folds the PreToolUse hook's deny into it. The walk is this plugin's own dialog, so it still opens.
const GATE_DENY = 'Under auto mode nobody is asked while a run or unit is open: only the question pb gate eval gives reaches the human.'
// The gate is a settings PreToolUse hook: its deny comes in tool.call, before tool.check could ever overrule it.
function gateDeniesQuestions(on: Function) {
  on('classic.PreToolUse', (_: unknown, e: { tool: string }, next: Function) => (e.tool === 'AskUserQuestion' ? { deny: GATE_DENY } : next(e)))
}

test('pb-questions walks the questions even where the gate denies the session its own questions', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  rig.served.set(UNIT, unitWith([question(1), question(2)]))
  gateDeniesQuestions(on)
  recordWrites(on)
  const runs = recordRuns(on, { exitCode: 0, stdout: JSON.stringify({ ok: true, open: 1 }) })
  const asked = playDialogs(rig, ['Yes.', 'Stop answering'])
  await start($)

  const result: any = await $.command.run({ command: 'pb-questions', args: '' })

  expect(asked.map(a => a.header)).toEqual(['Q 1 of 2', 'Q 2 of 2'])
  expect(runs.filter(r => r.argv[0] === 'node').map(r => r.argv[4])).toEqual(['1'])
  expect(result?.text).toBe('Pairing Buddy: answered 1 · 1 still open · /pb-questions to come back')
})

test('the session own question stays denied where the gate denies it: only this plugin dialogs are let through', HEAVY, async ($, on) => {
  setupReplay(on)
  gateDeniesQuestions(on)
  await start($)

  // A deny resolves the call errored, its reason the text.
  const asked: any = await $.tool.call({ tool: 'AskUserQuestion', tool_use_id: 'tu1', questions: [{ question: 'Go on?', header: 'Go on', options: [] }] })

  expect({ isError: asked.isError, text: asked.text }).toEqual({ isError: true, text: GATE_DENY })
})

test('pb-questions opens the page instead when its dialog cannot open, and says so, rather than reading it as Esc', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  rig.served.set(UNIT, unitWith([question(1), question(2)]))
  const { writes } = recordReportCalls(on)
  rig.onToolCall = (e: any) => (e.tool === 'AskUserQuestion' ? { deny: 'no one to ask in a -p run' } : undefined)
  await start($)

  const result: any = await $.command.run({ command: 'pb-questions', args: '' })

  expect(writes.length, 'the questions page').toBe(1)
  expect(result?.text).toBe(`Pairing Buddy: couldn't open the dialog (no answer (no one to ask in a -p run)); opened the page instead: ${writes[0].path}`)
})

test('pb-questions with words that say see all opens the page instead of the walk', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  rig.served.set(UNIT, unitWith([question(1)]))
  const { writes } = recordReportCalls(on)
  const asked = playDialogs(rig, [])
  await start($)

  await $.command.run({ command: 'pb-questions', args: 'see all' })

  expect({ dialogs: asked.length, pages: writes.length }).toEqual({ dialogs: 0, pages: 1 })
})

test('pb-questions with no unit open walks the plan-level questions', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  rig.served.set(`${ROOT}/.pairingbuddy/run/plan-questions.json`, JSON.stringify({ questions: [question(1, { gate: 'plan' })] }))
  recordWrites(on)
  const runs = recordRuns(on, { exitCode: 0, stdout: JSON.stringify({ ok: true, open: 0 }) })
  playDialogs(rig, ['Yes.'])
  await start($)

  await $.command.run({ command: 'pb-questions', args: '' })

  expect(runs.filter(r => r.argv[0] === 'node').map(r => r.argv.slice(4))).toEqual([['1', 'Yes.']])
})

// The probably-settled questions stand in front of nothing: the walk asks the ones that need an answer, and one last screen
// closes the settled ones with one choice, recommended, as their tasks ended with the full suite passing.
test('pb-questions walks what needs an answer first, then closes the probably-settled with one last choice', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  rig.served.set(UNIT, unitWith([question(1, { likelySettled: true }), question(2), question(3, { likelySettled: true })]))
  recordWrites(on)
  const runs = recordRuns(on, { exitCode: 0, stdout: JSON.stringify({ ok: true, closed: 2, open: 0 }) })
  const asked = playDialogs(rig, ['Only on main.', 'Close the 2 probably settled (recommended)'])
  await start($)

  const result: any = await $.command.run({ command: 'pb-questions', args: '' })

  expect(asked.map(a => a.header)).toEqual(['Q 1 of 1', 'Settled'])
  // The opening line splits them as the pane's FOR YOU row does (shared-node/needs-you.mjs), so the numbers agree.
  expect(asked[0].question).toMatch(/^1 needs your answer, 2 probably settled\.\n\nTask 2: t2/)
  expect(asked[1].options).toEqual(['Close the 2 probably settled (recommended)', 'Leave them open'])
  expect(asked[1].question).toMatch(/2 questions are probably settled: their tasks ended with the full suite passing\.\n· Doubt 1\?\n· Doubt 3\?/)
  expect(runs.filter(r => r.argv[0] === 'node').map(r => r.argv.slice(2))).toEqual([['human', 'answer', '2', 'Only on main.'], ['human', 'answer', 'settled']])
  expect(result?.text).toBe('Pairing Buddy: closed 2 probably settled · 0 still open · /pb-questions to come back')
})

// Live (2026-12-18): the human answered every question a tests-not-built stop raised, and nothing said the stop was now
// answered; the session had to work out by itself what came next. The walk's last line says so, by the one rule the pane
// reads (shared-node/needs-you.mjs stopStanding).
test('pb-questions says the stop is answered once the last question it raised is, and what comes next', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  const stop = { code: 'tests-not-built', reason: 'tests-not-built: behaviour', seq: 9 }
  const linked = question(1, { forStop: { code: stop.code, seq: stop.seq } })
  rig.served.set(UNIT, unitWith([linked]))
  rig.served.set(`${ROOT}/.pairingbuddy/run/task/ledger.json`, JSON.stringify({ stop }))
  recordWrites(on)
  on('process.run', async () => {
    rig.served.set(UNIT, unitWith([{ ...linked, answer: 'They already have tests.' }]))
    return { value: { stdout: JSON.stringify({ ok: true, open: 0 }), stderr: '', exitCode: 0 } }
  })
  playDialogs(rig, ['They already have tests.'])
  await start($)

  const result: any = await $.command.run({ command: 'pb-questions', args: '' })

  expect(result?.text).toBe('Pairing Buddy: answered 1 · 0 still open · /pb-questions to come back · tests of the task could not be built: answered · the session goes on')
})

// A config change pb applied while the run went on is offered here for the end review, with what it changed and why, so the
// human keeps or reverses it in the dialog instead of typing a line.
const configChange = { kind: 'proposal', n: 1, file: 'test-config.json', key: 'runners.frontend', old: null, new: { name: 'web', command: 'npm run test:web', test_directory: 'web/tests', file_pattern: '*.test.ts' }, reason: 'the frontend tests need their own runner', status: 'applied', by: 'pb', lines: { reverse: '!.pairingbuddy/bin/pb human config reverse 1' } }

// The changes are the project's (shared-node/unit-files.mjs proposalsPathOf): offered with no unit or run record at all.
const PROPOSALS = `${ROOT}/.pairingbuddy/run/proposals.json`
const stored = JSON.stringify({ proposals: [configChange] })

test('pb-questions offers a config change pb made with its summary, and Keep it runs pb human config keep', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  rig.served.set(PROPOSALS, stored)
  recordWrites(on)
  const runs = recordRuns(on, { exitCode: 0, stdout: JSON.stringify({ ok: true }) })
  const asked = playDialogs(rig, ['Keep it'])
  await start($)

  const result: any = await $.command.run({ command: 'pb-questions', args: '' })

  expect(asked[0].question).toContain('pb changed the config: test-config.json › runners.frontend: nothing → npm run test:web, in web/tests, files *.test.ts. Why: the frontend tests need their own runner')
  expect(asked[0].options).toEqual(['Keep it', 'Reverse it', 'Skip this one', 'Stop answering'])
  expect(runs.filter(r => r.argv[0] === 'node').map(r => r.argv.slice(2))).toEqual([['human', 'config', 'keep', '1']])
  expect(result?.text).toBe('Pairing Buddy: 1 config change reviewed')
})

// Run in a linked worktree, the changes are the main checkout's (shared-node/project-store.mjs): the project's store every
// unit's worktree shares, so a change pb made in an earlier unit's worktree, since removed, is still offered.
test('in a linked worktree, pb-questions offers the config change kept in the main checkout', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  rig.served.set(`${ROOT}/.git`, 'gitdir: /work/main/.git/worktrees/project\n')
  rig.served.set('/work/main/.git/worktrees/project/commondir', '../..\n')
  rig.served.set('/work/main/.pairingbuddy/run/proposals.json', stored)
  recordWrites(on)
  const runs = recordRuns(on, { exitCode: 0, stdout: JSON.stringify({ ok: true }) })
  playDialogs(rig, ['Keep it'])
  await start($)

  const result: any = await $.command.run({ command: 'pb-questions', args: '' })

  expect(runs.filter(r => r.argv[0] === 'node').map(r => r.argv.slice(2))).toEqual([['human', 'config', 'keep', '1']])
  expect(result?.text).toBe('Pairing Buddy: 1 config change reviewed')
})

test('pb-questions offers the config change before the questions, and Reverse it runs pb human config reverse', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  rig.served.set(UNIT, unitWith([question(1)]))
  rig.served.set(PROPOSALS, stored)
  recordWrites(on)
  const runs = recordRuns(on, { exitCode: 0, stdout: JSON.stringify({ ok: true }) })
  const asked = playDialogs(rig, ['Reverse it', 'Stop answering'])
  await start($)

  await $.command.run({ command: 'pb-questions', args: '' })

  expect(asked.map(a => a.header)).toEqual(['Config 1/1', 'Q 1 of 1'])
  expect(asked[0].question, 'opens with the count FOR YOU shows: a change pb made needs no answer').toMatch(/^1 needs your answer\.\n\n/)
  expect(runs.filter(r => r.argv[0] === 'node').map(r => r.argv.slice(2))).toEqual([['human', 'config', 'reverse', '1']])
})

// Live: nine new runners, each asked on its own with the same "Keep it". Two or more changes waiting are offered together
// first: keep all, keep all of one kind, or go one by one as before. Each keep is still recorded per change by pb.
const runner = (n: number, id: string) => ({ ...configChange, n, key: `runners.${id}`, new: { command: `${id}/node_modules/.bin/vitest run --root ${id}` }, lines: { reverse: `!.pairingbuddy/bin/pb human config reverse ${n}` } })
const draftsFirst = { ...configChange, n: 4, file: 'git-config.json', key: 'pr.draft', old: false, new: true, reason: 'drafts first', lines: { reverse: '!.pairingbuddy/bin/pb human config reverse 4' } }
const mixed = JSON.stringify({ proposals: [runner(1, 'web'), runner(2, 'api'), runner(3, 'cli'), draftsFirst] })

test('pb-questions offers two or more config changes together, and Keep all keeps every one in one pb human config keep', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  rig.served.set(PROPOSALS, mixed)
  recordWrites(on)
  const runs = recordRuns(on, { exitCode: 0, stdout: JSON.stringify({ ok: true }) })
  const asked = playDialogs(rig, ['Keep all 4'])
  await start($)

  const result: any = await $.command.run({ command: 'pb-questions', args: '' })

  expect(asked.length).toBe(1)
  expect(asked[0].header).toBe('Config')
  expect(asked[0].options).toEqual(['Keep all 4', 'Keep all 3 of this kind', 'One by one', 'Stop answering'])
  expect(asked[0].question).toContain('4 config changes pb made wait for your review')
  expect(asked[0].question).toContain('test-config.json › runners.web: nothing → web/node_modules/.bin/vitest run --root web')
  expect(asked[0].question).toContain('3 of them are of this kind: test-config.json › runners.*')
  expect(runs.filter(r => r.argv[0] === 'node').map(r => r.argv.slice(2))).toEqual([['human', 'config', 'keep', '1', '2', '3', '4']])
  expect(result?.text).toBe('Pairing Buddy: 4 config changes reviewed')
})

test('pb-questions keeps all of one kind, then asks the change left on its own', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  rig.served.set(PROPOSALS, mixed)
  recordWrites(on)
  const runs = recordRuns(on, { exitCode: 0, stdout: JSON.stringify({ ok: true }) })
  const asked = playDialogs(rig, ['Keep all 3 of this kind', 'Reverse it'])
  await start($)

  const result: any = await $.command.run({ command: 'pb-questions', args: '' })

  expect(asked.map(a => a.header)).toEqual(['Config', 'Config 1/1'])
  expect(asked[1].question).toContain('git-config.json › pr.draft')
  expect(runs.filter(r => r.argv[0] === 'node').map(r => r.argv.slice(2))).toEqual([['human', 'config', 'keep', '1', '2', '3'], ['human', 'config', 'reverse', '4']])
  expect(result?.text).toBe('Pairing Buddy: 4 config changes reviewed')
})

test('pb-questions goes one by one when told, as before', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  rig.served.set(PROPOSALS, mixed)
  recordWrites(on)
  const runs = recordRuns(on, { exitCode: 0, stdout: JSON.stringify({ ok: true }) })
  const asked = playDialogs(rig, ['One by one', 'Keep it', 'Skip this one', 'Stop answering'])
  await start($)

  const result: any = await $.command.run({ command: 'pb-questions', args: 'config' })

  expect(asked.map(a => a.header)).toEqual(['Config', 'Config 1/4', 'Config 2/4', 'Config 3/4'])
  expect(asked[1].options).toEqual(['Keep it', 'Reverse it', 'Skip this one', 'Stop answering'])
  expect(runs.filter(r => r.argv[0] === 'node').map(r => r.argv.slice(2))).toEqual([['human', 'config', 'keep', '1']])
  expect(result?.text).toBe('Pairing Buddy: 1 config change reviewed · /pb-questions to come back')
})

test('pb-questions stops at the batch dialog on Stop answering or Esc, and records nothing', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  rig.served.set(PROPOSALS, JSON.stringify({ proposals: [runner(1, 'web'), runner(2, 'api')] }))
  recordWrites(on)
  const runs = recordRuns(on, { exitCode: 0, stdout: JSON.stringify({ ok: true }) })
  const asked = playDialogs(rig, [null])
  await start($)

  const result: any = await $.command.run({ command: 'pb-questions', args: '' })

  expect(asked[0].options, 'all of one kind: Keep all alone').toEqual(['Keep all 2', 'One by one', 'Stop answering'])
  expect(runs.filter(r => r.argv[0] === 'node')).toEqual([])
  expect(result?.text).toBe('Pairing Buddy: 0 config changes reviewed · /pb-questions to come back')
})

// The one door: everything pb waits on the human for is asked here as plain choices with what it does and why, and picking
// one runs the pb human verb, so no pb message hands the human a line to type (live, 2026-12-22: "WTF is it asking me to
// do?"). The waits a refusal kept (run/human-wait.json) and the run's gate come after the config changes.
const LEDGER = `${ROOT}/.pairingbuddy/run/task/ledger.json`
const WAIT = `${ROOT}/.pairingbuddy/run/human-wait.json`
const keptWait = (message: string, argv: string[], label: string) => JSON.stringify({ verb: 'plan next', message, lines: [`!.pairingbuddy/bin/pb human ${argv.join(' ')}`], actions: [{ label, argv }], at: '2026-12-22T10:00:00.000Z' })
const ACTIONS: [string, string[], string, string][] = [
  ['base', ['base', 'create', '--plan', 'docs/plan.md'], 'Create the base', 'Base 1 of 1'],
  ['task', ['task', 'done', '3', '--plan', 'docs/plan.md'], 'I did task 3', 'Task 1 of 1'],
  ['cut-test', ['cut-test', 't1', '--reason', 'needs a person'], 'Cut the test', 'Cut-test 1/1'],
  ['accept', ['accept', '--legacy', 'Release', '--plan', 'docs/plan.md'], 'Accept', 'Accept 1/1'],
]
for (const [kind, argv, label, header] of ACTIONS) {
  test(`pb-questions asks a kept ${kind} wait with its summary, and "${label}" runs pb human ${argv.join(' ')}`, HEAVY, async ($, on) => {
    const rig = setupReplay(on)
    rig.served.set(WAIT, keptWait(`pb waits on you for the ${kind} step`, argv, label))
    recordWrites(on)
    const runs = recordRuns(on, { exitCode: 0, stdout: JSON.stringify({ ok: true }) })
    const asked = playDialogs(rig, [label])
    await start($)

    const result: any = await $.command.run({ command: 'pb-questions', args: '' })

    expect(asked[0].question).toContain(`pb waits on you for the ${kind} step`)
    expect(asked[0].options).toEqual([label, 'Skip this one', 'Stop answering'])
    expect(asked[0].header).toBe(header)
    expect(runs.filter(r => r.argv[0] === 'node').map(r => r.argv.slice(2))).toEqual([['human', ...argv]])
    expect(result?.text).toBe('Pairing Buddy: 1 of 1 waiting step answered')
  })
}

test('pb-questions asks the gate that waits with its reason: Approve approves it, typed words send it back', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  rig.served.set(LEDGER, JSON.stringify({ stop: null, needsHuman: { gate: 'G:publish', reason: 'the pull request is ready', seq: 1 } }))
  recordWrites(on)
  const runs = recordRuns(on, { exitCode: 0, stdout: JSON.stringify({ ok: true }) })
  const asked = playDialogs(rig, ['Approve'])
  await start($)

  await $.command.run({ command: 'pb-questions', args: '' })
  playDialogs(rig, ['fix the title first'])
  await $.command.run({ command: 'pb-questions', args: '' })

  expect(asked[0].question).toContain('G:publish: the pull request is ready')
  expect(asked[0].options).toEqual(['Approve', 'Skip this one', 'Stop answering'])
  expect(runs.filter(r => r.argv[0] === 'node').map(r => r.argv.slice(2))).toEqual([['human', 'approve', 'G:publish'], ['human', 'approve', 'G:publish', 'fix the title first']])
})

test('pb-questions <kind> asks only the waits of that kind', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  rig.served.set(UNIT, unitWith([configChange]))
  rig.served.set(WAIT, keptWait('the base needs creating', ['base', 'create', '--plan', 'docs/plan.md'], 'Create the base'))
  recordWrites(on)
  recordRuns(on, { exitCode: 0, stdout: JSON.stringify({ ok: true }) })
  const asked = playDialogs(rig, ['Skip this one'])
  await start($)

  await $.command.run({ command: 'pb-questions', args: 'base' })

  expect(asked.map(a => a.header)).toEqual(['Base 1 of 1'])
})

// The leak hits not allowed are the question, whether or not pb kept the refusal that named them (a session that started
// its stage again has lost it).
test('pb-questions offers the leak decision for hits not allowed yet, with no kept refusal', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  rig.served.set(`${ROOT}/.pairingbuddy/run/leak-findings.json`, JSON.stringify([{ n: 1, kind: 'phone', where: 'the pull request body', shown: '+46…01', fingerprint: 'f'.repeat(64) }]))
  recordWrites(on)
  const runs = recordRuns(on, { exitCode: 0, stdout: JSON.stringify({ ok: true }) })
  const asked = playDialogs(rig, ['Allow all', 'Skip this one'])
  await start($)

  await $.command.run({ command: 'pb-questions', args: '' })

  expect(asked[0].question).toContain('phone +46…01 in the pull request body')
  expect(asked[0].options).toEqual(['Allow all', 'Skip this one', 'Stop answering'])
  expect(runs.filter(r => r.argv[0] === 'node').map(r => r.argv.slice(2))[0]).toEqual(['human', 'leak', 'allow', 'all'])
})

test('pb-questions done <n> records the task the human did at once, with no dialog', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  recordWrites(on)
  const runs = recordRuns(on, { exitCode: 0, stdout: JSON.stringify({ ok: true }) })
  const asked = playDialogs(rig, [])
  await start($)

  const result: any = await $.command.run({ command: 'pb-questions', args: 'done 3' })

  expect(asked.length).toBe(0)
  expect(runs.filter(r => r.argv[0] === 'node').map(r => r.argv.slice(2))).toEqual([['human', 'task', 'done', '3']])
  expect(result?.text).toBe('Pairing Buddy: done · pb human task done 3')
})
