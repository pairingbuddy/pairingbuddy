// Scenario plan-shows-now (live, 2026-12-16, asked twice): the open unit's task (Mend 2, from a review of PR 159, an earlier
// tracer) was in no plan unit's tasks, so the PLAN block anchored on the plan's first unticked task, in T8a, a parked unit,
// and nothing said what ran. Now the block anchors on the task running now, marked ▸ and "now" in the working colour under
// its tracer and unit rows; a parked unit waiting on the human reads ◆ "waits for you"; with nothing running the first PLAN
// line says so and names the next task.
import { expect, test } from 'claude-code/testing'
import { PANE, PLAN_PATH, paneLines, setupPlanReplay } from './testing/replay'
import { ACCENT_COLOUR } from './pane'
import { LEDGER_PATH, ROOT, SNAPSHOT_RUNNING, start } from './testing/band'
import { POLL_MS } from './poll'
import { HEAVY } from './testing/time'

type Harness = Parameters<typeof paneLines>[0]
type On = Parameters<typeof setupPlanReplay>[0]

// Earlier tracers, all done, so the window has ticked work above it as the live plan had.
const done = Array.from({ length: 3 }, (_, t) => [`### T${t + 1}: Tracer ${t + 1}`, '', ...Array.from({ length: 5 }, (_, i) => `- [x] Task ${t * 5 + i + 1}: Step ${t * 5 + i + 1}`), ''])
const LIVE_PLAN = [
  '# Plan', '', '## Tasks', '',
  ...done.flat(),
  '### T11w: Worktrees by default — Every unit builds in its own worktree', '',
  '#### PR: T11w Worktrees by default',
  'PR: https://github.com/example/repo/pull/159 branch: feat/worktrees-by-default', '',
  '- [x] Task 115a: worktree_root in git-config',
  '- [x] Task 115b: pb unit open creates the worktree',
  '- [x] Rework 3 in T11w Worktrees by default: a unit end cut short can be retried', '',
  '### T8: Planning — Planning runs as workflow stages', '',
  '#### PR: T8a Requirements and architecture stages', '',
  '- [x] Task 116: brainstorming skill',
  '- [x] Task 117: requirements stage',
  '- [ ] Rework 1 in T8a Requirements and architecture stages: What should change in "T8a Requirements and architecture stages"',
  '- [ ] Mend 1 in T8a Requirements and architecture stages: resolve the conflicts the merge left', '',
  '#### PR: T8b Tracers and sequence stages', '',
  '- [ ] Task 120: tracers stage',
  '- [ ] Task 121: sequence stage', '',
].join('\n')

const MEND_2 = 'Mend 2 in feat/worktrees-by-default: resolve the conflicts the merge of origin/feature/deterministic-workflows left at 137346b'
const sha = (n: number) => String(n).padStart(7, '0') + 'a'.repeat(33)
// The open unit came from a review of PR 159: no plan of its own, its record names only its branch and its pull request.
const OPEN_UNIT = { unit: null, plan: null, tracer: null, branch: 'feat/worktrees-by-default', base: 'feature/deterministic-workflows', baseSha: 'f7cee32', tasks: [{ title: 'Rework 3j in PR 159 (worktrees by default): the plan record hook' }], commits: [sha(1), sha(2), sha(3)], pr: { url: 'https://github.com/example/repo/pull/159' } }
// Set aside by pb with its reruns spent: it waits for the human's guidance whatever the plan says of its next task.
const T8A_PARKED = { unit: 'T8a Requirements and architecture stages', kind: 'decision', held: true, branch: 'feat/requirements-and-architecture-stages', why: 'pb set it aside' }
const RUNNING_MEND = { ...SNAPSHOT_RUNNING, kind: 'code', task: `${MEND_2}\n\nKeep both the unit's change and what the base brought in.`, plan: { path: PLAN_PATH, title: '' } }

// The PLAN rows of a pane `columns` wide and, when given, `room` body rows tall, after the mod has read `files`.
async function planBlock($: Harness, on: On, files: Record<string, unknown>, { columns = 100, room }: { columns?: number; room?: number } = {}): Promise<string[]> {
  const { rig } = setupPlanReplay(on, LIVE_PLAN)
  rig.served.delete(LEDGER_PATH)
  for (const [path, value] of Object.entries(files)) rig.served.set(`${ROOT}/${path}`, typeof value === 'string' ? value : JSON.stringify(value))
  await start($)
  await rig.clock.advance(POLL_MS * 2)
  const lines = await paneLines($, { bodyColumns: columns, ...(room === undefined ? {} : { scroll: { offset: 0, bodyRows: room } }) })
  const at = lines.findIndex(line => line.startsWith('PLAN'))
  if (at === -1) throw new Error(`no PLAN row in pane:\n${lines.join('\n')}`)
  return lines.slice(at)
}

const LIVE_FILES = {
  '.pairingbuddy/run/task/ledger.json': RUNNING_MEND,
  '.pairingbuddy/run/unit.json': OPEN_UNIT,
  '.pairingbuddy/parked/001-t8a-requirements-and-architecture-stages/parked.json': T8A_PARKED,
}

test('the block anchors on the task running now, in another tracer than the first unticked one, marked ▸ now under its tracer and unit', HEAVY, async ($, on) => {
  const rows = await planBlock($, on, LIVE_FILES)

  expect(rows, `the now row and its headings:\n${rows.join('\n')}`).toEqual(expect.arrayContaining([
    '         T11w: Worktrees by default — Every unit builds in its own worktree',
    '           ▸ unit · now',
    '             ▸ Mend 2 in feat/worktrees-by-default · now',
  ]))
  expect(rows, 'the parked unit waiting on the human says so').toContain('           ◆ T8a Requirements and architecture stages · waits for you')
  expect(rows.filter(row => row.includes('· now')).length, 'one task and its unit run now, nothing else').toBe(2)
})

test('in a short pane the now row and its headings are kept first, the rest counted around them', HEAVY, async ($, on) => {
  const rows = await planBlock($, on, LIVE_FILES, { room: 14 })

  expect(rows, `the now row is in the short block:\n${rows.join('\n')}`).toContain('             ▸ Mend 2 in feat/worktrees-by-default · now')
  expect(rows, 'with its tracer and unit').toEqual(expect.arrayContaining(['           ▸ unit · now']))
  expect(rows[0], 'what is cut above is counted').toMatch(/^PLAN     … \d+ tasks done above/)
})

test('the now row is drawn in the working colour, the waiting row in the FOR YOU colour', HEAVY, async ($, on) => {
  await planBlock($, on, LIVE_FILES)
  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const texts: any[] = await pane.findAll({ type: 'Text' })
  await pane.unmount()
  const now = texts.find(node => String(node.text ?? '').includes('▸ Mend 2'))
  const waits = texts.find(node => String(node.text ?? '').includes('◆ T8a'))

  expect(now?.props, 'the accent, bold, as STATUS draws "● working"').toMatchObject({ color: ACCENT_COLOUR, bold: true })
  expect(waits?.props, 'the warning colour, bold, as the FOR YOU row').toMatchObject({ color: 'warning', bold: true })
})

test('with nothing running, the first PLAN line says so and names the next task, past the unit waiting on you', HEAVY, async ($, on) => {
  // A unit is open with no run: between tasks, nothing runs.
  const between = { unit: 'T8b Tracers and sequence stages', plan: PLAN_PATH, branch: 'feat/tracers', base: 'main', baseSha: 'abc', tasks: [], commits: [] }
  const quiet = await planBlock($, on, { '.pairingbuddy/run/unit.json': between, '.pairingbuddy/parked/001-t8a-requirements-and-architecture-stages/parked.json': T8A_PARKED })

  expect(quiet[0], `the first line:\n${quiet.join('\n')}`).toBe('PLAN     nothing running · next: Task 120')
  expect(quiet.some(row => row.includes('▸')), 'no row is marked now').toBe(false)
})

// Finish before starting (live, 2026-12-16: "starting work on several tracer bullets but not finishing anything"): at the
// cap on unfinished units, with each of them waiting on the human, no new unit opens; PLAN and FOR YOU both say so.
test('at the cap on unfinished units, PLAN says no new unit opens and FOR YOU says they all wait for you', HEAVY, async ($, on) => {
  // No run and no unit open: every unit is parked, and the plan is the one the parked units name.
  const parkedOn = (unit: string, slug: string) => ({ unit, plan: PLAN_PATH, kind: 'decision', held: true, branch: `feat/${slug}`, why: 'pb set it aside' })
  const files = {
    '.pairingbuddy/parked/001-t8a-requirements-and-architecture-stages/parked.json': { ...T8A_PARKED, plan: PLAN_PATH },
    '.pairingbuddy/parked/002-t9a/parked.json': parkedOn('T9a Review lenses', 't9a'),
    '.pairingbuddy/parked/003-t12c1/parked.json': parkedOn('T12c1 Guardian', 't12c1'),
    // The cap git-config.json sets here; the default is 100.
    '.pairingbuddy/git-config.json': { unfinished_units: 3 },
  }
  const { rig } = setupPlanReplay(on, LIVE_PLAN)
  rig.served.delete(LEDGER_PATH)
  for (const [path, value] of Object.entries(files)) rig.served.set(`${ROOT}/${path}`, JSON.stringify(value))
  await start($)
  await rig.clock.advance(POLL_MS * 2)
  const lines = await paneLines($, { bodyColumns: 100 })
  const plan = lines.find(line => line.startsWith('PLAN'))
  const forYou = lines.find(line => line.startsWith('FOR YOU'))

  expect(plan, `the PLAN block's first line:\n${lines.join('\n')}`).toBe('PLAN     nothing running · no new unit: 3 unfinished, cap 3')
  expect(forYou?.trim(), `the FOR YOU head:\n${lines.join('\n')}`).toBe('FOR YOU  3 units wait for you; no new unit until one finishes · /pb-questions')
})

// A linked worktree with no git-config.json of its own runs on the main checkout's (shared-node/plan-store.mjs configFileOf).
test('in a linked worktree with no config of its own, the cap is the one the main checkout\'s git-config.json sets', HEAVY, async ($, on) => {
  const parkedOn = (unit: string, slug: string) => ({ unit, plan: PLAN_PATH, kind: 'decision', held: true, branch: `feat/${slug}`, why: 'pb set it aside' })
  const { rig } = setupPlanReplay(on, LIVE_PLAN)
  rig.served.delete(LEDGER_PATH)
  rig.served.set(`${ROOT}/.pairingbuddy/parked/001-t9a/parked.json`, JSON.stringify(parkedOn('T9a Review lenses', 't9a')))
  rig.served.set(`${ROOT}/.pairingbuddy/parked/002-t12c1/parked.json`, JSON.stringify(parkedOn('T12c1 Guardian', 't12c1')))
  rig.served.set(`${ROOT}/.git`, 'gitdir: /work/main/.git/worktrees/project\n')
  rig.served.set('/work/main/.git/worktrees/project/commondir', '../..\n')
  rig.served.set('/work/main/.pairingbuddy/git-config.json', JSON.stringify({ unfinished_units: 2 }))
  await start($)
  await rig.clock.advance(POLL_MS * 2)
  const lines = await paneLines($, { bodyColumns: 100 })

  expect(lines.find(line => line.startsWith('PLAN')), `the PLAN block's first line:\n${lines.join('\n')}`).toBe('PLAN     nothing running · no new unit: 2 unfinished, cap 2')
})

test('in a narrow pane every PLAN row keeps to the width, a cut title ending in …', HEAVY, async ($, on) => {
  const columns = 40
  const rows = await planBlock($, on, LIVE_FILES, { columns })

  for (const row of rows) expect([...row].length <= columns, `"${row}" is ${[...row].length} cells wide`).toBe(true)
  expect(rows.find(row => row.includes('▸ Mend')), 'the now row keeps its mark and its words').toMatch(/▸ Mend.*… · now$/)
})

test('FOR YOU names a question by what it is about, never by the start of its text', HEAVY, async ($, on) => {
  const question = { gate: 'session', task: 'between tasks', step: 'the session', ambiguity: 'pb unit rebase left merge 992a472 with conflict markers in 29 files' }
  const { rig } = setupPlanReplay(on, LIVE_PLAN)
  rig.served.set(LEDGER_PATH, JSON.stringify(RUNNING_MEND))
  rig.served.set(`${ROOT}/.pairingbuddy/run/unit.json`, JSON.stringify({ ...OPEN_UNIT, questions: [question] }))
  await start($)
  await rig.clock.advance(POLL_MS * 2)
  const lines = await paneLines($, { bodyColumns: 100 })
  const at = lines.findIndex(line => line.startsWith('FOR YOU'))

  expect(lines[at + 1]?.trim(), `the names line:\n${lines.join('\n')}`).toBe('feat/worktrees-by-default')
})
