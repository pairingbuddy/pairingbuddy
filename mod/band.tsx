import { fitBand, SEPARATOR } from '../shared-node/glance.mjs'
import { barLines, goalGist, nextWords } from '../shared-node/end-state.mjs'
import { tracerGoal } from '../shared-node/tracer-context.mjs'
import { PHASES } from '../shared-node/labels.mjs'
import { forYouMarker } from '../shared-node/needs-you.mjs'
import { ACCENT_COLOUR, PHASE_COLOURS, STATUS_LOOKS } from './pane'
import type { Segment, Tags } from './view'
import { MOD_COMMANDS } from './commands'

const IDLE_SEPARATOR = ' · '

// The band names commands, not a button: the classic renderer has no mouse, and a band button is reached only by ctrl+x tab.
// Each command follows its label ("details: /pb"), so no word reads as an argument to type ("/pb details" did, live 2026-11-25).
const COMMANDS = MOD_COMMANDS.flatMap(({ name, hint }) => (hint ? [[hint, `/${name}`] as const] : []))
// Every form the hint takes, longest first: a narrow band drops whole commands from the right, never one cut mid-word.
export const HINTS = COMMANDS.map((_, i) => COMMANDS.slice(0, COMMANDS.length - i).map(([label, command]) => `${label}: ${command}`).join(IDLE_SEPARATOR))
export const HINT = HINTS[0]
const IDLE = 'Pairing Buddy · idle'
const ENDED = 'Pairing Buddy · last run finished'
const RULE_FALLBACK_WIDTH = 40
// The pane's [-] control sits beside the band row, so the row gets this many fewer cells than bodyColumns.
const CONTROL_WIDTH = 4

// A dim rule above the band text; columns is 0 before the first layout, so a fixed width stands in, never wider than the region.
const rule = (columns: number) => '─'.repeat(columns > 0 ? columns : RULE_FALLBACK_WIDTH)

// A hint (its separator and a trailing space) is reserved only when one is given.
export const bandColumns = (columns: number, hint: string = '') => columns - CONTROL_WIDTH - (hint ? SEPARATOR.length + hint.length + 1 : 0)

// The goal's gist for the band's first row: the whole goal when it fits beside the [-] control, else cut at the last clause
// break, else the last word, that fits (never with "…"); undefined while no run names its goal. No room known cuts nothing.
// The task leads; the tracer it belongs to follows as a short tail ("<goal> · TB12") only when the whole line fits.
export function bandGoal(goal: string | undefined, columns: number, tracer?: string) {
  if (!goal || goal === '—') return undefined
  const room = columns > 0 ? columns - CONTROL_WIDTH : 0
  return goalGist(tracerGoal(tracer, goal.trim().replace(/\s+/g, ' '), room), room)
}

const LIT = { color: ACCENT_COLOUR, bold: true }

// A lit segment as the pane draws where the run is now: its leading phase word in the phase's colour, the rest in the accent.
function litParts(text: string): { text: string; props: Record<string, unknown> }[] {
  const phase = PHASES.find((name: string) => text === name || text.startsWith(`${name} `))
  if (!phase) return [{ text, props: LIT }]
  const rest = text.slice(phase.length)
  return [{ text: phase, props: { color: PHASE_COLOURS[phase], bold: true } }, ...(rest ? [{ text: rest, props: LIT }] : [])]
}

// A segment that leads with the run's status: its head as STATUS draws it, then the rest, lit or in the state's tone. A lit
// rest keeps the space after the head in the head's Text, so its phase word stands alone.
function statusParts(segment: Segment & { state: NonNullable<Segment['state']> }): { text: string; props: Record<string, unknown> }[] {
  const look = STATUS_LOOKS[segment.state]
  // The short form leads with the mark alone.
  const head = segment.text.startsWith(look.bandHead) ? look.bandHead : look.mark
  const rest = segment.text.slice(head.length)
  if (!segment.lit) return [{ text: head, props: look.headProps }, ...(rest ? [{ text: rest, props: look.whatProps }] : [])]
  const gap = rest.length - rest.trimStart().length
  return [{ text: `${head}${rest.slice(0, gap)}`, props: look.headProps }, ...litParts(rest.slice(gap))]
}

// One segment's Texts: its status head first when it leads, else lit, else in its tone.
function segmentTexts(Text: Tags['Text'], segment: Segment) {
  const parts = segment.state ? statusParts(segment as Segment & { state: NonNullable<Segment['state']> }) : segment.lit ? litParts(segment.text) : undefined
  if (parts) return parts.map((part, i) => <Text key={`${segment.id}-${i}`} wrap="truncate-end" {...part.props}>{part.text}</Text>)
  return [<Text key={segment.id} color={segment.tone === 'dim' ? undefined : segment.tone} bold={segment.bold} dimColor={segment.tone === 'dim' ? true : undefined} wrap="truncate-end">{segment.text}</Text>]
}

// The band's one quiet line, when no step shows: its head, the words after it, and whether they are dim.
// Between steps the run is still at work: the working mark leads, then the dim line; the goal row above names the session, so
// it needs no "Pairing Buddy" label. Done leads with STATUS's done head, then the call to action, plain and not dim: the plan's
// next unit (next) when it has one left, as STATUS says it.
function quietLine({ between, ended, done, next }: { between?: string; ended?: boolean; done?: boolean; next?: string }): { head?: string; headProps?: Record<string, unknown>; words: string; dim: boolean } {
  const { working, done: finished } = STATUS_LOOKS
  if (between) return { head: `${working.bandHead} `, headProps: working.headProps, words: between, dim: true }
  if (ended && done) return { head: finished.bandHead, headProps: finished.headProps, words: `${finished.sep}${nextWords(next)}`, dim: false }
  return { words: ended ? ENDED : IDLE, dim: true }
}

// A loud state (waiting on you, or stopped by a failure) leads the band.
export const isLoud = (segment: Segment) => segment.state === 'needsYou' || segment.state === 'stopped'

// The loud state's bar: its words wrapped at words onto at most BAND_BAR_LINES rows (only beyond them cut with "…"), each
// padded to the room's edge, so the reverse colours span the band. No room known gives one row, unpadded.
const BAND_BAR_LINES = 2
export function barRows(segment: Segment, room: number): string[][] {
  return barLines(segment.text, room, BAND_BAR_LINES).map((text: string) => (room > 0 && text.length < room ? [text, ' '.repeat(room - text.length)] : [text]))
}

// A stop with its own head (the restart) has its fix right under the bar: one row, cut at a word with "…" past the room.
export const fixRow = (fix: string, room: number) => barLines(fix, room, 1)[0]

// What needs the human (shared-node/needs-you.mjs forYou) leads the band's row in every state, pane shown or not, so the
// signal is there with the pane closed: in the colour a wait takes, and in the longest form that takes at most half the row.
const FOR_YOU_PROPS = { color: 'warning', bold: true }
export const forYouLead = (need: number | undefined, room: number, capped = 0) => forYouMarker(need ?? 0, room > 0 && Number.isFinite(room) ? Math.floor(room / 2) : 0, capped) as string
const leadWidth = (lead: string) => (lead ? [...lead].length + SEPARATOR.length : 0)

// While a stage is active or a question waits, only the segments that fit; otherwise the quiet line. The commands hint follows.
// need: how many things wait on the human's answer, which the row leads with when there are any; capped: how many units
// wait while the cap on unfinished units holds new work, which the lead says when it fits.
export function Band({ Box, Text, band, goal, goalTracer, columns, running, waiting, ended, done, between, next, paneShown, need = 0, capped = 0 }: Pick<Tags, 'Box' | 'Text'> & {
  paneShown?: boolean
  need?: number
  capped?: number
  band: Segment[]
  goal?: string
  goalTracer?: string
  columns: number
  running: boolean
  waiting?: boolean
  ended?: boolean
  done?: boolean
  between?: string
  next?: string
}) {
  // The pane above says the task, the step, the time, the questions and any stop: the band repeats none of it, only the
  // commands the pane does not name.
  const lead = forYouLead(need, columns > 0 ? columns - CONTROL_WIDTH : Infinity, capped)
  const leadTexts = lead ? [<Text key="for-you" wrap="truncate-end" {...FOR_YOU_PROPS}>{lead}</Text>, <Text key="for-you-sep" wrap="truncate-end">{SEPARATOR}</Text>] : []
  if (paneShown) {
    const room = columns > 0 ? columns - CONTROL_WIDTH - leadWidth(lead) : Infinity
    const hintText = HINTS.find(form => form.length <= room) ?? ''
    return (
      <Box flexDirection="column">
      <Text key="rule" dimColor>{rule(columns)}</Text>
      <Box flexShrink={1}>{leadTexts}<Text key="quiet" dimColor wrap="truncate-end">{hintText}</Text></Box>
      </Box>
    )
  }
  // A question or a stop leads with what it needs or why, also once the alert opened the pane: the band is what a human
  // cycling sessions reads, and "opened details" told them nothing (live check, 2026-11-22).
  // A loud state takes a row of its own, a bar the band's whole width; the details and the commands go under it.
  const loud = running || waiting ? band.find(isLoud) : undefined
  const source = loud ? band.filter(segment => segment !== loud) : band
  // The hint is the lowest priority: it gives way to its short form, then to nothing, before any segment is cut.
  const rowColumns = (hint?: string) => bandColumns(columns, hint) - leadWidth(lead)
  const content = running || waiting ? fitBand(source, rowColumns()) : undefined
  const hint = content && HINTS.find(candidate => JSON.stringify(fitBand(source, rowColumns(candidate))) === JSON.stringify(content))
  const shown = content
  const quiet = quietLine({ between, ended, done, next })
  // The hint gives way first when the width is short; with no width known yet it stays.
  const room = columns > 0 ? columns - CONTROL_WIDTH - (quiet.head?.length ?? 0) - leadWidth(lead) : Infinity
  const quietText = [...HINTS.map(form => `${quiet.words}${IDLE_SEPARATOR}${form}`), quiet.words].find(text => text.length <= room) ?? quiet.words
  // The goal leads on its own row, so the step below it stays where the eye learnt to find it: two rows at most.
  // A loud state's bar takes the goal's row (the pane keeps the goal), so the band stays two rows.
  const gist = loud ? undefined : bandGoal(goal, columns, goalTracer)

  return (
    <Box flexDirection="column">
    <Text key="rule" dimColor>{rule(columns)}</Text>
    {gist && <Text key="goal" bold wrap="truncate-end">{gist}</Text>}
    {loud && barRows(loud, bandColumns(columns)).map((parts, row) => <Box key={`bar-${row}`}>{parts.map((part, i) => <Text key={`bar-${i}`} wrap="truncate-end" {...STATUS_LOOKS[loud.state!].headProps}>{part}</Text>)}</Box>)}
    {loud?.fix && <Text key="bar-fix" bold wrap="truncate-end" {...STATUS_LOOKS[loud.state!].whatProps}>{fixRow(loud.fix, bandColumns(columns))}</Text>}
    <Box flexShrink={1}>
      {leadTexts}
      {shown
        ? shown.flatMap((segment: Segment, i: number) => [
            ...(i > 0 ? [<Text key={`sep-${segment.id}`} wrap="truncate-end">{SEPARATOR}</Text>] : []),
            ...segmentTexts(Text, segment),
          ])
        : <Box>{quiet.head && <Text key="head" wrap="truncate-end" {...quiet.headProps}>{quiet.head}</Text>}<Text key="quiet" dimColor={quiet.dim || undefined} wrap="truncate-end">{quietText}</Text></Box>}
      {shown && hint && <Text key="hint" wrap="truncate-end">{`${SEPARATOR}${hint} `}</Text>}
    </Box>
    </Box>
  )
}
