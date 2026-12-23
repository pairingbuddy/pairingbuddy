import type { EngineInterface } from 'claude-code'
import { ASK_OPTIONS_MAX, boundedHeader, boundedLabel, boundedText } from '../shared-node/bounded-ask.mjs'

// Every dialog the mod opens goes through ask(), bounded by the builder of every ask (shared-node/bounded-ask.mjs), its
// full text on the questions page.
const IN_FULL = '/pb-questions see all'

const oneLine = (text: unknown) => String(text ?? '').replace(/\s+/g, ' ').trim()

// ui.ask rejects both when the person dismisses the dialog and when it cannot open. Only a dismissal is the person's Esc.
const DISMISSAL = /dismiss|cancel|abort|interrupt|reject|declin/i

export type Asked = { ok: true; reply: string } | { ok: false; dismissed: boolean; why: string }

// Asks text, then tail (the mod's own short line on how to answer), kept whole after the cut. A chosen label comes back as
// the choice in full.
export async function ask($: EngineInterface, text: string, options: readonly string[], header: string, tail = ''): Promise<Asked> {
  const choices = options.slice(0, ASK_OPTIONS_MAX)
  const labels: string[] = choices.map(choice => boundedLabel(choice))
  try {
    const reply = await $.ui.ask(boundedText(text, { tail, page: IN_FULL }), { options: labels, header: boundedHeader(header) })
    const at = labels.indexOf(reply)
    return { ok: true, reply: at === -1 ? reply : choices[at] }
  } catch (error) {
    const why = oneLine(error instanceof Error ? error.message : error).replace(/^.*?\$\.ui\.ask:\s*/, '')
    return { ok: false, dismissed: DISMISSAL.test(why), why }
  }
}

// What failed, in one line, for a dialog that did not open.
export const askFailed = (why: string) => `Pairing Buddy: couldn't open the dialog${why ? ` (${why})` : ''}`
