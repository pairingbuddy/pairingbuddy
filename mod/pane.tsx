import { cutAtWord, lensLines, lensSummaryLines } from '../shared-node/lens-round.mjs'
import { tracerGoal } from '../shared-node/tracer-context.mjs'
import { endReviewLines, endReviewSummaryLines, goalLines, barLines, wrapAtParts } from '../shared-node/end-state.mjs'
import { commitRows, gapWords, NEEDS_PERSON, OPEN_COMMIT_ROWS, planFocus, PLAN_ROWS, problemRows, SHORT_COMMIT_ROWS, STATE_SEPARATOR, windowRows } from '../shared-node/plan-window.mjs'
import { nothingRunningLine, planNow, ROW_MARKS, taskId } from '../shared-node/plan-now.mjs'
import { hiddenRows, moreRowsLine, paneBudget, PLAN_TARGET } from '../shared-node/pane-height.mjs'
import { ALERT_HEADS, FAILED, WAITING } from '../shared-node/glance.mjs'
import { forYouHead, forYouNames, forYouSettled } from '../shared-node/needs-you.mjs'
import { ALREADY_PASSED, countSentence, foldedSentence } from '../shared-node/test-words.mjs'
import type { RowTones, Status, StatusState, Tags, View } from './view'

// Every row is always drawn, in this order, its label in a column this wide; a row with nothing to show reads EMPTY.
const LABEL_WIDTH = 9
const EMPTY = '—'
const label = (name: string) => name.padEnd(LABEL_WIDTH)
const BLANK = label('')

// Fixed colours, not theme keys, so a theme that maps "success" to blue cannot turn GREEN blue; readable on dark and light.
export const PHASE_COLOURS: Record<string, string> = { RED: '#e5534b', GREEN: '#3fb950', REFACTOR: '#4c8dff' }
// Where the run is now: the current step and the current test. Fixed for the same reason, and readable on dark and light.
export const ACCENT_COLOUR = '#39c5cf'
// Questions that wait while the run goes on: the calm state, a blue count beside the step, never a block.
export const QUESTION_COLOUR = '#58a6ff'
const LIT: Props = { color: ACCENT_COLOUR, bold: true }

type Props = Record<string, unknown>
type Part = { text: string; props?: Props }

const toneProps = (tone?: string): Props => (tone === 'dim' ? { dimColor: true } : tone ? { color: tone } : {})
// Steps read by their marks; the active one is also lit, so it stands out in a glance.
const stepProps = (line: string): Props => (line.startsWith('▸') ? LIT : {})
const emptyLine = (): Part[] => [{ text: EMPTY, props: { dimColor: true } }]

// The first glance's labels are bold; a detail's label is dim, its value at full strength so it stays readable.
const FIRST_GLANCE_LABEL: Props = { bold: true }
const DETAIL_LABEL: Props = { dimColor: true }

// One row: its label on the first line, a blank label column on the rest; a row with no lines reads EMPTY.
function rowLines(name: string, lines: Part[][], labelProps: Props = DETAIL_LABEL): { label: string; labelProps: Props; parts: Part[] }[] {
  return (lines.length ? lines : [emptyLine()]).map((parts, i) => ({ label: i === 0 ? label(name) : BLANK, labelProps, parts }))
}

const cells = (text: string) => [...text].length
// What marks a cut title or name.
const ELLIPSIS = '…'

// A test line stays one line, so a long name is cut at the last word that fits and marked by …, as plan and REVIEW titles are
// (the report's SCENARIOS holds it whole); no room given cuts nothing.
const cutName = (name: string, room: number) => (!(room > 0) || cells(name) <= room ? name : `${cutAtWord(name, room - ELLIPSIS.length)}${ELLIPSIS}`)

// The current test's cycle marker and step age, as parts.
function cycleParts(test: NonNullable<View['test']>): Part[] {
  const marker = test.marker.steps.flatMap((step, i): Part[] => [
    ...(i > 0 ? [{ text: ' ' }] : []),
    { text: `${step.mark}${step.name}`, props: step.lit ? { color: PHASE_COLOURS[step.name], bold: true } : { dimColor: true } },
  ])
  return [...marker, ...(test.age ? [{ text: `  ${test.age}` }] : [])]
}

const MARKS = { done: '✓', current: '▸', waiting: '·', covered: '✓' } as const

// A dim row with the page that shows it all after it: in full, else short, else not at all, as fits the width.
function withHint(text: string, hints: string[], width: number) {
  return [...hints.map(hint => `${text}${hint}`), text].find(line => !(width > 0) || cells(line) <= width) ?? text
}
// How to see every test case with its scenario and state, named on the TESTS row's count of hidden tests.
const TESTS_HINTS = [' · /pb-task shows all', ' · /pb-task']
const GAP = '  '

// One TESTS row, a line per test: the folded counts first, then each test by its mark, the current one with its cycle marker and
// step age, then "+n more" ("+n more so far" while the total is unknown). The current test's name gives way first, so its marker and age always fit the width.
// short, for a short pane: the counts and the current test only.
function testsParts({ progress, test }: Pick<View, 'progress' | 'test'>, width: number, short = false): Part[][] {
  const folded = foldedSentence({ done: progress?.folded ?? 0, covered: progress?.coveredFolded ?? 0 })
  // Once the total is known its count leads, always on the first line, and stands for the folded tests too: how many pass of
  // the total, in the one wording the task page and the report read too (shared-node/test-words.mjs).
  const head = progress?.count ? [countSentence(progress.count)] : folded ? [folded] : []
  const lines: Part[][] = head.map(text => [{ text }])
  const entries = progress?.entries ?? []
  const currentLine = (name: string): Part[] => {
    const cycle = test ? cycleParts(test) : []
    const rest = cycle.reduce((sum, part) => sum + cells(part.text), 0)
    const room = width > 0 ? width - rest - (cycle.length ? GAP.length : 0) : 0
    return [{ text: `${cutName(`${MARKS.current} ${name}`, room)}${cycle.length ? GAP : ''}`, props: LIT }, ...cycle]
  }
  // A test that passed before any new code passes: a `◌` read as not started, and "covered" as code coverage.
  const entryText = ({ mark, name }: { mark: keyof typeof MARKS; name: string }) => (mark === 'covered' ? `${MARKS.done} ${name} (${ALREADY_PASSED})` : `${MARKS[mark]} ${name}`)
  for (const entry of entries) {
    if (entry.mark === 'current') lines.push(currentLine(entry.name))
    else if (!short) lines.push([{ text: cutName(entryText(entry), width) }])
  }
  // A current test the list does not hold still gets its line.
  if (test?.current && !entries.some(entry => entry.mark === 'current')) lines.push(currentLine(test.current))
  // With the total not known yet, the count is of the tests seen so far.
  // The count line names the page that shows every test case, when it fits (the PLAN block's ellipsis row does the same).
  if (progress?.more && !short) lines.push([{ text: withHint(`+${progress.more} more${progress.known ? '' : ' so far'}`, TESTS_HINTS, width), props: { dimColor: true } }])
  return lines
}

// The GOAL row leads, bold, on up to two lines: the task, then the tracer's id as a short tail; a dash until the run names its task.
const GOAL_LINES = 2
const WRAP_SLACK = 12
function goalRows(view: View, columns: number) {
  const width = columns > 0 ? columns - LABEL_WIDTH : 0
  const goal = view.goal ?? EMPTY
  // The tracer's tail is dropped first so the task keeps its two lines; a word-wrapped line can come short of the width.
  const led = goal === EMPTY ? goal : tracerGoal(view.goalTracer, goal, width > 0 ? GOAL_LINES * width - WRAP_SLACK : 0)
  const lines: Part[][] = led === EMPTY ? [emptyLine()] : goalLines(led, width, GOAL_LINES).map((text: string) => [{ text, props: { bold: true } }])
  // A goal on one line leaves its second line to the task's gist, dim and cut at a word with an ellipsis.
  if (lines.length === 1 && led !== EMPTY && view.taskGist && width > 0) lines.push([{ text: cutName(view.taskGist, width), props: { dimColor: true } }])
  return rowLines('GOAL', lines, FIRST_GLANCE_LABEL)
}

// The thin rule under the first glance: the pane's width, or a fixed one before the first layout.
const RULE_FALLBACK_WIDTH = 40
const goalRule = (columns: number) => '─'.repeat(columns > 0 ? columns : RULE_FALLBACK_WIDTH)

const one = (text: string, props: Props = {}): Part[][] => [[{ text, props: text === EMPTY ? { dimColor: true } : props }]]
// A row that wraps at its parts, then words, onto as many lines as it needs, never cut.
const wrapped = (text: string, room: number, props: Props = {}): Part[][] => (text === EMPTY ? one(text) : wrapAtParts(text, room).map((line: string) => [{ text: line, props }]))

// How each state leads STATUS (needsYou: waiting on the human, in amber; stopped: a failure, the only state in red): its head (its mark and the state's word) and how the head and what follows it are drawn.
// sep joins the head to what follows. The band leads its row with bandHead: the same head, but a working run's mark alone,
// since the band's room goes to the step; a narrow band shortens a question or a stop to its mark alone.
type Look = { mark: string; head: string; bandHead: string; sep: string; headProps: Props; whatProps: Props }
export const STATUS_LOOKS: Record<StatusState, Look> = {
  needsYou: { mark: '⏸', head: ALERT_HEADS[WAITING], bandHead: ALERT_HEADS[WAITING], sep: ' · ', headProps: { color: 'warning', inverse: true, bold: true }, whatProps: { color: 'warning', bold: true } },
  stopped: { mark: '✗', head: ALERT_HEADS[FAILED], bandHead: ALERT_HEADS[FAILED], sep: ' · ', headProps: { color: 'error', inverse: true, bold: true }, whatProps: { color: 'error' } },
  done: { mark: '✓', head: '✓ DONE', bandHead: '✓ DONE', sep: ' · ', headProps: { bold: true }, whatProps: {} },
  working: { mark: '●', head: '● working', bandHead: '●', sep: ' · ', headProps: { color: ACCENT_COLOUR }, whatProps: {} },
  quiet: { mark: '○', head: '○', bandHead: '○', sep: ' ', headProps: { dimColor: true }, whatProps: {} },
}

const isLoud = (status: Status) => status.state === 'needsYou' || status.state === 'stopped'

// STATUS as lines: the head, then what follows it, wrapping at its parts, then words; never cut. A loud state's head and
// what are the bar's, so STATUS keeps only the fix.
function statusLines(status: Status, width: number): Part[][] {
  // The fix is a command to type, so it has its own line, plain, wrapped at words only. A stop with its own head has its
  // fix under the bar instead (barRows), said once.
  const fix: Part[][] = status.fix && !status.head ? wrapAtParts(status.fix, width).map((line: string) => [{ text: line }]) : []
  if (isLoud(status)) return [...(status.questions ? wrapAtParts(status.questions, width).map((line: string) => [{ text: line, props: { color: QUESTION_COLOUR } }]) : []), ...fix]
  const look = STATUS_LOOKS[status.state]
  const text = [look.head, [status.what, status.questions].filter(Boolean).join(' · ')].filter(Boolean).join(look.sep)
  const lines: Part[][] = wrapAtParts(text, width).map((line: string, i: number) => {
    if (i > 0 || !line.startsWith(look.head)) return [{ text: line, props: look.whatProps }]
    const rest = line.slice(look.head.length)
    return [{ text: look.head, props: look.headProps }, ...(rest ? [{ text: rest, props: look.whatProps }] : [])]
  })
  return [...lines, ...fix]
}

// A loud state's bar across the top of the pane: its head and what about, wrapped at words onto at most BAR_LINES lines
// (only beyond them cut, the report holds it whole), each padded to the pane's width so the reverse colours span it; none
// while the run works, is done or is quiet. A stop with its own head (the restart) leads with it, and its fix sits right
// under the bar, in the stop's colour, on at most FIX_LINES_MOST lines (only beyond them cut with "…"; the report holds it).
const BAR_LINES = 3
export const FIX_LINES_MOST = 3
function barRows(status: Status, columns: number): Part[][] {
  if (!isLoud(status)) return []
  const look = STATUS_LOOKS[status.state]
  const words = [status.head ?? look.head, status.what].filter(Boolean).join(look.sep)
  const bar = barLines(words, columns, BAR_LINES).map((text: string) => {
    const pad = columns > 0 ? columns - cells(text) : 0
    return [{ text, props: look.headProps }, ...(pad > 0 ? [{ text: ' '.repeat(pad), props: look.headProps }] : [])]
  })
  const fix = status.head && status.fix ? barLines(status.fix, columns, FIX_LINES_MOST).map((text: string) => [{ text, props: { ...look.whatProps, bold: true } }]) : []
  return [...bar, ...fix]
}

// WHY's bounds, in lines of the pane's width: the cause, each option and how many options; the whole text is in the report.
const WHY_CAUSE_LINES = 3
const WHY_OPTION_LINES = 2
const WHY_OPTIONS_MOST = 3
const plainLines = (text: string, width: number, most: number): Part[][] => barLines(text, width, most).map((line: string) => [{ text: line, props: {} }])

// Under STATUS, what a stop recorded: what happened, then what the human can do, numbered. Each part wraps and is cut
// only past its lines, so an option that fits is read whole, and the last line points at the report, which keeps it whole.
// None for a stop that recorded nothing.
function whyRows(status: Status, width: number) {
  if (!status.cause && !status.options?.length) return []
  const options = (status.options ?? []).slice(0, WHY_OPTIONS_MOST).map((option, i) => plainLines(`${i + 1}. ${option}`, width, WHY_OPTION_LINES))
  // Plain: the bar above is the one thing in the state's colour. A cause that only restated the bar was left out.
  const lines: Part[][] = [...(status.cause ? plainLines(status.cause, width, WHY_CAUSE_LINES) : []), ...options.flat()]
  return rowLines('WHY', [...lines, [{ text: 'full text: /pb-report', props: { dimColor: true } }]], FIRST_GLANCE_LABEL)
}

// The first glance: GOAL, then STATUS, which answers "am I needed now?", then WHY when a stop says what happened.
// One fact, one place: STEPS names every step, the running one marked, and TESTS marks the current test with its phase. A
// working STATUS leaves out a part that only says one of those: a step's name (after "next:" too) and the step on the
// current test ("writing a failing test for <its name>"). What only STATUS says stays: the test's place in the list, the
// try, and that the last one is near.
const STATUS_PARTS = ' · '
function withoutRepeats(status: Status, view: Pick<View, 'steps' | 'progress' | 'test'>): Status {
  if (status.state !== 'working' || !status.what) return status
  const steps = new Set(view.steps.map(line => line.replace(/^\S+\s+/, '')))
  const current = view.progress?.entries.find(entry => entry.mark === 'current')?.name ?? view.test?.current
  const repeats = (part: string) => steps.has(part.replace(/^next: /, '')) || (current !== undefined && part.endsWith(` ${current}`))
  return { ...status, what: status.what.split(STATUS_PARTS).filter(part => !repeats(part)).join(STATUS_PARTS) }
}

// What waits for the human, first of all the rows, in the colour a wait takes, its label a block: how many need an answer
// and where to give it, then what they are (forYouNames, bounded), then the probably settled ones, dim. With only probably
// settled ones the row is their dim line; with nothing waiting there is no row. Each line is one line, cut at the edge.
// A config change waiting on the human's apply or refuse shows what it changes and why (approval-summary.mjs) on at most
// APPROVAL_LINES lines, cut with "…"; /pb-questions and the report hold it whole.
const FOR_YOU_LABEL: Props = { color: 'warning', bold: true, inverse: true }
const FOR_YOU_HEAD: Props = { color: 'warning', bold: true }
const DIM: Props = { dimColor: true }
const APPROVAL_LINES = 2
function forYouRows(forYou: View['forYou'] | undefined, width: number) {
  const head = forYou ? forYouHead(forYou) : null
  if (!forYou || head === null) return []
  const settled = forYouSettled(forYou)
  const names = forYou.need > 0 ? forYouNames(forYou.names, width) : null
  const approval = forYou.approvals?.[0]
  const lines: Part[][] = [
    [{ text: cutName(head, width), props: forYou.need > 0 ? FOR_YOU_HEAD : DIM }],
    ...(names ? [[{ text: names, props: { color: 'warning' } }]] : []),
    ...(approval ? barLines(`config change: ${approval}`, width, APPROVAL_LINES).map((text: string) => [{ text, props: { color: 'warning' } }]) : []),
    ...(settled ? [[{ text: cutName(settled, width), props: DIM }]] : []),
  ]
  return lines.map((parts, i) => ({ label: i === 0 ? 'FOR YOU' : BLANK, labelProps: i === 0 ? (forYou.need > 0 ? FOR_YOU_LABEL : DIM) : DETAIL_LABEL, parts: i === 0 ? [{ text: '  ' }, ...parts] : parts }))
}

function topRows(view: View, columns: number) {
  const width = columns > 0 ? columns - LABEL_WIDTH : 0
  const status = statusLines(withoutRepeats(view.status, view), width)
  // A loud state with nothing beside its bar has no STATUS row: the bar is its status.
  const statusRows = status.length === 0 && isLoud(view.status) ? [] : rowLines('STATUS', status, FIRST_GLANCE_LABEL)
  return [...forYouRows(view.forYou, width), ...goalRows(view, columns), ...statusRows, ...whyRows(view.status, width)]
}

// The plan as a tree: each tracer, its units nested under it, each unit's tasks under that, in plan order.
const NEST = '  '
const SHORT_SHA = 7
// The open unit's branch, base and commits, each on its own line; a unit of many commits shows its latest (commitRows), at
// most commitMost rows of them.
function openUnitLines(open: NonNullable<View['planOpen']>, indent: string, commitMost = OPEN_COMMIT_ROWS): Part[][] {
  const facts = [
    ...(open.branch ? [`branch ${open.branch}`] : []),
    ...(open.base ? [`base ${open.base}`] : []),
    ...commitRows(open.commits ?? [], commitMost).map((row: { sha?: string; earlier?: number }) => (row.sha ? `commit ${row.sha.slice(0, SHORT_SHA)}` : `${ELLIPSIS} ${row.earlier} earlier commits`)),
  ]
  return facts.map(text => [{ text: `${indent}${text}` }])
}

// A unit's PR link as a row, or none.
function prRows(pr: string | undefined, indent: string): Part[][] {
  return pr ? [[{ text: `${indent}PR ${pr}` }]] : []
}

// With no plan, the open unit alone: its facts and its PR link.
function unitOnlyLines(open: NonNullable<View['planOpen']>, pr?: string): Part[][] {
  return [...openUnitLines(open, ''), ...prRows(pr, '')]
}

type PlanUnit = NonNullable<View['plan']>['units'][number]
type Gap = { tasks: number; done: number; first: number; last: number; edge?: 'above' | 'below' }

// A tree row too wide for the room cuts its title, at a word and marked by …, never its lead (indent and mark) or the state
// words after it. No room given cuts nothing.
function titleRow(lead: string, title: string, tail: string, width: number): string {
  const whole = `${lead}${title}${tail}`
  if (!(width > 0) || cells(whole) <= width) return whole
  const room = width - cells(lead) - cells(tail) - ELLIPSIS.length
  const cut = room > 0 ? cutAtWord(title, room) : ''
  return `${lead}${cut === title ? cut : `${cut}${ELLIPSIS}`}${tail}`
}

// A tree row with what the window needs of it: the rows it needs shown beside it (a task its tracer, unit and facts), the
// fewest it is shown with when those do not fit (heads: a task's tracer and unit rows), its task's tick and its unit's
// position (group) when it is a task, and its indent, which an ellipsis row standing for it takes.
type TreeRow = { parts: Part[]; needs: number[]; heads?: number[]; indent: string; task?: { checked: boolean }; group?: number }

// A row's state as planNow (shared-node/plan-now.mjs) gives it, with its words.
type Row = 'now' | 'waits' | 'queued' | 'done'
type DrawnTask = PlanUnit['tasks'][number] & { row: Row; words: string }
type DrawnUnit = Omit<PlanUnit, 'tasks'> & { row: Row; words: string; tasks: DrawnTask[] }

// How a row's state is drawn: now in the working colour STATUS's "● working" takes, waits for you in the FOR YOU row's.
const rowProps = (row: Row, words: string): Props | undefined => (row === 'now' ? LIT : row === 'waits' || words === NEEDS_PERSON ? NEEDS_PERSON_PROPS : undefined)
const withProps = (text: string, props?: Props): Part => ({ text, ...(props ? { props } : {}) })
const tail = (words: string) => (words ? `${STATE_SEPARATOR}${words}` : '')

// One unit's rows: its mark, name and state, then what it is based on, the open unit's facts, its PR and its tasks, each a
// row of the tree at `rows`' end. width: the room each row has. The focus task's row is noted in `focus`.
function unitRows(rows: TreeRow[], unit: DrawnUnit, group: number, open: View['planOpen'], indent: string, context: number[], focus: PlanFocus, width = 0, commitMost = OPEN_COMMIT_ROWS, tracer?: string | null) {
  const contentIndent = indent + NEST
  const isOpen = Boolean(open && open.unit === unit.unit)
  const push = (parts: Part[], needs: number[], task?: TreeRow['task'], at = contentIndent, heads?: number[]) => rows.push({ parts, needs, indent: at, ...(heads ? { heads } : {}), ...(task ? { task, group } : {}) }) - 1
  const name = restates(unit.unit, tracer) ? UNIT_WORD : unit.unit
  const unitRow = push([withProps(titleRow(`${indent}${ROW_MARKS[unit.row]} `, name, tail(unit.words), width), rowProps(unit.row, ''))], context, undefined, indent)
  const header = [...context, unitRow]
  const facts = [
    ...(unit.dependsOn ? [[{ text: `${contentIndent}based on ${unit.dependsOn}` }]] : []),
    ...(open && isOpen ? openUnitLines(open, contentIndent, commitMost) : []),
    ...prRows(unit.pr ?? undefined, contentIndent),
  ].map(parts => push(parts, header))
  // In a room too short for every fact, the count of earlier commits gives way first (windowRows takes needs in order).
  const earlier = facts.filter(row => rows[row].parts[0]?.text.trimStart().startsWith(ELLIPSIS))
  const needs = [...header, ...facts.filter(row => !earlier.includes(row)), ...earlier]
  for (const [t, task] of unit.tasks.entries()) {
    const row = push([withProps(taskRow(task, contentIndent, width), rowProps(task.row, task.words))], needs, { checked: task.checked }, contentIndent, header)
    if (focus.at?.unit === group && focus.at.task === t) focus.row = row
  }
}

// A unit named as its tracer ("T11w Worktrees by default" under "T11w: Worktrees by default — …") is not named again under
// it: its row reads "unit" and its state.
const UNIT_WORD = 'unit'
const letters = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
const restates = (name: string, tracer?: string | null) => Boolean(tracer) && letters(name).length > 0 && letters(tracer!).startsWith(letters(name))

// A task's mark and title: ▸ for the one running now, as STEPS marks its running step, then its words (now, waits for you,
// needs a person, skipped), kept whole while the title gives way. The one running now is named by its id alone: GOAL says
// its title.
function taskRow(task: DrawnTask, indent: string, width: number): string {
  return titleRow(`${indent}${ROW_MARKS[task.row]} `, task.row === 'now' ? taskId(task.title) : task.title, tail(task.words), width)
}

// A row waiting on the human (the FOR YOU row's colour), and an unticked [HUMAN] task's, so every person's task ahead stands out.
const NEEDS_PERSON_PROPS: Props = { color: 'warning', bold: true }

// The PLAN block's focus, as { unit, task } indices of the units drawn, and its row once drawn.
type PlanFocus = { at: { unit: number; task: number } | null; row?: number }

// Consecutive units of one tracer form a group; a unit under no tracer is its own group, unindented.
type TracerGroup = { tracer: string | null | undefined; units: { unit: DrawnUnit; index: number }[] }

function tracerGroups(units: DrawnUnit[]): TracerGroup[] {
  const groups: TracerGroup[] = []
  for (const [index, unit] of units.entries()) {
    const last = groups.at(-1)
    if (last && unit.tracer && last.tracer === unit.tracer) last.units.push({ unit, index })
    else groups.push({ tracer: unit.tracer, units: [{ unit, index }] })
  }
  return groups
}

// How to see the whole plan, named on an ellipsis row: in full, else its short form, else not at all, as fits the room.
const PLAN_HINTS = [' · /pb-plan shows all', ' · /pb-plan']
const withPlanHint = (text: string, width: number) => withHint(text, PLAN_HINTS, width)

// The PLAN block: the tree, in at most `room` rows (PLAN_ROWS, fewer in a short pane) with the plan's problems under it. A
// tree too long for its room is a window around its focus (windowRows), each cut a dim row that counts what it hides. The
// focus is the task running now (planNow), else, with nothing running, the next task, which the first line names; else
// where the plan is (planFocus).
function planLines(view: View, width = 0, room = PLAN_ROWS): Part[][] {
  const plan = view.plan!
  const publishing = view.planPublishing === true
  const drawn = planNow({ units: plan.units, states: view.planStates ?? [], open: view.planOpen, openPr: view.planOpenPr, building: view.planBuilding, publishing, planPath: view.planPath, waiting: view.planWaiting ?? [], cap: view.planCap })
  // The same unit the states resolved: a record naming only its tracer, or its pull request, shows its facts under that unit.
  const open = drawn.open
  const units: DrawnUnit[] = drawn.units
  // The open unit whose pull request is being written, or is not opened yet, is the focus while it waits on that.
  const openIndex = open ? units.findIndex(unit => unit.unit === open.unit) : -1
  const awaitingPr = openIndex !== -1 && (publishing || units[openIndex].state === 'unpublished') ? openIndex : undefined
  const idle = nothingRunningLine(drawn, width)
  const at = drawn.now?.task != null ? drawn.now : idle !== null && drawn.next ? drawn.next : planFocus(units, view.planBuilding, awaitingPr)
  const focus: PlanFocus = { at }
  // A block short of its target keeps the open unit's commits to fewer rows, so its tasks still fit.
  const commitMost = room < PLAN_TARGET ? SHORT_COMMIT_ROWS : OPEN_COMMIT_ROWS
  const rows: TreeRow[] = []
  for (const { tracer, units: grouped } of tracerGroups(units)) {
    const context = tracer ? [rows.push({ parts: [{ text: titleRow('', tracer, '', width) }], needs: [], indent: '' }) - 1] : []
    for (const { unit, index } of grouped) unitRows(rows, unit, index, open, tracer ? NEST : '', context, focus, width, commitMost, tracer)
  }
  // The problems and the nothing-running line are told first, so the tree has the room they leave.
  const problems = problemRows(plan.problems ?? [])
  const lead: Part[][] = idle === null ? [] : [[{ text: idle, props: DIM }]]
  const shown = windowRows(rows, { focus: focus.row ?? rows.length - 1, room: room - problems.length - lead.length })
  // An ellipsis row is indented as the shallowest row it hides.
  const gapIndent = ({ first, last }: Gap) => rows.slice(first, last + 1).reduce((least, row) => (row.indent.length < least.length ? row.indent : least), rows[first].indent)
  // The hint sits on the cut at the tree's end, else the one at its start: a cut between shown rows hides only a little.
  const gaps = shown.flatMap((entry: { row: number } | { gap: Gap }) => ('gap' in entry ? [entry.gap] : []))
  const hinted = gaps.find(gap => gap.edge === 'below') ?? gaps.find(gap => gap.edge === 'above')
  const gapRow = (gap: Gap) => {
    const text = `${gapIndent(gap)}${gapWords(gap)}`
    return [{ text: gap === hinted ? withPlanHint(text, width) : text, props: { dimColor: true } }]
  }
  const tree = shown.map((entry: { row: number } | { gap: Gap }) => ('row' in entry ? rows[entry.row].parts : gapRow(entry.gap)))
  // Every row keeps to the width: a fact, a cut or a problem too wide is cut at a word and marked by …, as a title is.
  const bounded = (line: Part[]): Part[] => (line.length === 1 ? [{ ...line[0], text: cutName(line[0].text, width) }] : line)
  return [...lead, ...tree, ...problems.map((problem: string) => [{ text: problem }])].map(bounded)
}

// A step to come, as STEPS marks it.
const STEP_TO_COME = '○'

// STEPS on one line, for a short pane: how many are done, the running step, and how many are to come.
function stepsFolded(steps: string[]): Part[][] {
  const count = (mark: string) => steps.filter(line => line.startsWith(mark)).length
  const current = steps.find(line => line.startsWith(MARKS.current))
  const parts: Part[] = [
    ...(count(MARKS.done) ? [{ text: `${MARKS.done} ${count(MARKS.done)} done` }] : []),
    ...(current ? [{ text: current, props: LIT }] : []),
    ...(count(STEP_TO_COME) ? [{ text: `${count(STEP_TO_COME)} to come` }] : []),
  ]
  return parts.length ? [parts.flatMap((part, i) => (i > 0 ? [{ text: STATE_SEPARATOR }, part] : [part]))] : []
}

type Rows = ReturnType<typeof rowLines>

// The details under the rule, read after the first glance. room: the rows the pane's body shows at once, when the platform
// says; fixed: the rows drawn above and below these that never fold. A short room folds STEPS, then TESTS, then REVIEW (REVIEW
// first once the work is finished), and gives the PLAN block what is left (paneBudget).
function paneRows(view: View, columns: number, room?: number, fixed = 0): Rows {
  const { rows, rowTones = {} as RowTones } = view
  const width = columns > 0 ? columns - LABEL_WIDTH : 0
  const review = view.endRound ? endReviewLines(view.endRound, width) : lensLines(view.lensRound, width)
  const reviewSummary = view.endRound ? endReviewSummaryLines(view.endRound, width) : lensSummaryLines(view.lensRound, width)
  const reviewRow = (lines: { text: string; tone?: string }[]) => rowLines('REVIEW', lines.map(line => [{ text: line.text, props: toneProps(line.tone) }]))
  const head = [
    ...rowLines('PR', wrapped(view.end.pr, width)),
    ...rowLines('BUILT', wrapped(view.end.done, width)),
    ...rowLines('SPENT', one(rows.spent, toneProps(rowTones.spent))),
  ]
  const steps = { full: rowLines('STEPS', view.steps.map(line => [{ text: line, props: stepProps(line) }])), folded: rowLines('STEPS', stepsFolded(view.steps)) }
  // While the build runs its tests are what to watch: TESTS folds then only for the plan's floor.
  const tests = { full: rowLines('TESTS', testsParts(view, width)), folded: rowLines('TESTS', testsParts(view, width, true)), forTarget: view.progress?.count?.settled === true }
  const reviewed = { full: reviewRow(review), folded: reviewRow(reviewSummary) }
  // Once the work is finished the report holds the review's findings, so REVIEW folds first.
  const order = view.endRound ? [reviewed, steps, tests] : [steps, tests, reviewed]
  const plan = (planRoom: number): Rows => [
    ...(view.plan ? rowLines('PLAN', planLines(view, width, planRoom)) : []),
    ...(!view.plan && view.planOpen ? rowLines('PLAN', unitOnlyLines(view.planOpen, view.planOpenPr)) : []),
  ]
  const tallest = plan(PLAN_ROWS)
  const budget = paneBudget({
    room,
    fixed: fixed + head.length,
    sections: order.map(({ full, folded, forTarget }: { full: Rows; folded: Rows; forTarget?: boolean }) => ({ full: full.length, folded: folded.length, forTarget })),
    plan: tallest.length,
  })
  return [
    ...head,
    ...[steps, tests, reviewed].flatMap(section => (budget.fold[order.indexOf(section)] ? section.folded : section.full)),
    ...(budget.planRoom < PLAN_ROWS ? plan(budget.planRoom) : tallest),
  ]
}

// The most raw labels pb could not read that the pane lists, the latest ones; the count under them counts all of them.
const UNKNOWN_LABEL_ROWS = 3
const shownLabels = (unknownLabels: string[]) => unknownLabels.slice(-UNKNOWN_LABEL_ROWS)

export function Pane({ Box, Text, view, columns = 0, room, offset = 0, focused = false, unknownLabels, note = null }: Tags & {
  view: View
  columns?: number
  // The rows the pane's body shows at once (its scroll's bodyRows); unknown keeps the layout drawn for a tall room.
  room?: number
  // The first row the body's window shows, and whether the pane has the keys.
  offset?: number
  focused?: boolean
  unknownLabels: string[]
  note?: string | null
}) {
  const top = topRows(view, columns)
  const bar = barRows(view.status, columns)
  // Under the details: the raw labels pb could not read and their count, the gap, and the note.
  const tail = [
    ...shownLabels(unknownLabels).map((raw, i) => <Text key={`unknown-${i}`}>{raw}</Text>),
    ...(unknownLabels.length > 0 ? [<Text key="unknown-count" dimColor>{`${unknownLabels.length} label${unknownLabels.length === 1 ? '' : 's'} unknown`}</Text>] : []),
    <Text key="gap"> </Text>,
    ...(note ? [<Text key="note">{note}</Text>] : []),
  ]
  // The top rows, the rule and the tail never fold.
  const rows = paneRows(view, columns, room, bar.length + top.length + 1 + tail.length)
  // One labelled row: its label, then its parts, each a Text cut at the body's edge.
  const labelled = (prefix: string) => ({ label: name, labelProps, parts }: Rows[number], row: number) => (
    <Box key={`${prefix}-${row}`}>
      <Text key="label" wrap="truncate-end" {...labelProps}>{name}</Text>
      {parts.map((part, i) => <Text key={`part-${i}`} wrap="truncate-end" {...part.props}>{part.text}</Text>)}
    </Box>
  )
  const barLine = bar.map((parts, row) => <Box key={`bar-${row}`}>{parts.map((part, i) => <Text key={`bar-${i}`} wrap="truncate-end" {...part.props}>{part.text}</Text>)}</Box>)
  const drawn = [...barLine, ...top.map(labelled('top')), <Text key="top-rule" dimColor wrap="truncate-end">{goalRule(columns)}</Text>, ...rows.map(labelled('row')), ...tail]
  // The platform draws no "more" hint, so while the window is at the top its last row counts the rows below it.
  const hidden = offset > 0 ? 0 : hiddenRows(drawn.length, room)
  if (hidden > 0 && room !== undefined) drawn.splice(room - 1, 0, <Text key="more" dimColor wrap="truncate-end">{moreRowsLine(hidden, focused)}</Text>)
  return <Box flexDirection="column">{drawn}</Box>
}
