import type { EngineInterface } from 'claude-code'

// Every dialog the mod opens goes through ask(), one rule for all: the question and each choice are cut to a fixed length
// with an ellipsis, the full text on the questions page (/pb-questions see all); at most four choices, a header of 12
// characters (claude-code.d.ts AskOptions). Live, 2026-12-21: a parked publish ask carrying the PR summary, the drafter
// note and every earlier answer ran to thousands of characters, its dialog never showed, and the refusal read as Stop.
export const ASK_TEXT_MAX = 1200
export const ASK_LABEL_MAX = 60
const HEADER_MAX = 12
const OPTIONS_MAX = 4
const IN_FULL = ' (in full: /pb-questions see all)'

const oneLine = (text: unknown) => String(text ?? '').replace(/\s+/g, ' ').trim()
const cut = (text: string, max: number, more = '') => (text.length <= max ? text : `${text.slice(0, max - 1 - more.length).trimEnd()}…${more}`)

// ui.ask rejects both when the person dismisses the dialog and when it cannot open. Only a dismissal is the person's Esc.
const DISMISSAL = /dismiss|cancel|abort|interrupt|reject|declin/i

export type Asked = { ok: true; reply: string } | { ok: false; dismissed: boolean; why: string }

// Asks text, then tail (the mod's own short line on how to answer), kept whole after the cut. A chosen label comes back as
// the choice in full.
export async function ask($: EngineInterface, text: string, options: readonly string[], header: string, tail = ''): Promise<Asked> {
  const choices = options.slice(0, OPTIONS_MAX)
  const labels = choices.map(choice => cut(choice, ASK_LABEL_MAX))
  try {
    const reply = await $.ui.ask(`${cut(text, ASK_TEXT_MAX - tail.length, IN_FULL)}${tail}`, { options: labels, header: header.slice(0, HEADER_MAX) })
    const at = labels.indexOf(reply)
    return { ok: true, reply: at === -1 ? reply : choices[at] }
  } catch (error) {
    const why = oneLine(error instanceof Error ? error.message : error).replace(/^.*?\$\.ui\.ask:\s*/, '')
    return { ok: false, dismissed: DISMISSAL.test(why), why }
  }
}

// What failed, in one line, for a dialog that did not open.
export const askFailed = (why: string) => `Pairing Buddy: couldn't open the dialog${why ? ` (${why})` : ''}`
