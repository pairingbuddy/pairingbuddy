import type { EngineInterface } from 'claude-code'
import { renderQuestionsPage } from '../shared-node/questions-page.mjs'
import { taskTitle } from '../shared-node/questions.mjs'
import { stampOf } from './plan-page'
import { REPORTS_DIR } from './report'
import { readParked, type ParkedWait } from './inputs'
import { dialogHeader, parkedLine, replyWord } from '../shared-node/parked-view.mjs'
import { forYou, forYouSummary } from '../shared-node/needs-you.mjs'

// /pb-questions: the open unit's questions for you, numbered as pb numbers them. It asks what the person wants to do: answer
// them one dialog at a time, or see them all on a page first. The mod only reads: an answer is recorded by pb human answer,
// run as a process, never written here.
const UNIT = '.pairingbuddy/run/unit.json'
// With no unit open, the questions about the plan.
const PLAN_QUESTIONS = '.pairingbuddy/run/plan-questions.json'

type Question = { task?: unknown; step?: unknown; ambiguity?: unknown; answer?: unknown; options?: unknown }
type UnitRecord = { unit?: unknown; questions?: Question[] }

const oneLine = (text: unknown) => String(text ?? '').replace(/\s+/g, ' ').trim()
const isAnswered = (question: Question) => typeof question.answer === 'string'

async function recordAt($: EngineInterface, file: string): Promise<UnitRecord | null> {
  try {
    const record = JSON.parse(await $.fs.read(`${await $.session.root()}/${file}`))
    return record && typeof record === 'object' ? record : null
  } catch {
    return null
  }
}
async function unitRecord($: EngineInterface): Promise<UnitRecord | null> {
  return (await recordAt($, UNIT)) ?? recordAt($, PLAN_QUESTIONS)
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

// A parked unit's how line says what typed words do at its question, by the one rule (shared-node/typed-answer.mjs).
export const parkedHow = (wait: ParkedWait) => `To answer, pick a choice or choose "Type something": ${wait.typed?.does ?? 'write your answer.'} "Skip this one" leaves it for later; "Stop answering" ends here.`

function dialogText(question: Question): string {
  const where = [taskTitle(question.task), oneLine(question.step)].filter(Boolean).join(' · ')
  const asked = where ? `${where}:\n${String(question.ambiguity ?? '')}` : String(question.ambiguity ?? '')
  return `${asked}\n\n${HOW_TO_ANSWER}`
}

type Recorded = { ok: true } | { ok: false; why: string }

// Records answer to question n through pb human answer, the one writer of answers.
async function recordAnswer($: EngineInterface, n: number | string, answer: string): Promise<Recorded> {
  try {
    const ran = await $.process.run(['node', `${$.plugin.root}/cli/pb.mjs`, 'human', 'answer', String(n), answer], { cwd: await $.session.root() })
    return ran.exitCode === 0 ? { ok: true } : { ok: false, why: oneLine(ran.stderr).replace(/^pb:\s*/, '') }
  } catch (e) {
    return { ok: false, why: e instanceof Error ? e.message : String(e) }
  }
}

// Writes the questions page without opening it; its path, or null when it could not be written.
async function writeQuestionsPage($: EngineInterface, unit: UnitRecord): Promise<string | null> {
  try {
    const path = `${await $.session.root()}/${REPORTS_DIR}/${stampOf(await $.clock.now())}-questions.html`
    await $.fs.write(path, renderQuestionsPage({ unit, parked: await readParked($) }))
    return path
  } catch {
    return null
  }
}

// Answer them now: the open questions one dialog at a time. Stop answering, or Esc, ends the walk at once and leaves
// the rest open; Skip this one leaves that one open and goes on.
async function walk($: EngineInterface, unit: UnitRecord): Promise<string> {
  const questions = Array.isArray(unit.questions) ? unit.questions : []
  const open = questions.map((question, i) => ({ question, n: i + 1 })).filter(({ question }) => !isAnswered(question))
  let answered = 0
  for (const [i, { question, n }] of open.entries()) {
    let reply: string
    try {
      reply = await $.ui.ask(dialogText(question), { options: [...suggested(question), SKIP, STOP], header: dialogHeader('Q', i + 1, open.length) })
    } catch {
      break
    }
    if (reply === STOP) break
    if (reply === SKIP || reply.trim() === '') continue
    const recorded = await recordAnswer($, n, reply.trim())
    if (!recorded.ok) return `Pairing Buddy: answered ${answered}, then question ${n} was not recorded: ${recorded.why}`
    answered++
  }
  return `Pairing Buddy: answered ${answered} · ${open.length - answered} still open · /pb-questions to come back`
}

// The open questions a task that ended green probably settled.
const settledCount = (unit: UnitRecord) => (Array.isArray(unit.questions) ? unit.questions.filter(q => !isAnswered(q) && (q as { likelySettled?: unknown }).likelySettled === true).length : 0)

// Closes every probably-settled question through pb human answer settled, the one writer of answers.
async function closeAllSettled($: EngineInterface): Promise<string> {
  try {
    const ran = await $.process.run(['node', `${$.plugin.root}/cli/pb.mjs`, 'human', 'answer', 'settled'], { cwd: await $.session.root() })
    if (ran.exitCode !== 0) return `Pairing Buddy: the probably-settled questions were not closed: ${oneLine(ran.stderr).replace(/^pb:\s*/, '')}`
    const { closed, open } = JSON.parse(ran.stdout)
    return `Pairing Buddy: closed ${closed} probably settled · ${open} still open · /pb-questions to come back`
  } catch (e) {
    return `Pairing Buddy: the probably-settled questions were not closed: ${e instanceof Error ? e.message : String(e)}`
  }
}

// The menu's two choices: answer the open questions now, one dialog each, or see them all on the page first.
const ANSWER_NOW = 'Answer them now'
const SEE_FIRST = 'See them all first'

// Only questions the unit lists count: a question that is no more than a count could be neither shown nor answered.
const openCount = (unit: UnitRecord) => (Array.isArray(unit.questions) ? unit.questions.filter(q => !isAnswered(q)).length : 0)

// Words after the command pick the menu's choice: "answer now" walks the questions, "see all" opens the page.
const SAYS_ANSWER = /\banswer/i
const SAYS_SEE = /\b(see|show|all|page|list)\b/i

// Records the person's answer to a parked unit through pb human parked, the one writer of those answers. A listed choice
// is its word (replyWord: "Stay stopped" is stay-stopped); typed words go with the answer they land as there (wait.typed:
// rework for a unit waiting to publish, a redo at a gate's question), so they are never refused.
async function recordParked($: EngineInterface, wait: ParkedWait, reply: string): Promise<Recorded> {
  const word = replyWord(wait, reply) as string | null
  const argv = word !== null ? [word] : [wait.typed?.word ?? 'rework', reply]
  try {
    const ran = await $.process.run(['node', `${$.plugin.root}/cli/pb.mjs`, 'human', 'parked', wait.id, ...argv], { cwd: await $.session.root() })
    return ran.exitCode === 0 ? { ok: true } : { ok: false, why: oneLine(ran.stderr).replace(/^pb:\s*/, '') }
  } catch (e) {
    return { ok: false, why: e instanceof Error ? e.message : String(e) }
  }
}

// The parked units first: each waited while the work went on, so each is asked on its own, oldest first. Returns the line
// to end on when the walk stopped there, else null to go on to the unit's questions.
// opening: the count the first dialog opens with, as the pane's FOR YOU row says it.
async function walkParked($: EngineInterface, parked: ParkedWait[], opening: string): Promise<{ answered: number; stopped: string | null }> {
  let answered = 0
  let first = true
  for (const [i, wait] of parked.entries()) {
    if (wait.options.length === 0) continue
    const lead = first ? `${opening}.\n\n` : ''
    first = false
    let reply: string
    try {
      reply = await $.ui.ask(`${lead}${wait.ask}\n\n${parkedHow(wait)}`, { options: [...wait.options, SKIP, STOP].slice(0, 4), header: dialogHeader('Parked', i + 1, parked.length) })
    } catch {
      return { answered, stopped: `Pairing Buddy: ${answered} parked ${answered === 1 ? 'unit' : 'units'} answered · /pb-questions to come back` }
    }
    if (reply === STOP) return { answered, stopped: `Pairing Buddy: ${answered} parked ${answered === 1 ? 'unit' : 'units'} answered · /pb-questions to come back` }
    if (reply === SKIP || reply.trim() === '') continue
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

export async function runQuestions($: EngineInterface, args = ''): Promise<string> {
  const parked = await readParked($)
  if (parked.some(wait => wait.options.length > 0)) {
    const { answered, stopped } = await walkParked($, parked, summaryOf(await unitRecord($), parked))
    if (stopped !== null) return stopped
    const unit = await unitRecord($)
    const after = `Pairing Buddy: ${answered} parked ${answered === 1 ? 'unit' : 'units'} answered · pb takes them up at the next task boundary`
    if (unit === null || openCount(unit) === 0) return after
  }
  const unit = await unitRecord($)
  // Parked units that wait on the human for something only they do (a [HUMAN] task) are named, with nothing else to ask.
  if (parked.length > 0 && (unit === null || openCount(unit) === 0)) return `Pairing Buddy: ${parkedLine(parked)}`
  if (unit === null) return 'Pairing Buddy: no unit is open, so there are no questions for you'
  const count = openCount(unit)
  if (count === 0) return answeredOnly($, unit)
  if (SAYS_ANSWER.test(args)) return walk($, unit)
  if (SAYS_SEE.test(args)) return seePage($, unit, `${count} ${count === 1 ? 'question' : 'questions'} for you`)
  const closed = `Pairing Buddy: closed. Your ${count} ${count === 1 ? 'question is' : 'questions are'} still open · /pb-questions to come back`
  const settled = settledCount(unit)
  const closeSettled = `Close the ${settled} probably settled`
  const why = settled > 0 ? `: ${settled === 1 ? 'its task' : 'their tasks'} ended with the full suite passing` : ''
  // The parked units are read again: the walk above may have answered some.
  const opening = summaryOf(unit, parked.length > 0 ? await readParked($) : [])
  let choice: string
  try {
    choice = await $.ui.ask(`${opening}${why}. Answer them now (one at a time, stop whenever you like), or see them all first on a page?`, { options: [ANSWER_NOW, SEE_FIRST, ...(settled > 0 ? [closeSettled] : [])], header: 'Questions' })
  } catch (error) {
    return isDismissal(error) ? closed : dialogFailed($, unit, reasonOf(error))
  }
  if (settled > 0 && choice === closeSettled) return closeAllSettled($)
  // Typed words in place of a choice are read as the words after the command are.
  if (choice === ANSWER_NOW || (choice !== SEE_FIRST && SAYS_ANSWER.test(choice))) return walk($, unit)
  if (choice === SEE_FIRST || SAYS_SEE.test(choice)) return seePage($, unit, `${count} ${count === 1 ? 'question' : 'questions'} for you`)
  return closed
}

// No question open: nothing to ask when none was ever answered either; otherwise the choice to look back at the answers.
const SEE_ANSWERED = 'See what you answered'
async function answeredOnly($: EngineInterface, unit: UnitRecord): Promise<string> {
  const answered = Array.isArray(unit.questions) ? unit.questions.filter(isAnswered).length : 0
  if (answered === 0) return 'Pairing Buddy: no questions for you right now'
  let choice: string
  try {
    choice = await $.ui.ask(`No questions are open. You answered ${answered}.`, { options: [SEE_ANSWERED, 'Close'], header: 'Questions' })
  } catch {
    return 'Pairing Buddy: closed'
  }
  if (choice !== SEE_ANSWERED && !SAYS_SEE.test(choice)) return 'Pairing Buddy: closed'
  return seePage($, unit, `${answered} ${answered === 1 ? 'question' : 'questions'} you answered`, '')
}

// ui.ask rejects both when the person dismisses the dialog and when it cannot open (a deny, or no one to ask in a -p run).
// Only a dismissal is the person's Esc; anything else leaves them the page, so a dialog that never showed is not read as a no.
const DISMISSAL = /dismiss|cancel|abort|interrupt|reject|declin/i
const reasonOf = (error: unknown) => oneLine(error instanceof Error ? error.message : error).replace(/^.*?\$\.ui\.ask:\s*/, "")
const isDismissal = (error: unknown) => DISMISSAL.test(reasonOf(error))

// The line names why the dialog did not open, so a deny or a busy session is seen, not guessed.
async function dialogFailed($: EngineInterface, unit: UnitRecord, why: string): Promise<string> {
  const path = await writeQuestionsPage($, unit)
  if (path === null) return "Pairing Buddy: couldn't open the dialog or write the questions page"
  try {
    await $.process.run(['open', path])
  } catch {
    // The line still names the page, opened or not.
  }
  return `Pairing Buddy: couldn't open the dialog${why ? ` (${why})` : ''}; opened the page instead: ${path}`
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
