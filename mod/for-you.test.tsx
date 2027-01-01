// Scenario waiting-in-your-face (live, 2026-12-16): "It is not clear to me if there are unanswered questions when I look at
// the mod." STATUS hid "15 questions for you · 13 probably settled · 2 parked units wait" after "working", in its plain colour,
// and the band said nothing once the run was between steps. Now what needs the human has its own first row, FOR YOU, above
// GOAL, in the colour a wait takes; it counts only what needs an answer (shared-node/needs-you.mjs forYou), the probably
// settled ones on a dimmer line; STATUS keeps to the run; and the band carries a marker, pane closed or open.
import { expect, test } from 'claude-code/testing'
import { PANE, paneLines, setupReplay, type Rig } from './testing/replay'
import { BAND, LEDGER, ROOT, SNAPSHOT_RUNNING, bandTexts, start } from './testing/band'
import { POLL_MS } from './poll'
import { HEAVY } from './testing/time'

const UNIT = '.pairingbuddy/run/unit.json'
const PLAN_QUESTIONS = '.pairingbuddy/run/plan-questions.json'
const question = (ambiguity: string, extra = {}) => ({ gate: 'G:task-end', task: 'Task 1: one', step: 'a reviewer', ambiguity, ...extra })
const settled = Array.from({ length: 13 }, (_, i) => question(`Settled ${i}?`, { likelySettled: true }))
const unitWith = (questions: unknown[]) => ({ unit: null, plan: null, tracer: null, branch: 'feat/x', base: 'main', baseSha: 'abc', tasks: [], commits: [], questions })
// Outside auto, where every open question needs an answer (under auto only one the run waits on: recovering-stop.test.tsx).
const running = { ...SNAPSHOT_RUNNING, policy: { mode: 'default', source: 'permission_mode' }, kind: 'code', taskType: 'new_feature', stage: { name: 'code-tdd', status: 'active', runId: null, attempt: 1, startedAt: '2026-11-14T10:00:00.000Z' } }
const between = { ...running, stage: { ...running.stage, status: 'done' }, stages: [{ name: 'code-scenarios', status: 'done' }] }

const parkedAt = (id: string, unit: string) => ({
  [`.pairingbuddy/parked/${id}/parked.json`]: { id, unit, kind: 'human-task', branch: null, why: `its next task, "Task 126: [HUMAN] Look at ${unit}", is a human task` },
})
const twoParked = { ...parkedAt('001-t11b', 'T11b Planning and design-ux views'), ...parkedAt('002-t12c1', 'T12c1 Guardian and solo-progress') }
const live = { [UNIT]: unitWith([...settled, question('Which port should the server use?'), question('Keep the old flag?')]), ...twoParked }

function serve(rig: Rig, files: Record<string, unknown>) {
  rig.served.clear()
  for (const [path, value] of Object.entries(files)) rig.served.set(`${ROOT}/${path}`, JSON.stringify(value))
}

async function polled($: any, on: Function, files: Record<string, unknown>) {
  const rig = setupReplay(on)
  serve(rig, files)
  await rig.clock.set(Date.parse('2026-11-14T10:01:00.000Z'))
  await start($)
  await rig.clock.advance(POLL_MS * 2)
}

type Node = { text: string; props: Record<string, unknown> }
async function paneNodes($: any, columns = 80): Promise<Node[]> {
  const pane = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: columns }, surface: 'terminal' })
  const nodes = (await pane.findAll({ type: 'Text' })) as Node[]
  await pane.unmount()
  return nodes
}
async function bandNodes($: any, columns = 80): Promise<Node[]> {
  const band = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: columns }, surface: 'terminal' })
  const nodes = (await band.findAll({ type: 'Text' })) as Node[]
  await band.unmount()
  return nodes
}

test('what needs you leads the pane on its own row above GOAL, counting only what needs an answer', HEAVY, async ($, on) => {
  await polled($, on, { [LEDGER]: running, ...live })
  const lines = await paneLines($)

  const at = lines.findIndex(line => line.startsWith('FOR YOU'))
  expect(at, `a FOR YOU row: ${JSON.stringify(lines)}`).toBeGreaterThan(-1)
  expect(lines.findIndex(line => line.startsWith('GOAL')), 'above GOAL').toBeGreaterThan(at)
  expect(lines[at], 'two parked units and two open questions; the probably settled ones apart').toMatch(/^FOR YOU\s+4 need your answer · \/pb-questions$/)
  expect(lines[at + 1].trim(), 'the names, parked units first, as many whole ones as fit, then a count').toBe('T11b Planning and design-ux views · +2 more')
  expect(lines[at + 2].trim()).toBe('13 probably settled, one click to close')
  const wide = await paneLines($, { bodyColumns: 130 })
  expect(wide[wide.findIndex(line => line.startsWith('FOR YOU')) + 1].trim(), 'a wider pane names more; the two questions, raised in one task, are named once by that task, counted').toBe('T11b Planning and design-ux views · T12c1 Guardian and solo-progress · Task 1 ×2')
})

test('STATUS keeps to the run: no questions and no parked units in it', HEAVY, async ($, on) => {
  await polled($, on, { [LEDGER]: running, ...live })
  const lines = await paneLines($)

  const status = lines.slice(lines.findIndex(line => line.startsWith('STATUS'))).slice(0, 3).join(' ')
  expect(status, status).not.toMatch(/question|parked|probably settled/)
})

test('the FOR YOU row is in the colour a wait takes; the probably settled line is dim', HEAVY, async ($, on) => {
  await polled($, on, { [LEDGER]: running, ...live })
  const nodes = await paneNodes($)

  const label = nodes.find(node => node.text.startsWith('FOR YOU'))
  const head = nodes.find(node => node.text.startsWith('4 need your answer'))
  const quiet = nodes.find(node => node.text.startsWith('13 probably settled'))
  expect([label?.props.color, label?.props.bold, label?.props.inverse], 'the label stands out as a block').toEqual(['warning', true, true])
  expect([head?.props.color, head?.props.bold]).toEqual(['warning', true])
  expect(quiet?.props.dimColor).toBe(true)
})

test('under auto with the run going on, the row and the band marker are the quiet notice: warning, neither bold nor a block', HEAVY, async ($, on) => {
  await polled($, on, { [LEDGER]: { ...running, policy: SNAPSHOT_RUNNING.policy }, ...live })
  const nodes = await paneNodes($)
  const lead = (await bandNodes($)).find(node => node.text.startsWith('4 questions for you'))

  const label = nodes.find(node => node.text.startsWith('FOR YOU'))
  const head = nodes.find(node => node.text.startsWith('4 questions for you · /pb-questions'))
  expect([label?.props.dimColor, label?.props.inverse]).toEqual([true, undefined])
  expect([head?.props.color, head?.props.bold]).toEqual(['warning', false])
  expect([lead?.props.color, lead?.props.bold]).toEqual(['warning', false])
  expect(nodes.some(node => node.text.includes('need your answer'))).toBe(false)
})

test('with nothing waiting there is no FOR YOU row and no marker on the band', HEAVY, async ($, on) => {
  await polled($, on, { [LEDGER]: running, [UNIT]: unitWith([question('Done?', { answer: 'yes', answeredAt: 't' })]) })

  expect((await paneLines($)).some(line => line.startsWith('FOR YOU'))).toBe(false)
  expect((await bandTexts($)).join('')).not.toContain('◆')
})

test('only probably settled questions get a dim row that says where to close them, and no band marker', HEAVY, async ($, on) => {
  await polled($, on, { [LEDGER]: running, [UNIT]: unitWith(settled) })
  const nodes = await paneNodes($)

  const head = nodes.find(node => node.text.startsWith('13 probably settled'))
  expect([head?.text, head?.props.dimColor]).toEqual(['13 probably settled, one click to close · /pb-questions', true])
  expect((await bandTexts($)).join('')).not.toContain('◆')
})

// The band is the one line a human cycling sessions sees with the pane closed: the marker stands there in every state.
for (const [name, files] of [
  ['a step runs', { [LEDGER]: running, ...live }],
  ['the run is between steps', { [LEDGER]: between, ...live }],
  ['no run is open', twoParked],
] as const) {
  test(`the band marks what needs you while ${name}`, HEAVY, async ($, on) => {
    await polled($, on, files)
    const nodes = await bandNodes($)

    const marker = nodes.find(node => node.text.startsWith('◆'))
    const need = name === 'no run is open' ? 2 : 4
    expect([marker?.text, marker?.props.color, marker?.props.bold], JSON.stringify(nodes.map(node => node.text))).toEqual([`◆ ${need} need you · /pb-questions`, 'warning', true])
  })
}

test('the band marks what needs you with the pane shown too', HEAVY, async ($, on) => {
  on('ui.panes', () => ({ value: [{ id: 'pairingbuddy', isShown: true, isPlaced: true }] }))
  await polled($, on, { [LEDGER]: running, ...live })

  expect((await bandNodes($)).map(node => node.text)).toContain('◆ 4 need you · /pb-questions')
})

// Explicit bounds: every line keeps to the width, the marker shortening before anything is cut.
test('a narrow pane and band keep every line inside the width', HEAVY, async ($, on) => {
  await polled($, on, { [LEDGER]: between, ...live })

  for (const columns of [30, 44, 60]) {
    const lines = await paneLines($, { bodyColumns: columns })
    const at = lines.findIndex(line => line.startsWith('FOR YOU'))
    for (const line of lines.slice(at, at + 3)) expect([...line].length <= columns, `${columns}: ${line}`).toBe(true)
    const band = (await bandNodes($, columns)).filter(node => !/^─+$/.test(node.text) && !/^ +$/.test(node.text))
    const row = band.find(node => node.text.startsWith('◆'))
    expect(row, `${columns}: the marker stays`).toBeDefined()
  }
  expect((await bandNodes($, 30)).map(node => node.text)).toContain('◆ 4 need you')
})

// With no unit open the session's questions are about the plan (run/plan-questions.json): /pb-questions asks them, so they count.
test('questions about the plan count when no unit is open', HEAVY, async ($, on) => {
  await polled($, on, { [LEDGER]: running, [PLAN_QUESTIONS]: { questions: [question('Split T3?')] } })

  expect((await paneLines($)).find(line => line.startsWith('FOR YOU'))).toMatch(/1 needs your answer/)
})
