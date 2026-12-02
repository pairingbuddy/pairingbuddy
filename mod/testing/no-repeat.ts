// One fact, one place: the parts a pane line says, and the first fact two of the pane's rows both say.

// The parts a line is made of: its " · " and " | " separated pieces, long enough to be a fact rather than a word.
export const facts = (text: string) => text.split(/ · | \| |\s{2,}/).map(part => part.trim()).filter(part => part.length >= 8)

// A row's facts are phrases: a one-word part (a finding's "checking", a test's "covered") marks each item of a list.
const phrases = (text: string) => facts(text).filter(part => part.includes(' '))

// A row's facts, its label and its mark left out.
const rowFacts = (line: string) => phrases(line.trim().replace(/^[A-Z]{2,}\s+/, '').replace(/^[▸✓○●✗–]\s*/u, ''))

// The first fact said on two rows, with both rows; undefined when each fact is said once. A fact of three words or more
// counts as said again when another row's part holds it (a test's name inside "writing a failing test for <name>").
export function repeatedFact(lines: string[]): { fact: string; rows: [string, string] } | undefined {
  const rows = lines.map(line => ({ line, said: rowFacts(line) }))
  for (const [i, row] of rows.entries()) {
    for (const fact of row.said) {
      const long = fact.split(' ').length >= 3
      const other = rows.find((candidate, j) => j !== i && candidate.line !== row.line && candidate.said.some(part => part === fact || (long && part.includes(fact))))
      if (other) return { fact, rows: [row.line, other.line] }
    }
  }
  return undefined
}
