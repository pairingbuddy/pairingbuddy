// Ninth watched run: how many tests the run is working on, once the placeholders return lists them (no tests.json in a new-path run).
import { expect, test } from 'claude-code/testing'
import { paneLines, setupReplay } from './testing/replay'
import { LEDGER, ROOT, SNAPSHOT_RUNNING, bandTexts, start } from './testing/band'
import { POLL_MS } from './poll'
import { HEAVY } from './testing/time'
import { fromSnapshot } from './report'

const ARTIFACTS = `${ROOT}/.pairingbuddy/run/task/artifacts`
const PLACEHOLDERS_KEY = 'code-tdd.create-test-placeholders.-.r1.a1'
const FIRST = 'order-total-sums-two-lines'
const SECOND = 'order-total-of-no-lines-is-zero'
const row = (id: string, caseId: string) => ({ test_id: id, test_case_id: caseId, scenario_id: 'order-total', runner_id: 'pytest', test_file: 'tests/test_cart.py', test_function: `test_${id.replaceAll('-', '_')}` })
const placeholders = { pb_key: PLACEHOLDERS_KEY, ambiguity: '', commit_subject: '', files_changed: [], tests: [row(FIRST, 'two-lines'), row(SECOND, 'no-lines')] }
const record = { stage: 'code-tdd', attempt: 1, done: true, passed: true, exitCodes: [1], timedOut: false, excerpt: '' }
const building = {
  ...SNAPSHOT_RUNNING,
  taskType: 'new_feature',
  stage: { name: 'code-tdd', status: 'active', runId: null, attempt: 1, startedAt: '2026-11-04T08:19:00.000Z' },
  stages: [{ name: 'code-scenarios', status: 'done', attempt: 1, startedAt: '2026-11-04T08:18:00.000Z' }],
  tests: { perTest: { [FIRST]: { selector: { runner_id: 'pytest', test_file: 'tests/test_cart.py', test_function: FIRST }, red: record } } },
}

async function serve($: any, on: Function, ledger: unknown, files: Record<string, unknown>, spawn: string) {
  const rig = setupReplay(on)
  rig.served.set(`${ROOT}/${LEDGER}`, JSON.stringify(ledger))
  for (const [path, value] of Object.entries(files)) rig.served.set(path, JSON.stringify(value))
  await rig.clock.set(Date.parse('2026-11-04T08:20:00.000Z'))
  await start($)
  await $.agent.spawn({ prompt: 'p', description: 'd', name: spawn, subagentType: 'pairingbuddy:implement-code' })
  await rig.clock.advance(POLL_MS * 3)
  return rig
}

test('status-counts-the-tests-the-placeholders-return-lists', HEAVY, async ($, on) => {
  await serve($, on, building, { [`${ARTIFACTS}/${PLACEHOLDERS_KEY}.json`]: placeholders }, `pb1 code-tdd GREEN implement-code ${FIRST} r1`)

  const lines = await paneLines($)

  const status = lines.slice(lines.findIndex(line => line.startsWith('STATUS')), lines.findIndex(line => line.startsWith('─'))).join(' ')
  expect(status, `STATUS gives the position against the planned total: ${JSON.stringify(lines)}`).toContain('test 1 of 2')
})

// Tenth watched run: a test reads by its short name (its id, spaced out), never its whole scenario sentence, which the report's SCENARIOS keeps.
test('tests-status-and-the-band-name-a-test-by-its-short-name-not-its-scenario-sentence', HEAVY, async ($, on) => {
  const key = 'code-scenarios.enumerate-scenarios-and-test-cases.-.r1.a1'
  const sentence = 'order_total([(10, 2), (4, 1)]) returns 30.0, which is line_total(10, 2) = 25.0 plus line_total(4, 1) = 5.0.'
  const scenarios = { pb_key: key, scenarios: [{ scenario_id: 'order-total', description: 'Order total', test_cases: [{ test_case_id: 'two-lines', description: sentence }, { test_case_id: 'no-lines', description: 'No lines total zero' }] }] }
  await serve($, on, building, { [`${ARTIFACTS}/${PLACEHOLDERS_KEY}.json`]: placeholders, [`${ARTIFACTS}/${key}.json`]: scenarios }, `pb1 code-tdd GREEN implement-code ${FIRST} r1`)

  const lines = await paneLines($)
  const band = (await bandTexts($, { bodyColumns: 120 })).join('')

  expect(lines.some(line => line.includes('▸ order total sums two lines')), `TESTS names the current test by its short name: ${JSON.stringify(lines)}`).toBe(true)
  expect(lines.some(line => line.startsWith('STATUS') && line.includes('order total sums two lines')), 'STATUS leaves the name to TESTS: one fact, one place').toBe(false)
  expect(band, 'the band names it the same way').toContain('● GREEN · order total sums two lines · 1/2')
  expect([...lines, band].join(' '), 'the scenario sentence is not in the pane or the band').not.toContain('returns 30.0')
})

test('the-band-gives-the-position-after-the-test-name-while-it-fits', HEAVY, async ($, on) => {
  await serve($, on, building, { [`${ARTIFACTS}/${PLACEHOLDERS_KEY}.json`]: placeholders }, `pb1 code-tdd GREEN implement-code ${FIRST} r1`)

  const row = (await bandTexts($, { bodyColumns: 120 })).join('')

  expect(row, 'the band reads the position against the total after the name').toContain('● GREEN · order total sums two lines · 1/2 │ ')
})

test('the-place-gives-way-before-the-test-name-is-cut', HEAVY, async ($, on) => {
  await serve($, on, building, { [`${ARTIFACTS}/${PLACEHOLDERS_KEY}.json`]: placeholders }, `pb1 code-tdd GREEN implement-code ${FIRST} r1`)

  const row = (await bandTexts($, { bodyColumns: 44 })).join('')

  expect(row, 'short of room, the place goes and the name stays whole').toMatch(/^● GREEN · order total sums two lines$/)
})

const testsRow = (lines: string[]) => lines.slice(lines.findIndex(line => line.startsWith('TESTS')), lines.findIndex(line => line.startsWith('REVIEW')))

test('tests-leads-with-how-many-are-done-of-the-total', HEAVY, async ($, on) => {
  await serve($, on, building, { [`${ARTIFACTS}/${PLACEHOLDERS_KEY}.json`]: placeholders }, `pb1 code-tdd GREEN implement-code ${FIRST} r1`)

  const row = testsRow(await paneLines($))

  expect(row[0], `the count leads TESTS, then the list: ${JSON.stringify(row)}`).toBe('TESTS    0 of 2 pass · 2 to go')
  expect(row.slice(1).map(line => line.trim().slice(0, 2)), 'then one line per test').toEqual(['▸ ', '· '])
})

// Scenario S6 at 60 columns: `▸ apply discount 100 10 returns` read as if whole, its "90" cut with no mark. A test name too long
// for the room is cut at a word and ends in …, as plan titles and REVIEW titles are.
test('a-test-name-too-long-for-the-room-is-cut-at-a-word-and-ends-in-an-ellipsis', HEAVY, async ($, on) => {
  await serve($, on, building, { [`${ARTIFACTS}/${PLACEHOLDERS_KEY}.json`]: placeholders }, `pb1 code-tdd GREEN implement-code ${FIRST} r1`)

  const narrow = testsRow(await paneLines($, { bodyColumns: 40 }))
  const wider = testsRow(await paneLines($, { bodyColumns: 50 }))

  expect(narrow[2], `the waiting test, cut: ${JSON.stringify(narrow)}`).toBe('         · order total of no lines is…')
  expect(wider[1], `the current test, cut before its cycle marker: ${JSON.stringify(wider)}`).toMatch(/^ {9}▸ order[^…]*…  ✓RED/)
})

const passedRecord = { ...record, exitCodes: [0] }
const selectorOf = (id: string) => ({ runner_id: 'pytest', test_file: 'tests/test_cart.py', test_function: id })
const built = {
  ...building,
  stage: { name: 'code-safety-net', status: 'active', runId: null, attempt: 1, startedAt: '2026-11-04T08:19:50.000Z' },
  stages: [...building.stages, { name: 'code-tdd', status: 'done', attempt: 1, startedAt: '2026-11-04T08:19:00.000Z' }],
  tests: { perTest: Object.fromEntries([FIRST, SECOND].map(id => [id, { selector: selectorOf(id), red: record, green: passedRecord }])) },
}

test('after-the-build-tests-reads-as-a-settled-summary', HEAVY, async ($, on) => {
  await serve($, on, built, { [`${ARTIFACTS}/${PLACEHOLDERS_KEY}.json`]: placeholders }, 'pb1 code-safety-net - corpus-misalignment - r1')

  const row = testsRow(await paneLines($))

  expect(row, 'the build is over: how many pass of the total, then the list').toEqual(['TESTS    ✓ 2 of 2 pass', '         ✓ order total sums two lines', '         ✓ order total of no lines is zero'])
})

// T4d publish run: under `✓ 17 of 17 passing · 8 covered`, a covered test's `◌` read as not started. Once the build is over a
// covered test passes too, so its row says it passes and was already covered.
test('after-the-build-a-test-that-passed-before-any-code-reads-as-passing-and-already-passed', HEAVY, async ($, on) => {
  const covered = { stage: 'code-tdd', attempt: 1, done: true }
  const ledger = { ...built, tests: { perTest: { ...built.tests.perTest, [SECOND]: { selector: selectorOf(SECOND), red: { ...record, done: false, passed: false }, covered } } } }
  await serve($, on, ledger, { [`${ARTIFACTS}/${PLACEHOLDERS_KEY}.json`]: placeholders }, 'pb1 code-safety-net - corpus-misalignment - r1')

  const row = testsRow(await paneLines($))

  expect(row, 'the covered test passes, already covered').toEqual(['TESTS    ✓ 2 of 2 pass (1 needed no new code)', '         ✓ order total sums two lines', '         ✓ order total of no lines is zero (needed no new code)'])
})

// First real single-task run: "TESTS ✓ 23 done ○ 6 covered" read as code coverage, with no total. While the build runs the
// count leads with how many pass of the total, and a test that passed before any code reads "needed no new code".
test('while-the-build-runs-a-test-that-passed-before-any-code-counts-as-passing-in-one-count-sentence', HEAVY, async ($, on) => {
  const covered = { stage: 'code-tdd', attempt: 1, done: true }
  const ledger = { ...building, tests: { perTest: { ...building.tests.perTest, [SECOND]: { selector: selectorOf(SECOND), red: { ...record, done: false, passed: false }, covered } } } }
  await serve($, on, ledger, { [`${ARTIFACTS}/${PLACEHOLDERS_KEY}.json`]: placeholders }, `pb1 code-tdd GREEN implement-code ${FIRST} r1`)

  const lines = await paneLines($)
  const row = testsRow(lines)

  expect(row[0], `one sentence with the total: ${JSON.stringify(row)}`).toBe('TESTS    1 of 2 pass · 1 to go (1 needed no new code)')
  expect(lines.join('\n'), 'no row says covered').not.toMatch(/covered|◌/)
})

// T4d run: a stopped run's TEST age ran on for hours ("REFACTOR 9:57:19") while SPENT said paused.
test('a stopped run keeps its step age where the run stopped', HEAVY, async ($, on) => {
  const stopped = { ...building, stop: { reason: 'a step failed', seq: 1, code: 'step-failed' }, pausedAt: Date.parse('2026-11-04T08:20:00.000Z') }
  const rig = await serve($, on, stopped, { [`${ARTIFACTS}/${PLACEHOLDERS_KEY}.json`]: placeholders }, `pb1 code-tdd GREEN implement-code ${FIRST} r1`)
  const current = (lines: string[]) => lines.find(line => /GREEN.*\d:\d\d$/.test(line))
  const before = current(await paneLines($))
  expect(before, 'the TESTS row shows the current step with its age').toBeDefined()

  // Ten minutes is long enough for a running age to move, and short enough that the polls it runs stay inside the time limit.
  await rig.clock.advance(10 * 60_000)

  const after = current(await paneLines($)) ?? (await paneLines($)).join('\n')
  expect(after, `the age stands still: ${before} then ${after}`).toBe(before)
})

test('a-test-the-human-cut-is-not-counted-even-while-the-test-list-still-holds-it', HEAVY, async ($, on) => {
  const cut = { ...building, tests: { ...building.tests, cut: [{ id: SECOND, reason: 'already covered', at: '2026-11-04T08:19:30.000Z', selector: { runner_id: 'pytest', test_file: 'tests/test_cart.py', test_function: SECOND } }] } }
  await serve($, on, cut, { [`${ARTIFACTS}/${PLACEHOLDERS_KEY}.json`]: placeholders }, `pb1 code-tdd GREEN implement-code ${FIRST} r1`)

  const band = (await bandTexts($, { bodyColumns: 120 })).join('')

  expect(band, 'the cut test is not part of the total').toContain('order total sums two lines · 1/1')
})

// A refactor that split a test in two gave the run a test id no test list holds (the split's -2), and the pane, the band and
// STATUS dropped the total ("20 done ○ 5 covered", "working" with no "test N of M"). The list is read as pb runs it.
test('a-test-a-refactor-split-is-counted-and-the-total-stays', HEAVY, async ($, on) => {
  const split = `${FIRST}-2`
  const renamed = { [FIRST]: [{ test_function: 'test_sums_two_lines' }, { test_function: 'test_sums_two_lines_with_tax' }] }
  const ledger = { ...building, tests: { perTest: { [FIRST]: { selector: selectorOf(FIRST), red: record, green: passedRecord }, [split]: { selector: selectorOf(split), red: record } }, renamed } }
  await serve($, on, ledger, { [`${ARTIFACTS}/${PLACEHOLDERS_KEY}.json`]: placeholders }, `pb1 code-tdd GREEN implement-code ${split} r1`)

  const lines = await paneLines($)
  const band = (await bandTexts($, { bodyColumns: 140 })).join('')

  expect(testsRow(lines)[0], `TESTS counts the split test: ${JSON.stringify(lines)}`).toBe('TESTS    1 of 3 pass · 2 to go')
  expect(lines.find(line => line.startsWith('STATUS')), 'STATUS gives the place against the total').toContain('test 2 of 3')
  expect(band, 'the band gives the place too').toContain('· 2/3')
})

// A report built from the last polled run reads that run's test list and whether it was whole, not the live (empty) one's:
// a list of the tests seen so far is no total.
test('a-report-from-the-last-polled-run-keeps-whether-its-test-list-was-whole', HEAVY, async () => {
  const live = { ledger: undefined, spawns: [], tests: [], testsComplete: true, now: undefined } as any

  const seenOnly = fromSnapshot({ ledger: building, tests: [FIRST], testsComplete: false }, live)
  const whole = fromSnapshot({ ledger: building, tests: [FIRST, SECOND], testsComplete: true }, live)

  expect(seenOnly.testsComplete, 'the seen tests alone claim no total').toBe(false)
  expect(whole.testsComplete, 'a whole list keeps its total').toBe(true)
})
