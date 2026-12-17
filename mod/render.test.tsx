import { expect, mock, test } from 'claude-code/testing'
import { fitBand, glance } from '../shared-node/glance.mjs'
import { bandColumns, HINT, HINTS } from './band'
import { statusFirst } from './view'
import { plainName } from '../shared-node/plain-names.mjs'
import { POLL_MS } from './poll'
import { needingHuman, stopped } from './testing/alert'
import { PANE } from './testing/replay'
import { BAND, bandTexts, isBarPad, isGoalRow, isSeparatorRule, engine as bandEngine, LEDGER_PATH, SNAPSHOT_NO_STAGE, SNAPSHOT_RUNNING, SURFACES, ROOT, serveLedger, start, without, type Served } from './testing/band'
import { HEAVY } from './testing/time'
import { PANE_ID } from './pane-open'

// The band draws what the session's poll read, so each test starts a session first; the poll runs at session start.
function engine(on: Function, served: Served) {
  serveLedger(on, served)
  on('session.start', () => ({ cwd: ROOT }))
  on('command.register', (_: unknown, e: { name: string }) => ({ value: { command: e.name } }))
}

const json = (document: unknown) => JSON.stringify(document)

// Mounts the band on every surface and returns the text each one drew. Never throws on a bad ledger:
// a rejection is reported with the surface name.
async function drawnOnEverySurface($: any): Promise<Record<string, string>> {
  const drawn: Record<string, string> = {}
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface })
    const row = (await ui.findAll({ type: 'Text' })).filter((node: any) => !isSeparatorRule(node) && !isGoalRow(node))
    drawn[surface] = JSON.stringify(row)
    await ui.unmount()
  }
  return drawn
}

test('band draws the where segment of the current stage on every surface when the ledger has one', HEAVY, async ($, on) => {
  const served: Served = { ledger: json(SNAPSHOT_RUNNING), asked: [] }
  engine(on, served)
  await start($)

  const drawn = await drawnOnEverySurface($)

  for (const surface of SURFACES) {
    expect(drawn[surface], `${surface} band draws the where segment for a current stage`).toContain(plainName('code-scenarios'))
  }
  expect(served.asked, 'the band read <root>/<LEDGER>').toContain(LEDGER_PATH)
})

test('band draws one dim "Pairing Buddy · idle" on every surface without throwing when the ledger is absent, empty, truncated or missing its stage fields', HEAVY, async ($, on) => {
  const whole = json(SNAPSHOT_RUNNING)
  const ledgers: Record<string, string | undefined> = {
    absent: undefined,
    empty: '',
    truncated: whole.slice(0, Math.floor(whole.length / 2)),
    'no current stage yet': json(SNAPSHOT_NO_STAGE),
    'missing stage': json(without(SNAPSHOT_RUNNING, 'stage')),
    'missing stage and stages': json(without(SNAPSHOT_RUNNING, 'stage', 'stages')),
    'missing owner': json(without(SNAPSHOT_RUNNING, 'owner', 'stage')),
    'empty document': '{}',
  }

  const served: Served = { ledger: undefined, asked: [] }
  engine(on, served)

  for (const [name, ledger] of Object.entries(ledgers)) {
    served.ledger = ledger
    served.asked.length = 0
    await start($)

    const drawn = await drawnOnEverySurface($)

    for (const surface of SURFACES) {
      expect(drawn[surface], `${surface} band draws idle for a ${name} ledger`).toContain(name === 'no current stage yet' ? '"text":"between steps · next: ' : ['missing stage', 'missing stage and stages', 'missing owner', 'empty document'].includes(name) ? '"text":"run open' : 'Pairing Buddy · idle')
      expect(drawn[surface], `${surface} idle text is dim`).toContain('"dimColor":true')
    }
    expect(served.asked, `the band read <root>/<LEDGER> for a ${name} ledger`).toContain(LEDGER_PATH)
  }
})

test('before any poll the band draws one dim "Pairing Buddy · idle" on every surface and reads no file', HEAVY, async ($, on) => {
  const served: Served = { ledger: json(SNAPSHOT_RUNNING), asked: [] }
  engine(on, served)

  const drawn = await drawnOnEverySurface($)

  for (const surface of SURFACES) {
    expect(drawn[surface], `${surface} band draws idle with no poll yet`).toContain('Pairing Buddy · idle')
    expect(drawn[surface], `${surface} idle text is dim`).toContain('"dimColor":true')
  }
  expect(served.asked, 'drawing read no file').toEqual([])
})

const isSeparator = (text: string) => /^\s*[·│]\s*$/.test(text)
const WIDE = { bodyColumns: 200 }

test("the running band puts a separator between each glance segment", HEAVY, async ($, on) => {
  bandEngine(on)
  await start($)

  const shown = await bandTexts($, WIDE)

  const at = shown.findIndex(text => /agents?$/.test(text))
  expect(at, `the band draws a "spent" segment: ${JSON.stringify(shown)}`).toBeGreaterThan(0)
  expect(isSeparator(shown[at - 1]), `a separator is drawn right before "spent": ${JSON.stringify(shown)}`).toBe(true)
  expect(shown.join(''), `no segment runs into the next: ${JSON.stringify(shown)}`).not.toMatch(/scenarios\d|scenariostime/)
})

test("the running band ends with the commands hint, set off from the last segment by a separator", HEAVY, async ($, on) => {
  bandEngine(on)
  await start($)

  const shown = await bandTexts($, WIDE)

  expect(shown.at(-1), `the running band ends with each command after its label, so no word reads as an argument: ${JSON.stringify(shown)}`).toBe(' │ details: /pb · task: /pb-task · plan: /pb-plan · report: /pb-report ')
  expect(shown.some(text => text.includes('▸ details')), `no details button is drawn: ${JSON.stringify(shown)}`).toBe(false)
  expect(shown.join(' '), 'the band never names ctrl+x or a key it cannot back').not.toMatch(/ctrl\+x|tab\b/i)
})

// Report gives way first: the pane's WHY row, the stop options and the alerts all name /pb-report, so it is the one most
// reachable without the hint. Then plan (the PLAN block names /pb-plan), then task; details (/pb, the pane itself) stays.
test('the commands hint is lowest priority: a narrow band drops whole commands from the right, report first, then plan, then task', HEAVY, async ($, on) => {
  const content = statusFirst(glance({ ledger: SNAPSHOT_RUNNING, spawns: [], tests: [], now: 0 }).band)
  const fits = (columns: number, hint?: string) => JSON.stringify(fitBand(content, bandColumns(columns, hint))) === JSON.stringify(content)
  // The widest band that fits this form whole but not the next longer one.
  const widest = (i: number) => Array.from({ length: 300 }, (_, columns) => columns).find(columns => fits(columns, HINTS[i]) && !fits(columns, HINTS[i - 1]))!
  bandEngine(on, SNAPSHOT_RUNNING)
  await start($)

  expect(HINTS, 'the hint\'s forms, longest first, each whole commands').toEqual([
    'details: /pb · task: /pb-task · plan: /pb-plan · report: /pb-report',
    'details: /pb · task: /pb-task · plan: /pb-plan',
    'details: /pb · task: /pb-task',
    'details: /pb',
  ])
  expect(HINT, 'the whole hint is the longest form').toBe(HINTS[0])
  for (const [i, gone] of [[1, /report/], [2, /plan|report/], [3, /task|plan|report/]] as const) {
    const columns = widest(i)
    const shown = (await bandTexts($, { bodyColumns: columns })).join('')
    expect(shown, `at ${columns} columns the hint is its form ${i}: ${shown}`).toContain(`│ ${HINTS[i]} `)
    expect(shown.split('│').at(-1), `at ${columns} columns no part of a dropped command is left: ${shown}`).not.toMatch(gone)
    expect(shown, `at ${columns} columns no content is cut: ${shown}`).toContain(content[content.length - 1].text)
  }
})

// Under a shown pane the band is only the hint: whole at a wide pane, the longest form that fits at a narrow one, never cut.
test('under the shown pane the band\'s hint names every command when wide and drops whole commands from the right when narrow', HEAVY, async ($, on) => {
  const { shown } = bandEngine(on, SNAPSHOT_RUNNING)
  const clock = mock.clock(on, { now: 0 })
  shown.add(PANE_ID)
  await start($)
  await clock.advance(POLL_MS)

  const wide = (await bandTexts($, WIDE)).join('')
  const narrow = (await bandTexts($, { bodyColumns: 40 })).join('')

  expect(wide, 'wide: every command, task among them').toBe('details: /pb · task: /pb-task · plan: /pb-plan · report: /pb-report')
  expect(narrow, 'narrow (40 columns, 36 beside the [-] control): details and task, whole').toBe('details: /pb · task: /pb-task')
})

test('at 75 columns a standing stop has its bar whole and the details row under it fits with the hint only if it still fits', HEAVY, async ($, on) => {
  const COLUMNS = 75
  const run = bandEngine(on, stopped({ code: 'step-failed' }))
  await start($)
  // The person closed the pane the stop opened, so the band carries the bar.
  run.shown.clear()

  const shown = await bandTexts($, { bodyColumns: COLUMNS })

  // The bar has its own row; the details row under it is measured on its own.
  const [bar, ...details] = shown
  const joined = details.join('')
  expect(bar, 'the bar says why, whole').toBe('✗ STOPPED · a step kept failing')
  expect(joined.includes('/pb') ? joined.length <= COLUMNS : true, `the hint is shown only when the row still fits: ${JSON.stringify(shown)}`).toBe(true)
  expect(details.slice(0, 3), `every segment fits, so the hint gives way before any segment does: ${JSON.stringify(shown)}`).toEqual(['write test scenarios', ' │ ', '0 agents'])
  expect(joined.length, `the details row is within ${COLUMNS} columns: ${JSON.stringify(shown)}`).toBeLessThanOrEqual(COLUMNS)
})

test("the idle band draws without error and names no focus key it cannot back", HEAVY, async ($, on) => {
  const clock = mock.clock(on, { now: 0 })
  const run = bandEngine(on, null)
  await start($)
  const idle = await bandTexts($, WIDE)
  run.serve(SNAPSHOT_RUNNING)
  await clock.advance(POLL_MS)
  run.serve(null)
  await clock.advance(POLL_MS)

  const ended = await bandTexts($, WIDE)

  expect(idle.join(''), `with no ledger the band reads idle with the hint: ${JSON.stringify(idle)}`).toBe('Pairing Buddy · idle · details: /pb · task: /pb-task · plan: /pb-plan · report: /pb-report')
  expect(ended.join(''), `after a run ended the band reads last run finished with the hint, never empty: ${JSON.stringify(ended)}`).toContain('Pairing Buddy · last run finished · details: /pb · task: /pb-task · plan: /pb-plan · report: /pb-report')
  expect((idle.concat(ended)).join(' '), 'neither band names ctrl+x or a key it cannot back').not.toMatch(/ctrl\+x|\btab\b/i)
})

// Placeholders for band idle and colour cases (scenarios band-never-idle-with-live-ledger, theme-colours-in-band-and-pane).
const doneStage = (name: string, n: number) => ({ name, status: 'done', attempt: 1, startedAt: `2026-11-04T08:13:${10 + n}.000Z`, spend: { agents: 1, tokens: 0, tokensKnown: false } })
// Seq 6 of tests/smoke/recordings/t59-healthy: code-scenarios is done and code-tdd has not started.
const BETWEEN_SCENARIOS_AND_TDD = {
  ...SNAPSHOT_RUNNING,
  seq: 6,
  stage: { name: 'code-scenarios', status: 'done', runId: 'wf_76c46091-82d', attempt: 1, startedAt: '2026-11-04T08:13:26.472Z' },
  stages: [doneStage('intake', 0), doneStage('code-scenarios', 1)],
  gates: { ...SNAPSHOT_RUNNING.gates, 'G:type': { source: 'auto' } },
}
// Seq 2 of the same recording: right after pb run open, no stage yet.
const JUST_OPENED = { ...SNAPSHOT_NO_STAGE, seq: 2, owner: { sessionId: '3855343a-c693-4213-9f52-91a2ff2021ef', lastSeen: '2026-11-04T08:13:24.369Z' }, policy: { mode: 'auto', source: 'permission_mode' } }

test('between-stages-band-shows-next-step: a live ledger with stage not active and stages done up to a known point draws a band without idle that reads between steps with the next stage plain name', HEAVY, async ($, on) => {
  const cases: [string, unknown, string][] = [
    ['right after run open', JUST_OPENED, plainName('intake')],
    ['between code-scenarios and code-tdd', BETWEEN_SCENARIOS_AND_TDD, plainName('code-tdd')],
  ]
  const run = bandEngine(on, JUST_OPENED)
  for (const [name, ledger, next] of cases) {
    run.serve(ledger)
    await start($)

    const joined = (await bandTexts($, WIDE)).join('')

    expect(joined, `${name}: the band is not idle: ${joined}`).not.toContain('idle')
    expect(joined, `${name}: the band says between steps: ${joined}`).toContain('between steps')
    expect(joined, `${name}: the band names the next step: ${joined}`).toContain(`next: ${next}`)
  }
})

test('live-ledger-without-known-next-never-idle: a live ledger where no next stage can be named still draws a non-idle band saying the run is open with no invented step name', HEAVY, async ($, on) => {
  const everyStageDone = { ...BETWEEN_SCENARIOS_AND_TDD, stages: ['intake', 'code-scenarios', 'code-tdd', 'code-safety-net'].map(doneStage) }
  const ledgers: Record<string, unknown> = {
    'every stage done': everyStageDone,
    'stage object absent': without(JUST_OPENED, 'stage'),
    'stage object partial': { ...JUST_OPENED, stage: { name: '' } },
  }
  const run = bandEngine(on, JUST_OPENED)
  for (const [name, ledger] of Object.entries(ledgers)) {
    run.serve(ledger)
    await start($)

    const joined = (await bandTexts($, WIDE)).join('')

    expect(joined, `${name}: the band is not idle: ${joined}`).not.toContain('idle')
    expect(joined, `${name}: the band says the run is open: ${joined}`).toMatch(/run (is )?open|between steps|all steps done/)
    expect(joined, `${name}: no next step is invented: ${joined}`).not.toContain('next:')
  }
})

test('no-ledger-no-snapshot-stays-idle: with no ledger and no snapshot the band reads the dim idle text, and with no ledger but a snapshot it reads last run finished', HEAVY, async ($, on) => {
  const clock = mock.clock(on, { now: 0 })
  const run = bandEngine(on, null)
  await start($)
  const idle = await bandTexts($, WIDE)
  const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const dim = JSON.stringify((await band.findAll({ type: 'Text' })).find((node: any) => !isSeparatorRule(node)))
  await band.unmount()
  run.serve(BETWEEN_SCENARIOS_AND_TDD)
  await clock.advance(POLL_MS)
  run.serve(null)
  await clock.advance(POLL_MS)

  const ended = await bandTexts($, WIDE)

  expect(idle.join(''), `no ledger, no snapshot: idle with the hint: ${JSON.stringify(idle)}`).toBe('Pairing Buddy · idle · details: /pb · task: /pb-task · plan: /pb-plan · report: /pb-report')
  expect(dim, 'the idle text is dim').toContain('"dimColor":true')
  expect(ended.join(''), `no ledger but a snapshot: last run finished: ${JSON.stringify(ended)}`).toContain('Pairing Buddy · last run finished')
})

test('needs-you-and-stop-use-warning-or-error: a needs-you gate draws in warning and a stop in error in pane and band, while the spend stays dimColor and an unknown band segment is not drawn', HEAVY, async ($, on) => {
  const run = bandEngine(on, needingHuman())
  const nodes = async (surface: Record<string, unknown>): Promise<{ text: string; props: Record<string, unknown> }[]> => {
    const mounted = await $.ui.mount({ ...surface, surface: 'terminal' })
    const found = await mounted.findAll({ type: 'Text' })
    await mounted.unmount()
    return found
  }
  const band = { ...BAND, props: { ...BAND.props, bodyColumns: 200 } }
  const starting = (nodes: { text: string }[], prefix: string) => nodes.find(node => node.text.startsWith(prefix))!

  await start($)
  // Each band is read with the pane closed: with it shown, the pane's bar carries the alert and the band repeats nothing.
  run.shown.clear()
  const gateBand = await nodes(band)
  run.serve(stopped({ code: 'step-failed' }))
  await $.session.start({ cwd: ROOT, surface: null, isInteractive: true })
  run.shown.clear()
  const stopBand = await nodes(band)
  const stopPane = await nodes(PANE)

  expect(starting(gateBand, '⏸ WAITING FOR YOU').props.color, 'a needs-you gate in the band is warning').toBe('warning')
  expect(starting(stopBand, '✗ STOPPED').props.color, 'a stop in the band is error').toBe('error')
  expect(starting(stopPane, '✗ STOPPED').props.color, 'a stop in the pane STATUS row is error').toBe('error')
  expect(gateBand.find(node => node.text.startsWith('looping:')), 'an unknown band segment is not drawn').toBeUndefined()
  expect(starting(gateBand, '0 agents').props.dimColor, 'the band spend segment is dim').toBe(true)
  expect(starting(stopPane, '0 agents').props.dimColor, 'the pane SPENT row is dim').toBe(true)
})

test('band-leads-with-needs-you-at-a-gate', HEAVY, async ($, on) => {
  const waiting = { ...BETWEEN_SCENARIOS_AND_TDD, needsHuman: { gate: 'G:scenarios', reason: 'the human decides', seq: 6 } }
  const run = bandEngine(on, waiting)
  await start($)
  run.shown.clear()

  const band = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 200 }, surface: 'terminal' })
  const nodes = (await band.findAll({ type: 'Text' })).filter((node: any) => !isSeparatorRule(node) && !isGoalRow(node) && !isBarPad(node))
  await band.unmount()

  const shown = nodes.map((node: any) => node.text as string)
  const needs = nodes.find((node: any) => node.text.startsWith('⏸ WAITING FOR YOU'))
  expect(shown[0], `the band leads with the waiting bar: ${JSON.stringify(shown)}`).toBe('⏸ WAITING FOR YOU · your OK on the scenarios')
  expect(needs?.props.color, 'needs you is in the warning colour').toBe('warning')
  expect(needs?.props.bold, 'needs you is bold').toBe(true)
  expect(shown.join(''), 'no dim between-steps line').not.toContain('between steps')
})
