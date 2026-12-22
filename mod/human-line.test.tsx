// Scenario human-line: the run waits on a line only the human types (a refusal whose only way through is a pb human
// verb). The pane and the band say WAITING FOR YOU with the line, never "working". A pending config proposal is not such
// a wait: the run goes on, and the pane names it with its lines.
import { expect, test } from 'claude-code/testing'
import { paneLines, setupReplay } from './testing/replay'
import { LEDGER, SNAPSHOT_RUNNING, bandTexts } from './testing/band'
import { serve } from './testing/big-task'
import { firstGlance } from './testing/glance'
import { HEAVY } from './testing/time'

// With no unit open, the human's queue is the plan-level list (shared-node/human-queue.mjs).
const QUEUE = '.pairingbuddy/run/plan-questions.json'
const APPLY = '!.pairingbuddy/bin/pb human config apply 1'
const REFUSE = '!.pairingbuddy/bin/pb human config refuse 1'
const proposal = { kind: 'proposal', n: 1, file: 'git-config.json', key: 'pr.title_template', old: '{type}: {summary}', new: 'KEY-1 {summary}', reason: 'the team puts the ticket key first', status: 'pending', at: '2026-11-14T10:00:20.000Z', lines: { apply: APPLY, refuse: REFUSE } }
// Every step done, nothing running: the session waits on the human's line.
const BETWEEN = { ...SNAPSHOT_RUNNING, stage: { ...SNAPSHOT_RUNNING.stage, status: 'done' } }

test('a pending config proposal holds nothing up, so the pane does not read as waiting for you', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  await serve($, rig, { [LEDGER]: SNAPSHOT_RUNNING, [QUEUE]: { questions: [proposal] } })

  const lines = await paneLines($, { bodyColumns: 120 })
  const band = (await bandTexts($, { bodyColumns: 120 })).join('')

  expect(lines.join('\n'), 'the pane').not.toContain('WAITING FOR YOU')
  expect(band, 'the band').not.toContain('WAITING FOR YOU')
})

test('FOR YOU shows what a pending config change does and why, and where to answer it, while the run goes on', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  await serve($, rig, { [LEDGER]: SNAPSHOT_RUNNING, [QUEUE]: { questions: [proposal] } })

  const text = (await paneLines($, { bodyColumns: 160 })).join('\n')

  expect(text, 'FOR YOU asks for it').toContain('1 needs your answer · /pb-questions')
  expect(text, 'with its summary').toContain('config change: git-config.json › pr.title_template: {type}: {summary} → KEY-1 {summary}. Why: the team puts the ticket key first')
})

test('a long config change summary keeps to two lines in the pane, cut with an ellipsis', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  const long = { ...proposal, reason: 'the team puts the ticket key first, '.repeat(8) }
  await serve($, rig, { [LEDGER]: SNAPSHOT_RUNNING, [QUEUE]: { questions: [long] } })

  const lines = await paneLines($, { bodyColumns: 80 })
  const at = lines.findIndex(line => line.includes('config change: git-config.json'))

  expect(at, 'the summary is shown').toBeGreaterThan(-1)
  expect(lines[at + 1], 'its second line ends cut').toMatch(/…\s*$/)
  expect(lines[at + 2] ?? '', 'and no third').not.toContain('ticket key first')
})

test('a refusal pb handed the human a line for reads as waiting for you, with that line', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  const line = '!.pairingbuddy/bin/pb test --full'
  const refusal = { verb: 'task end', message: `the last full suite run failed, so the task cannot end. Nothing was touched: ask the human to type ${line}`, lines: [line], at: '2026-11-14T10:00:20.000Z' }
  await serve($, rig, { [LEDGER]: BETWEEN, '.pairingbuddy/run/human-wait.json': refusal })

  const lines = await paneLines($, { bodyColumns: 120 })

  expect(firstGlance(lines)[0]).toBe('⏸ WAITING FOR YOU · type the line pb task end gave you')
  expect(lines.join('\n')).toContain(line)
})
