import type { EngineInterface } from 'claude-code'
import { renderQuestionsPage } from '../shared-node/questions-page.mjs'
import { likelySettledQuestions, openQuestions, taskTitle } from '../shared-node/questions.mjs'
import { humanQueue } from '../shared-node/human-queue.mjs'
import { DOOR_KINDS, configBatch, directArgv, doorItems } from '../shared-node/human-door.mjs'
import { stampOf } from './plan-page'
import { REPORTS_DIR } from './report'
import { readHumanWait, readParked, readQueue, sessionHome, type ParkedWait } from './inputs'
import { dialogHeader, parkedLine, replyWord } from '../shared-node/parked-view.mjs'
import { forYou, forYouSummary } from '../shared-node/needs-you.mjs'
import { answeredLine } from '../shared-node/glance.mjs'
import { ask, askFailed } from './ask'

// /pb-questions: the one door for everything pb waits on the human for, one dialog at a time, starting with the first that
// needs an answer; "/pb-questions see all" opens them all on a page instead. The mod only reads: each answer is recorded by
// the pb human verb its choice runs (human-door.mjs), as a process, never written here.
const UNIT = '.pairingbuddy/run/unit.json'

type Question = { task?: unknown; step?: unknown; ambiguity?: unknown; answer?: unknown; options?: unknown }
type UnitRecord = { unit?: unknown; questions?: Question[] }

const oneLine = (text: unknown) => String(text ?? '').replace(/\s+/g, ' ').trim()
const isAnswered = (question: Question) => typeof question.answer === 'string'
// The queue's questions, each with its number as pb human answer takes it: its notes and proposals are not answered here.
const questionsOf = (unit: UnitRecord): (Question & { number: number })[] => humanQueue(unit).filter(({ kind }: { kind: string }) => kind === 'question')

async function recordAt($: EngineInterface, file: string): Promise<UnitRecord | null> {
  try {
    const record = JSON.parse(await $.fs.read(`${await sessionHome($)}/${file}`))
    return record && typeof record === 'object' ? record : null
  } catch {
    return null
  }
}
async function unitRecord($: EngineInterface): Promise<UnitRecord | null> {
  const queue = await readQueue($)
  return queue && typeof queue === 'object' ? (queue as UnitRecord) : null
}

// The open run's stop, read after the answers: once every question it raised is answered (shared-node/needs-you.mjs
// forYou, the rule the pane and the band read), the words that say so and what comes next, after a " · "; else nothing.
const LEDGER = '.pairingbuddy/run/task/ledger.json'
async function answeredStopTail($: EngineInterface): Promise<string> {
  const [unit, ledger] = await Promise.all([recordAt($, UNIT), recordAt($, LEDGER)])
  const halted = (ledger as { stop?: unknown } | null)?.stop ?? null
  return forYou({ questions: unit?.questions ?? [], stop: halted }).stopState?.standing === 'answered' ? ` · ${answeredLine(halted)}` : ''
}

// The walk's own choices, after any suggested answers; typed words are the answer itself.
const SKIP = 'Skip this one'
const STOP = 'Stop answering'

// The dialog has room for four choices: at most two of the reviewer's suggested answers, then the walk's own two. A label
// equal to one of the walk's own is left out, so choosing it can only mean skip or stop.
const SUGGESTED = 2
const suggested = (question: Question) => (Array.isArray(question.options) ? question.options : [])
  .filter((option): option is string => typeof option === 'string' && option.trim() !== '' && option !== SKIP && option !== STOP)
  .slice(0, SUGGESTED)

// One dialog's question: the doubt in full, then the task and the step that raised it.
// The dialog's free-text choice is the engine's own, labelled "Type something", so the how line names it as drawn.
export const HOW_TO_ANSWER = 'To answer, pick a suggestion or choose "Type something" and write your answer. "Skip this one" leaves it for later; "Stop answering" ends here.'

// A parked unit's how line says what typed words do at its question, by the one rule (shared-node/typed-answer.mjs). An ask
// about a stop or a hold lists its choices and what each does already (shared-node/ask-evidence.mjs), typed words among them.
const WALK_HOW = '"Skip this one" leaves it for later; "Stop answering" ends here.'
export const parkedHow = (wait: ParkedWait) => (wait.choices ? `Choose "Type something" for your own words. ${WALK_HOW}` : wait.typed ? `To answer, pick a choice or choose "Type something": ${wait.typed.does} ${WALK_HOW}` : `Pick a choice once it is so. ${WALK_HOW}`)

function dialogText(question: Question): string {
  const where = [taskTitle(question.task), oneLine(question.step)].filter(Boolean).join(' · ')
  return where ? `${where}:\n${String(question.ambiguity ?? '')}` : String(question.ambiguity ?? '')
}

type Recorded = { ok: true } | { ok: false; why: string }

// Runs pb human <words> as a process, the human's own answer given in the dialog: pb human answer, the one writer of
// answers, or the verb a door item's choice names.
async function runHuman($: EngineInterface, words: string[]): Promise<Recorded> {
  try {
    const ran = await $.process.run(['node', `${$.plugin.root}/cli/pb.mjs`, 'human', ...words], { cwd: await sessionHome($) })
    return ran.exitCode === 0 ? { ok: true } : { ok: false, why: oneLine(ran.stderr).replace(/^pb:\s*/, '') }
  } catch (e) {
    return { ok: false, why: e instanceof Error ? e.message : String(e) }
  }
}

// Writes the questions page without opening it; its path, or null when it could not be written.
async function writeQuestionsPage($: EngineInterface, unit: UnitRecord): Promise<string | null> {
  try {
    const path = `${await sessionHome($)}/${REPORTS_DIR}/${stampOf(await $.clock.now())}-questions.html`
    await $.fs.write(path, renderQuestionsPage({ unit, parked: await readParked($) }))
    return path
  } catch {
    return null
  }
}

// The open questions a task that ended green probably settled.
const settledCount = (unit: UnitRecord) => likelySettledQuestions(unit).length

// The walk: the open questions that need an answer, one dialog at a time, the first opening with the count. Stop answering,
// or Esc, ends the walk at once and leaves the rest open; Skip this one leaves that one open and goes on. The probably
// settled ones are not walked: one last screen closes them all, or leaves them open. A first dialog that cannot open (a
// deny, no one to ask) opens the page instead, so it is never read as the person's Esc.
async function walk($: EngineInterface, unit: UnitRecord, opening: string | null): Promise<string> {
  const open = questionsOf(unit).map(question => ({ question, n: question.number })).filter(({ question }) => !isAnswered(question) && (question as { likelySettled?: unknown }).likelySettled !== true)
  let answered = 0
  let stopped = false
  for (const [i, { question, n }] of open.entries()) {
    const asked = await ask($, `${i === 0 && opening ? `${opening}.\n\n` : ''}${dialogText(question)}`, [...suggested(question), SKIP, STOP], dialogHeader('Q', i + 1, open.length), `\n\n${HOW_TO_ANSWER}`)
    if (!asked.ok && !asked.dismissed) return dialogFailed($, unit, asked.why)
    if (!asked.ok) {
      stopped = true
      break
    }
    const reply = asked.reply
    if (reply === STOP) {
      stopped = true
      break
    }
    if (reply === SKIP || reply.trim() === '') continue
    const recorded = await runHuman($, ['answer', String(n), reply.trim()])
    if (!recorded.ok) return `Pairing Buddy: answered ${answered}, then question ${n} was not recorded: ${recorded.why}`
    answered++
  }
  const settled = settledCount(unit)
  const still = open.length - answered + settled
  if (stopped || settled === 0) return `Pairing Buddy: answered ${answered} · ${still} still open · /pb-questions to come back${await answeredStopTail($)}`
  return closeSettledAtEnd($, unit, settled, answered, open.length === 0 ? opening : null)
}

// The last screen: the probably-settled questions, closed with one choice, or left open. Their tasks ended with the full
// suite passing, so closing them is what pb recommends.
const LEAVE_OPEN = 'Leave them open'
async function closeSettledAtEnd($: EngineInterface, unit: UnitRecord, settled: number, answered: number, opening: string | null): Promise<string> {
  const close = `Close the ${settled} probably settled`
  const names = likelySettledQuestions(unit).map(q => `· ${oneLine(q.ambiguity)}`)
  const text = `${opening ? `${opening}.\n\n` : ''}${settled === 1 ? '1 question is' : `${settled} questions are`} probably settled: ${settled === 1 ? 'its task' : 'their tasks'} ended with the full suite passing.\n${names.join('\n')}`
  const still = `${answered > 0 ? `answered ${answered} · ` : ''}${settled} probably settled still open · /pb-questions to come back`
  const asked = await ask($, text, [`${close} (recommended)`, LEAVE_OPEN], 'Settled')
  if (!asked.ok && !asked.dismissed) return askFailed(asked.why)
  if (!asked.ok || asked.reply !== `${close} (recommended)`) return `Pairing Buddy: ${still}`
  return closeAllSettled($)
}

// Closes every probably-settled question through pb human answer settled, the one writer of answers.
async function closeAllSettled($: EngineInterface): Promise<string> {
  try {
    const ran = await $.process.run(['node', `${$.plugin.root}/cli/pb.mjs`, 'human', 'answer', 'settled'], { cwd: await sessionHome($) })
    if (ran.exitCode !== 0) return `Pairing Buddy: the probably-settled questions were not closed: ${oneLine(ran.stderr).replace(/^pb:\s*/, '')}`
    const { closed, open } = JSON.parse(ran.stdout)
    return `Pairing Buddy: closed ${closed} probably settled · ${open} still open · /pb-questions to come back`
  } catch (e) {
    return `Pairing Buddy: the probably-settled questions were not closed: ${e instanceof Error ? e.message : String(e)}`
  }
}

// Only questions the unit lists count: a question that is no more than a count could be neither shown nor answered.
const openCount = (unit: UnitRecord) => openQuestions(unit).count

// Words after the command that say to see them all open the page instead of the walk.
const SAYS_SEE = /\b(see|show|all|page|list)\b/i

// Records the person's answer to a parked unit through pb human parked, the one writer of those answers. A listed choice
// is its word (replyWord: "Stay stopped" is stay-stopped); typed words go with the answer they land as there (wait.typed:
// rework for a unit waiting to publish, a redo at a gate's question), so they are never refused.
async function recordParked($: EngineInterface, wait: ParkedWait, reply: string): Promise<Recorded> {
  const word = replyWord(wait, reply) as string | null
  const argv = word !== null ? [word] : [wait.typed?.word ?? 'rework', reply]
  try {
    const ran = await $.process.run(['node', `${$.plugin.root}/cli/pb.mjs`, 'human', 'parked', wait.id, ...argv], { cwd: await sessionHome($) })
    return ran.exitCode === 0 ? { ok: true } : { ok: false, why: oneLine(ran.stderr).replace(/^pb:\s*/, '') }
  } catch (e) {
    return { ok: false, why: e instanceof Error ? e.message : String(e) }
  }
}

// The door's items (human-door.mjs doorItems): the config changes, the run's gate, and what a kept refusal handed the human
// (a base step, a [HUMAN] task, an accept), each asked with what it does and why. A choice runs its pb human verb; typed
// words go after the item's typed verb (a gate's redo). Returns the line to end on when the walk stopped there.
type DoorItem = { kind: string; n?: number; group?: string; summary: string; choices: { label: string; argv: string[] }[]; typed?: string[] }
const LEADS: Record<string, string> = { config: 'For your review', gate: 'A gate waits for your approval', ready: 'The drafts wait for your one approval' }
const HOWS: Record<string, string> = { config: `"Keep it" leaves the change as pb made it; "Reverse it" puts the old value back. ${WALK_HOW}`, gate: `Choose "Type something" to send it back with your words. ${WALK_HOW}`, ready: `Choose "Type something" as "<unit>: what to change" to rework that unit before it is marked ready. ${WALK_HOW}` }
const headerOf = (kind: string) => kind.charAt(0).toUpperCase() + kind.slice(1)
const doneWord = (items: DoorItem[], count: number) => (items.every(({ kind }) => kind === 'config') ? `${count} config ${count === 1 ? 'change' : 'changes'} reviewed` : `${count} of ${items.length} waiting ${items.length === 1 ? 'step' : 'steps'} answered`)
async function walkItems($: EngineInterface, all: DoorItem[], opening: string | null): Promise<{ answered: number; stopped: string | null }> {
  const together = await keepTogether($, all, opening)
  if (together.stopped !== null) return together
  let answered = together.answered
  const items = all.filter(item => !together.kept.has(item))
  const lead = together.asked ? null : opening
  for (const [i, item] of items.entries()) {
    const text = `${i === 0 && lead ? `${lead}.\n\n` : ''}${LEADS[item.kind] ?? 'pb waits on you'}:\n${item.summary}`
    const asked = await ask($, text, [...item.choices.slice(0, 2).map(({ label }) => label), SKIP, STOP], dialogHeader(headerOf(item.kind), i + 1, items.length), `\n\n${HOWS[item.kind] ?? WALK_HOW}`)
    if (!asked.ok && !asked.dismissed) return { answered, stopped: await dialogFailed($, (await unitRecord($)) ?? {}, asked.why) }
    const reply = asked.ok ? asked.reply : STOP
    if (reply === STOP) return { answered, stopped: `Pairing Buddy: ${doneWord(all, answered)} · /pb-questions to come back` }
    const argv = item.choices.find(({ label }) => label === reply)?.argv ?? (item.typed && reply !== SKIP && reply.trim() !== '' ? [...item.typed, reply.trim()] : null)
    if (argv === null) continue
    const recorded = await runHuman($, argv)
    if (!recorded.ok) return { answered, stopped: `Pairing Buddy: answered ${answered}, then "${reply}" was not recorded: ${recorded.why}` }
    answered++
  }
  return { answered, stopped: null }
}

// Two or more config changes waiting are offered together first (human-door.mjs configBatch; live: nine new runners, each
// asked on its own with the same "Keep it"): keep all, keep all of one kind, or one by one. Keeping a kind asks again while
// two or more are left. pb human config keep takes every number at once and records each change as kept on its own, so the
// end review still lists each. asked: whether a dialog opened, so the opening is not said twice.
const ONE_BY_ONE = 'One by one'
const TOGETHER_HOW = `"Keep all" leaves every change as pb made it; "${ONE_BY_ONE}" asks each, to keep or reverse it. "${STOP}" ends here.`
const changeLine = (item: DoorItem) => `· ${item.summary.replace(/^pb changed the config: /, '')}`
async function keepTogether($: EngineInterface, all: DoorItem[], opening: string | null): Promise<{ answered: number; kept: Set<DoorItem>; asked: boolean; stopped: string | null }> {
  const kept = new Set<DoorItem>()
  let answered = 0
  for (;;) {
    const left = all.filter(item => !kept.has(item))
    const batch = configBatch(left) as { all: Batch; kind: (Batch & { group: string }) | null } | null
    if (batch === null) return { answered, kept, asked: kept.size > 0, stopped: null }
    const configs = left.filter(({ kind }) => kind === 'config')
    const lead = answered === 0 && opening ? `${opening}.\n\n` : ''
    const kindLine = batch.kind ? `\n${batch.kind.argv.length - 2} of them are of this kind: ${batch.kind.group}.` : ''
    const text = `${lead}${configs.length} config changes pb made wait for your review:\n${configs.map(changeLine).join('\n')}${kindLine}`
    const offered = [batch.all, ...(batch.kind ? [batch.kind] : [])]
    const asked = await ask($, text, [...offered.map(({ label }) => label), ONE_BY_ONE, STOP], 'Config', `\n\n${TOGETHER_HOW}`)
    if (!asked.ok && !asked.dismissed) return { answered, kept, asked: true, stopped: await dialogFailed($, (await unitRecord($)) ?? {}, asked.why) }
    const chosen = asked.ok ? offered.find(({ label }) => label === asked.reply) : undefined
    if (chosen === undefined && asked.ok && asked.reply !== STOP) return { answered, kept, asked: true, stopped: null }
    if (chosen === undefined) return { answered, kept, asked: true, stopped: `Pairing Buddy: ${doneWord(all, answered)} · /pb-questions to come back` }
    const recorded = await runHuman($, chosen.argv)
    if (!recorded.ok) return { answered, kept, asked: true, stopped: `Pairing Buddy: answered ${answered}, then "${chosen.label}" was not recorded: ${recorded.why}` }
    const ns = new Set(chosen.argv.slice(2))
    for (const item of configs) if (ns.has(String(item.n))) kept.add(item)
    answered += ns.size
  }
}
type Batch = { label: string; argv: string[] }

// The door's items as they stand now: the queue's, the run's gate, the wait on the human's line (leak hits not allowed, or
// a kept refusal) and the drafts pb opened under auto.
// kind: only those of that kind.
const DRAFTS = '.pairingbuddy/run/drafts.json'
async function readItems($: EngineInterface, unit: UnitRecord | null, kind: string | undefined): Promise<DoorItem[]> {
  const [ledger, refusal, drafts] = await Promise.all([recordAt($, LEDGER), readHumanWait($), recordAt($, DRAFTS)])
  return (doorItems({ unit, ledger, refusal, drafts: (drafts as { drafts?: unknown } | null)?.drafts ?? [] }) as DoorItem[]).filter(item => kind === undefined || item.kind === kind)
}

// /pb-questions <words> for what the human starts themselves (directArgv: done <n>, skip <n> <why>, accept, adopt,
// allow <folder>): the verb runs at once, and the line says what came of it.
async function runDirect($: EngineInterface, argv: string[]): Promise<string> {
  const recorded = await runHuman($, argv)
  return recorded.ok ? `Pairing Buddy: done · pb human ${argv.join(' ')}` : `Pairing Buddy: not done: ${recorded.why}`
}

// The parked units first: each waited while the work went on, so each is asked on its own, oldest first. Returns the line
// to end on when the walk stopped there, else null to go on to the unit's questions.
// opening: the count the first dialog opens with, as the pane's FOR YOU row says it.
async function walkParked($: EngineInterface, parked: ParkedWait[], opening: string): Promise<{ answered: number; stopped: string | null }> {
  let answered = 0
  let first = true
  for (const [i, wait] of parked.entries()) {
    // A unit that waits on a [HUMAN] task is the person's to do, not to answer here.
    if (wait.options.length === 0 && wait.typed === undefined) continue
    const lead = first ? `${opening}.\n\n` : ''
    first = false
    const asked = await ask($, `${lead}${wait.ask}`, [...wait.options, SKIP, STOP], dialogHeader('Parked', i + 1, parked.length), `\n\n${parkedHow(wait)}`)
    if (!asked.ok && !asked.dismissed) return { answered, stopped: await dialogFailed($, (await unitRecord($)) ?? {}, asked.why) }
    const reply = asked.ok ? asked.reply : STOP
    if (reply === STOP) return { answered, stopped: `Pairing Buddy: ${answered} parked ${answered === 1 ? 'unit' : 'units'} answered · /pb-questions to come back` }
    // Typed words for a wait that takes none (a human task, done once they did it) are left unrecorded, as a skip.
    if (reply === SKIP || reply.trim() === '' || (replyWord(wait, reply) === null && wait.typed === undefined)) continue
    const recorded = await recordParked($, wait, reply.trim())
    if (!recorded.ok) return { answered, stopped: `Pairing Buddy: answered ${answered}, then ${wait.unit} was not recorded: ${recorded.why}` }
    answered++
  }
  return { answered, stopped: null }
}

// /pb-questions: it asks what the person wants to do with the questions for them, then does it; words after it pick that.
// The parked units waiting on them come first.
// Its opening line splits what waits as the pane's FOR YOU row and the band count it (shared-node/needs-you.mjs forYou), so
// the numbers agree: what needs an answer, and what is probably settled.
const summaryOf = (unit: UnitRecord | null, parked: ParkedWait[]) => forYouSummary(forYou({ questions: unit?.questions ?? [], parked })) as string

// /pb-questions goes straight to the first question that needs an answer: no menu in front (live, 2026-12-16: "Answer them
// now / See them all first" read as a question about questions). The parked units come first, the one whose answer
// unblocks most work first (readParked), then the unit's questions; the first dialog opens with the count.
const isAskable = (wait: ParkedWait) => wait.options.length > 0 || wait.typed !== undefined

// The kind of item /pb-questions <word> jumps to, or undefined.
const kindIn = (args: string) => DOOR_KINDS.find((kind: string) => new RegExp(`^${kind}s?$`, 'i').test(args.trim()))

export async function runQuestions($: EngineInterface, args = ''): Promise<string> {
  const direct = directArgv(args) as string[] | null
  if (direct !== null) return runDirect($, direct)
  const kind = kindIn(args)
  if (kind !== undefined) {
    const only = await readItems($, await unitRecord($), kind)
    if (only.length === 0) return `Pairing Buddy: nothing of kind ${kind} waits for you`
    const { answered, stopped } = await walkItems($, only, null)
    return stopped ?? `Pairing Buddy: ${doneWord(only, answered)}`
  }
  const parked = await readParked($)
  const unitFirst = await unitRecord($)
  const itemsFirst = await readItems($, unitFirst, undefined)
  if (SAYS_SEE.test(args) && unitFirst !== null && openCount(unitFirst) + itemsFirst.length > 0) {
    const count = openCount(unitFirst) + itemsFirst.length
    return seePage($, unitFirst, `${count} ${count === 1 ? 'question' : 'questions'} for you`)
  }
  // A parked ask cut short in its dialog says the page holds it in full.
  if (SAYS_SEE.test(args) && parked.some(isAskable)) return seePage($, unitFirst ?? {}, summaryOf(unitFirst, parked))
  let walkedParked = false
  if (parked.some(isAskable)) {
    const { answered, stopped } = await walkParked($, parked, summaryOf(unitFirst, parked))
    if (stopped !== null) return stopped
    walkedParked = true
    const unit = await unitRecord($)
    const after = `Pairing Buddy: ${answered} parked ${answered === 1 ? 'unit' : 'units'} answered · pb takes them up at the next task boundary`
    if ((unit === null || openCount(unit) === 0) && (await readItems($, unit, undefined)).length === 0) return after
  }
  let unit = await unitRecord($)
  const items = await readItems($, unit, undefined)
  if (items.length > 0) {
    const { answered, stopped } = await walkItems($, items, walkedParked ? null : summaryOf(unit, parked))
    if (stopped !== null) return stopped
    walkedParked = true
    unit = await unitRecord($)
    if (unit === null || openCount(unit) === 0) return `Pairing Buddy: ${doneWord(items, answered)}`
  }
  // Parked units that wait on the human for something only they do (a [HUMAN] task) are named, with nothing else to ask.
  if (parked.length > 0 && (unit === null || openCount(unit) === 0)) return `Pairing Buddy: ${parkedLine(parked)}`
  if (unit === null) return 'Pairing Buddy: no unit is open, so there are no questions for you'
  if (openCount(unit) === 0) return answeredOnly($, unit)
  return walk($, unit, walkedParked ? null : summaryOf(unit, []))
}

// No question open: nothing to ask when none was ever answered either; otherwise the choice to look back at the answers.
const SEE_ANSWERED = 'See what you answered'
async function answeredOnly($: EngineInterface, unit: UnitRecord): Promise<string> {
  const answered = questionsOf(unit).filter(isAnswered).length
  if (answered === 0) return 'Pairing Buddy: no questions for you right now'
  const asked = await ask($, `No questions are open. You answered ${answered}.`, [SEE_ANSWERED, 'Close'], 'Questions')
  if (!asked.ok && !asked.dismissed) return askFailed(asked.why)
  if (!asked.ok || (asked.reply !== SEE_ANSWERED && !SAYS_SEE.test(asked.reply))) return 'Pairing Buddy: closed'
  return seePage($, unit, `${answered} ${answered === 1 ? 'question' : 'questions'} you answered`, '')
}

// A dialog that cannot open (a deny, or no one to ask in a -p run) is not the person's Esc: it leaves them the page, and the
// line names why, so a deny or a busy session is seen, not guessed.
async function dialogFailed($: EngineInterface, unit: UnitRecord, why: string): Promise<string> {
  const path = await writeQuestionsPage($, unit)
  if (path === null) return `${askFailed(why)}; couldn't write the questions page either`
  try {
    await $.process.run(['open', path])
  } catch {
    // The line still names the page, opened or not.
  }
  return `${askFailed(why)}; opened the page instead: ${path}`
}

// Writes the questions page and opens it, in one line: what it holds, where it is, and how to answer when some are open.
const AGAIN = ' · to answer, type /pb-questions again'
async function seePage($: EngineInterface, unit: UnitRecord, what: string, then = AGAIN): Promise<string> {
  const path = await writeQuestionsPage($, unit)
  if (path === null) return "Pairing Buddy: couldn't write the questions page"
  let opened = false
  try {
    opened = (await $.process.run(['open', path])).exitCode === 0
  } catch {
    // A rejected run counts as not opened.
  }
  return `Pairing Buddy: ${what}, ${opened ? 'opened in your browser' : "written but couldn't open it"}: ${path}${then}`
}
