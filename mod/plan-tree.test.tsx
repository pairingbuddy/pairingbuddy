import { expect, test } from 'claude-code/testing'
import { PANE, PLAN_FILE, PLAN_PATH, paneLines, setupPlanReplay, setupReplay } from './testing/replay'
import { ACCENT_COLOUR } from './pane'
import { LEDGER_PATH, ROOT, SNAPSHOT_RUNNING, start } from './testing/band'
import { POLL_MS } from './poll'
import { HEAVY } from './testing/time'

type Harness = Parameters<typeof paneLines>[0]
type On = Parameters<typeof setupPlanReplay>[0]

// The pane rows from the row that starts with PLAN to the end; fails with the whole pane when no row is drawn for the plan.
function planRows(lines: string[]): string[] {
  const planRow = lines.findIndex(line => line.startsWith('PLAN'))
  if (planRow === -1) throw new Error(`no PLAN row in pane:\n${lines.join('\n')}`)
  return lines.slice(planRow)
}

// Runs the mod over a ledger that names a plan, serving `planText` there plus any `extraFiles` (root-relative path to content),
// and lets two polls pass so the pane has drawn from it. Returns the PLAN rows.
async function showPlan($: Harness, on: On, planText: string, extraFiles: Record<string, string> = {}): Promise<string[]> {
  const { rig } = setupPlanReplay(on, planText)
  for (const [path, content] of Object.entries(extraFiles)) rig.served.set(`${ROOT}/${path}`, content)
  await start($)
  await rig.clock.advance(POLL_MS * 2)
  return planRows(await paneLines($))
}

const TWO_TRACERS = [
  '# Shop',
  '',
  '## Tasks',
  '',
  '### Tracer 1: Cart',
  '',
  '- [x] Task 1: Add an item',
  '- [ ] Task 2: Remove an item',
  '',
  '### Tracer 2: Checkout',
  '',
  '#### PR: Pay',
  '',
  '- [ ] Task 3: Take payment',
  '',
  '#### PR: Receipt',
  '',
  '- [ ] Task 4: Send receipt',
  '',
].join('\n')

test('units appear nested under their tracer, in plan order, each with its task titles and ticked state', HEAVY, async ($, on) => {
  const lines = await showPlan($, on, TWO_TRACERS)

  expect(lines, 'the PLAN rows: each tracer, its units nested one step in, each unit\'s tasks under it in plan order, ✓ for ticked and ○ for unticked').toEqual([
    'PLAN     Tracer 1: Cart',
    '           ○ unit',
    '             ✓ Task 1: Add an item',
    '             ○ Task 2: Remove an item',
    '         Tracer 2: Checkout',
    '           ○ Pay',
    '             ○ Task 3: Take payment',
    '           ○ Receipt',
    '             ○ Task 4: Send receipt',
  ])
})

const ONE_UNIT_PER_STATE = [
  '# Shop',
  '',
  '## Tasks',
  '',
  '### Tracer 1: Fresh',
  '',
  '- [ ] Task 1: Start',
  '',
  '### Tracer 2: Halfway',
  '',
  '- [x] Task 2: Ticked by hand',
  '- [ ] Task 3: Still to do',
  '',
  '### Tracer 3: Done',
  '',
  '- [x] Task 4: Built',
  '',
  '### Tracer 4: Sent',
  '',
  'PR: https://github.com/acme/shop/pull/7',
  '',
  '- [x] Task 5: Shipped',
  '',
  '### Tracer 5: Taken',
  '',
  'Legacy: accepted',
  '',
  '- [x] Task 6: Old work',
  '',
  '### Tracer 6: Old',
  '',
  '- [x] Task 7: Before pb',
  '',
].join('\n')

// The open unit is Done, with a record of its one task, so only it can read as unpublished (pull request not opened yet).
const OPEN_UNIT_DONE = JSON.stringify({ unit: 'Done', plan: PLAN_PATH, tracer: 'Tracer 3: Done', branch: 'feat/done', base: 'main', baseSha: 'abc123', tasks: [{ title: 'Task 4: Built' }], commits: [] })

test('each unit shows the state unitStates gives it: to do (a box ticked by hand next to one left too), unpublished, published, accepted or legacy', HEAVY, async ($, on) => {
  const lines = await showPlan($, on, ONE_UNIT_PER_STATE, { '.pairingbuddy/run/unit.json': OPEN_UNIT_DONE })

  expect(lines, 'every unit row ends with the state unitStates gives that unit').toEqual([
    'PLAN     Tracer 1: Fresh',
    '           ○ unit · to do',
    '             ○ Task 1: Start',
    '         Tracer 2: Halfway',
    '           ○ unit · to do',
    '             ✓ Task 2: Ticked by hand',
    '             ○ Task 3: Still to do',
    '         Tracer 3: Done',
    '           ○ unit · pull request not opened yet',
    '             branch feat/done',
    '             base main',
    '             ✓ Task 4: Built',
    '         Tracer 4: Sent',
    '           ✓ unit · published',
    '             PR https://github.com/acme/shop/pull/7',
    '             ✓ Task 5: Shipped',
    '         Tracer 5: Taken',
    '           ✓ unit · accepted',
    '             ✓ Task 6: Old work',
    '         Tracer 6: Old',
    '           ✓ unit · legacy',
    '             ✓ Task 7: Before pb',
  ])
})

// Scenario S6 frames 03 and 07: while the publish run wrote a unit's pull request, the unit read "unpublished", a word that
// says nothing of what happens. It says the pull request is being written.
test('while the publish run writes the open unit\'s pull request, the unit says so in plain words', HEAVY, async ($, on) => {
  const { rig } = setupPlanReplay(on, ONE_UNIT_PER_STATE)
  rig.served.set(`${ROOT}/.pairingbuddy/run/unit.json`, OPEN_UNIT_DONE)
  rig.served.set(LEDGER_PATH, JSON.stringify({ ...SNAPSHOT_RUNNING, kind: 'publish', taskType: 'publish', stage: { ...SNAPSHOT_RUNNING.stage, name: 'pr-draft' }, stages: [] }))
  await start($)
  await rig.clock.advance(POLL_MS * 2)

  const unitRow = planRows(await paneLines($)).find(line => line.includes('unit ·') && line.includes('pull request'))

  expect(unitRow, 'marked ▸, as the unit pb works on now').toBe('           ▸ unit · writing the pull request')
})

const RECEIPT_DEPENDS_ON_PAY = [
  '# Shop',
  '',
  '## Tasks',
  '',
  '### Tracer 1: Checkout',
  '',
  '#### PR: Pay',
  '',
  '- [ ] Task 1: Take payment',
  '',
  '#### PR: Receipt',
  '',
  'Depends on: Pay',
  '',
  '- [ ] Task 2: Send receipt',
  '',
].join('\n')

test('a unit with a Depends on line shows the unit it is based on', HEAVY, async ($, on) => {
  const lines = await showPlan($, on, RECEIPT_DEPENDS_ON_PAY)

  expect(lines, 'the Receipt unit names Pay as its base on its own row under it, before its tasks; Pay, which depends on nothing, shows no base').toEqual([
    'PLAN     Tracer 1: Checkout',
    '           ○ Pay',
    '             ○ Task 1: Take payment',
    '           ○ Receipt',
    '             based on Pay',
    '             ○ Task 2: Send receipt',
  ])
})

// Pay is the open unit, with two commits recorded for it; unit.json names no other unit, so Receipt shows no branch, base or commits
// (its `to do` label comes from unitStates, not from a record).
const OPEN_UNIT_PAY = JSON.stringify({
  unit: 'Pay',
  plan: PLAN_PATH,
  tracer: 'Tracer 1: Checkout',
  branch: 'feat/pay',
  base: 'main',
  baseSha: 'abc1234def5678',
  tasks: [],
  commits: ['1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', '2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'],
})

test('the open unit from unit.json shows its branch, base and the commits recorded for it', HEAVY, async ($, on) => {
  const lines = await showPlan($, on, RECEIPT_DEPENDS_ON_PAY, { '.pairingbuddy/run/unit.json': OPEN_UNIT_PAY })

  expect(lines, 'only the open unit, Pay, shows its branch, its base and each recorded commit by its short sha, before its tasks; Receipt shows none of them').toEqual([
    'PLAN     Tracer 1: Checkout',
    '           ○ Pay · open',
    '             branch feat/pay',
    '             base main',
    '             commit 1111111',
    '             commit 2222222',
    '             ○ Task 1: Take payment',
    '           ○ Receipt · to do',
    '             based on Pay',
    '             ○ Task 2: Send receipt',
  ])
})

const unitRecordNaming = (unit: string, tracer: string) => JSON.stringify({ unit, plan: PLAN_PATH, tracer, branch: 'feat/pay', base: 'main', baseSha: 'abc1234def5678', tasks: [], commits: [] })

test('a unit.json that names only a tracer shows its branch and base on the first unit under that tracer', HEAVY, async ($, on) => {
  const lines = await showPlan($, on, RECEIPT_DEPENDS_ON_PAY, { '.pairingbuddy/run/unit.json': unitRecordNaming('Checkout', 'Tracer 1: Checkout') })

  expect(lines, 'the record names no planned unit, so Pay, the first unit under its tracer, takes its branch and base; Receipt shows none').toEqual([
    'PLAN     Tracer 1: Checkout',
    '           ○ Pay · open',
    '             branch feat/pay',
    '             base main',
    '             ○ Task 1: Take payment',
    '           ○ Receipt · to do',
    '             based on Pay',
    '             ○ Task 2: Send receipt',
  ])
})

test('a unit.json that names neither a planned unit nor a planned tracer shows no branch or base on any unit', HEAVY, async ($, on) => {
  const lines = await showPlan($, on, RECEIPT_DEPENDS_ON_PAY, { '.pairingbuddy/run/unit.json': unitRecordNaming('Elsewhere', 'Tracer 9: Elsewhere') })

  expect(lines, 'the record matches no unit, so no unit takes its branch or base').toEqual([
    'PLAN     Tracer 1: Checkout',
    '           ○ Pay · to do',
    '             ○ Task 1: Take payment',
    '           ○ Receipt · to do',
    '             based on Pay',
    '             ○ Task 2: Send receipt',
  ])
})

const PAY_WITH_PR = [
  '# Shop',
  '',
  '## Tasks',
  '',
  '### Tracer 1: Checkout',
  '',
  '#### PR: Pay',
  '',
  'PR: https://github.com/acme/shop/pull/7',
  '',
  '- [x] Task 1: Take payment',
  '',
  '#### PR: Receipt',
  '',
  '- [ ] Task 2: Send receipt',
  '',
].join('\n')

test('a unit with a PR: line shows its PR link', HEAVY, async ($, on) => {
  const lines = await showPlan($, on, PAY_WITH_PR)

  expect(lines, 'Pay shows its PR link on its own row, before its tasks; Receipt, which has no PR: line, shows none').toEqual([
    'PLAN     Tracer 1: Checkout',
    '           ✓ Pay · published',
    '             PR https://github.com/acme/shop/pull/7',
    '             ✓ Task 1: Take payment',
    '           ○ Receipt · to do',
    '             ○ Task 2: Send receipt',
  ])
})

// No unit.json yet, but the live run builds Receipt's task: the unit being built reads now, never to do.
test('the unit holding the task the live run builds reads now, even before its unit record', HEAVY, async ($, on) => {
  const { rig } = setupPlanReplay(on, PAY_WITH_PR)
  rig.served.set(LEDGER_PATH, JSON.stringify({ ...SNAPSHOT_RUNNING, task: 'Task 2: Send receipt', plan: { path: PLAN_PATH, title: 'Task 2: Send receipt' } }))
  await start($)
  await rig.clock.advance(POLL_MS * 2)

  const lines = planRows(await paneLines($))

  expect(lines.filter(line => /^ {11}\S/.test(line))).toEqual(['           ✓ Pay · published', '           ▸ Receipt · now'])
})

// Task 9 sits before any tracer, which parsePlan reports as a problem; the tracer below it is well formed.
const PLAN_WITH_STRAY_TASK = [
  '# Shop',
  '',
  '## Tasks',
  '',
  '- [ ] Task 9: Stray',
  '',
  '### Tracer 1: Cart',
  '',
  '- [ ] Task 1: Add an item',
  '',
].join('\n')

test('when parsePlan reports problems, the view shows them instead of hiding them', HEAVY, async ($, on) => {
  const lines = await showPlan($, on, PLAN_WITH_STRAY_TASK)

  expect(lines, 'the well-formed Tracer 1 renders as a tree, then, after it, one row with the problem parsePlan reports for the stray task').toEqual([
    'PLAN     Tracer 1: Cart',
    '           ○ unit',
    '             ○ Task 1: Add an item',
    '         the task "Task 9: Stray" is not under a tracer',
  ])
})

const PLAN_WITH_HUMAN_TASK = [
  '# Shop',
  '',
  '## Tasks',
  '',
  '### Tracer 1: Launch',
  '',
  '- [ ] Task 1: [HUMAN] Approve the pricing page',
  '',
].join('\n')

// No unit.json is given and the plan has no PR: line or ticked task, so unitStates gives Launch `open`, which reads to do with no unit open; the task row alone differs.
test('an unchecked [HUMAN] task the plan stands on waits for you, with its title', HEAVY, async ($, on) => {
  const lines = await showPlan($, on, PLAN_WITH_HUMAN_TASK)

  expect(lines, 'Launch has its task to do and no record; its unchecked [HUMAN] task keeps its title and its row is marked ◆ and ends with "waits for you"').toEqual([
    'PLAN     Tracer 1: Launch',
    '           ○ unit · to do',
    '             ◆ Task 1: [HUMAN] Approve the pricing page · waits for you',
  ])
})

const PLAN_WITH_DONE_HUMAN_TASK = PLAN_WITH_HUMAN_TASK.replace('- [ ] Task 1', '- [x] Task 1')

// Same plan as the waiting test with the box ticked; with no unit.json and no PR: line a fully ticked unit reads as legacy.
test('a ticked [HUMAN] task no longer shows as waiting', HEAVY, async ($, on) => {
  const lines = await showPlan($, on, PLAN_WITH_DONE_HUMAN_TASK)

  expect(lines, 'the ticked [HUMAN] task keeps its title with a tick and no "waiting on a person" ending').toEqual([
    'PLAN     Tracer 1: Launch',
    '           ✓ unit · legacy',
    '             ✓ Task 1: [HUMAN] Approve the pricing page',
  ])
})

const PLAN_WITH_AGENT_TASK = PLAN_WITH_HUMAN_TASK.replace('[HUMAN] Approve the pricing page', 'Build the pricing page')

// Same plan as the waiting test without the [HUMAN] marker; with no unit.json, PR: line or [HUMAN] task there is no state to tell, so the unit row is bare
// and the task row is drawn unticked without "waiting on a person".
test('an unchecked agent task is not shown as waiting on a person', HEAVY, async ($, on) => {
  const lines = await showPlan($, on, PLAN_WITH_AGENT_TASK)

  expect(lines, 'the unchecked agent task is drawn unticked with its title and no "waiting on a person" ending').toEqual([
    'PLAN     Tracer 1: Launch',
    '           ○ unit',
    '             ○ Task 1: Build the pricing page',
  ])
})

const UNIT_JSON = '.pairingbuddy/run/unit.json'

// Runs the mod over a running ledger that names no plan, with the plan file gone and any `extraFiles` served,
// and lets two polls pass. Returns every pane row.
async function showNoPlan($: Harness, on: On, extraFiles: Record<string, string> = {}): Promise<string[]> {
  const { rig } = setupPlanReplay(on, TWO_TRACERS)
  rig.served.set(LEDGER_PATH, JSON.stringify(SNAPSHOT_RUNNING))
  rig.served.delete(PLAN_FILE)
  for (const [path, content] of Object.entries(extraFiles)) rig.served.set(`${ROOT}/${path}`, content)
  await start($)
  await rig.clock.advance(POLL_MS * 2)
  return paneLines($)
}

test('with no plan MD and no plan path in the ledger, the view renders a plain no-plan state and nothing else breaks', HEAVY, async ($, on) => {
  const lines = await showNoPlan($, on)

  expect(lines.find(line => line.startsWith('STATUS')), 'the pane still draws the run\'s status row').toEqual('STATUS   ● working')
  expect(lines.filter(line => line.startsWith('PLAN')), 'with no plan path in the ledger the pane draws no PLAN row and no tracer tree').toEqual([])
})

const OPEN_UNIT_WITH_PR = JSON.stringify({
  unit: 'Pay',
  branch: 'feat/pay',
  base: 'main',
  baseSha: 'abc1234def5678',
  tasks: [],
  commits: [],
  pr: { url: 'https://github.com/acme/shop/pull/7' },
})

test('with an open unit in unit.json but no plan, the unit still shows its branch, base and PR link', HEAVY, async ($, on) => {
  const lines = await showNoPlan($, on, { [UNIT_JSON]: OPEN_UNIT_WITH_PR })

  expect(planRows(lines), 'with no plan the pane still shows the open unit\'s branch, base and PR link, one row each, under the PLAN label').toEqual([
    'PLAN     branch feat/pay',
    '         base main',
    '         PR https://github.com/acme/shop/pull/7',
  ])
})

test('with no ledger, unit or plan, the pane renders as before', HEAVY, async ($, on) => {
  const rig = setupReplay(on)
  await start($)
  await rig.clock.advance(POLL_MS * 2)

  const lines = await paneLines($)

  expect(lines, 'with no ledger, no unit.json and no plan the pane draws only its usual rows, each empty: no PLAN row and no branch, base or unit PR row').toEqual([
    'GOAL     —',
    'STATUS   ○ no run',
    'PR       —',
    'BUILT    —',
    'SPENT    —',
    'STEPS    —',
    'TESTS    —',
    'REVIEW   —',
  ])
})

// "open" is the unit pb has open; a unit with boxes left that pb has not opened yet has its work to do.
test('a unit with tasks left reads open only while it is the open unit, else to do', HEAVY, async ($, on) => {
  const lines = await showPlan($, on, RECEIPT_DEPENDS_ON_PAY, { '.pairingbuddy/run/unit.json': unitRecordNaming('Pay', 'Tracer 1: Checkout') })

  expect(lines.filter(line => /^ {11}\S/.test(line)), 'Pay is open; Receipt, which pb has not opened, is to do').toEqual([
    '           ○ Pay · open',
    '           ○ Receipt · to do',
  ])
})

// The live code run is building Task 2: its row is marked as STEPS marks the step running now.
test('the task the live run is building is marked in progress, lit as the running step', HEAVY, async ($, on) => {
  const { rig } = setupPlanReplay(on, TWO_TRACERS)
  rig.served.set(LEDGER_PATH, JSON.stringify({ ...SNAPSHOT_RUNNING, task: 'Task 2: Remove an item\n\nTake it out of the cart.', plan: { path: PLAN_PATH, title: 'Task 2: Remove an item' } }))
  await start($)
  await rig.clock.advance(POLL_MS * 2)

  const lines = planRows(await paneLines($))
  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const texts: any[] = await pane.findAll({ type: 'Text' })
  await pane.unmount()
  const building = texts.find(node => String(node.text ?? '').includes('▸ Task 2'))

  expect(lines.slice(1, 4), 'Task 2 reads ▸ now, as the running step does, by its id alone (GOAL has its title), and so does its unit; Task 4, not started, keeps ○').toEqual([
    '           ▸ unit · now',
    '             ✓ Task 1: Add an item',
    '             ▸ Task 2 · now',
  ])
  expect(lines.at(-1)).toBe('             ○ Task 4: Send receipt')
  expect(building?.props, 'in the accent, bold, as STEPS draws its ▸ line').toMatchObject({ color: ACCENT_COLOUR, bold: true })
})

const BUILD_THEN_HUMAN = PLAN_WITH_HUMAN_TASK.replace('- [ ] Task 1: [HUMAN] Approve the pricing page', '- [ ] Task 1: Build the pricing page\n- [ ] Task 2: [HUMAN] Approve the pricing page')

// A person's task waits on them only once the plan reaches it; before that it still reads as a person's work, lit alike, so
// every [HUMAN] task ahead stands out, not only the first.
test('a [HUMAN] task behind an unticked task needs a person, lit in the warning colour, and is not yet waited on', HEAVY, async ($, on) => {
  const lines = await showPlan($, on, BUILD_THEN_HUMAN)
  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const texts: any[] = await pane.findAll({ type: 'Text' })
  await pane.unmount()
  const human = texts.find(node => String(node.text ?? '').includes('Task 2: [HUMAN] Approve the pricing page'))

  expect(lines.slice(-2), 'Task 1 comes first, so Task 2 needs a person but is not waited on yet').toEqual([
    '             ○ Task 1: Build the pricing page',
    '             ○ Task 2: [HUMAN] Approve the pricing page · needs a person',
  ])
  expect(human?.props, 'in the warning colour, bold, as NEEDS YOU draws its words').toMatchObject({ color: 'warning', bold: true })
})

// A narrow pane cuts a task's title, never the words that say what it waits on.
test('in a narrow pane a [HUMAN] task keeps "waits for you" and its title is cut with …', HEAVY, async ($, on) => {
  const { rig } = setupPlanReplay(on, PLAN_WITH_HUMAN_TASK)
  await start($)
  await rig.clock.advance(POLL_MS * 2)

  const lines = planRows(await paneLines($, { bodyColumns: 60 }))

  expect(lines.at(-1), 'the title gives way at a word, marked by …; the state words stay whole').toBe('             ◆ Task 1: [HUMAN] Approve the… · waits for you')
})

const LONG_UNIT_NAMES = RECEIPT_DEPENDS_ON_PAY.replace('#### PR: Receipt', '#### PR: Receipt by email, text message and a printed copy')
  .replace('Depends on: Pay', '')

test('in a narrow pane a unit row keeps its state and its name is cut with …', HEAVY, async ($, on) => {
  const { rig } = setupPlanReplay(on, LONG_UNIT_NAMES)
  rig.served.set(`${ROOT}/.pairingbuddy/run/unit.json`, unitRecordNaming('Pay', 'Tracer 1: Checkout'))
  await start($)
  await rig.clock.advance(POLL_MS * 2)

  const lines = planRows(await paneLines($, { bodyColumns: 50 }))

  expect(lines.find(line => line.includes('Receipt')), 'the name gives way at a word, marked by …; "to do" stays whole').toBe('           ○ Receipt by email, text… · to do')
})

// The real plan's tracers are long ("T0: Live probes — Every untested platform assumption has a recorded result"): at 60
// columns the row ran past the width and the renderer cut it mid-word.
test('in a narrow pane a tracer row is cut at a word, marked by …, as unit and task rows are', HEAVY, async ($, on) => {
  const { rig } = setupPlanReplay(on, TWO_TRACERS.replace('### Tracer 2: Checkout', '### Tracer 2: Checkout — Every order is paid for and gets its receipt'))
  await start($)
  await rig.clock.advance(POLL_MS * 2)

  const lines = planRows(await paneLines($, { bodyColumns: 50 }))

  expect(lines.find(line => line.includes('Tracer 2')), 'the title gives way at a word, within the 41 cells the row has').toBe('         Tracer 2: Checkout — Every order is paid…')
})
