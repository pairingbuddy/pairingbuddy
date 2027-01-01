// The code defects the pull request drafter reports (draft-pull-request-result.schema.json defects: file, line, what, why),
// as the findings pb's fix path takes. The drafter reads the unit's whole diff, so it may see a defect the reviews missed;
// it says so in this structured field, never in prose pb would have to parse. Each defect is a high finding of the
// drafter lens: the pr-draft stage sends it to a refuter (lens-merge.mjs settleLensRound settles the verdicts), and what
// stands holds G:publish and is weighed by the rework limits (rework-limits.mjs publishDefectDecision). Pure, with no
// imports, so the bundler can inline it into the pr-draft workflow.

// The lens a defect's finding id names: `drafter-<n>`, the same id rule a lens finding follows, so a refuter's key carries it.
export const DEFECT_LENS = 'drafter';

const text = (value) => (typeof value === 'string' ? value.trim() : '');

// The drafter's defects as findings, in the order it gave them; a defect with no file, what or why is no finding.
export function defectFindings(defects) {
  if (!Array.isArray(defects)) return [];
  return defects
    .filter((defect) => text(defect?.file) !== '' && text(defect?.what) !== '' && text(defect?.why) !== '')
    .map((defect, i) => ({
      id: `${DEFECT_LENS}-${i + 1}`,
      title: text(defect.what),
      claim: `${text(defect.what)}. Why: ${text(defect.why)}`,
      where: Number.isInteger(defect.line) && defect.line > 0 ? `${text(defect.file)}:${defect.line}` : text(defect.file),
      rule: 'a code defect the pull request drafter found in the unit diff',
      severity: 'high',
      kind: 'fix-here',
    }));
}

const gistOf = ({ title, where }) => (where ? `${title} (${where})` : title);
const counted = (n) => (n === 1 ? 'a likely defect' : `${n} likely defects`);

// The question the defects are set aside as, on the unit: what G:publish shows and the rework task's title is made from.
export const defectsAmbiguity = (findings) => `The pull request drafter found ${counted(findings.length)} in the code: ${findings.map(gistOf).join('; ')}. Should they be reworked?`;

// The answer that reworks them: each defect with where it is and why, so the rework task carries all of it.
export const defectReworkAnswer = (findings) => `Rework: fix ${findings.length === 1 ? 'this defect' : 'these defects'} the pull request drafter found, each with a test: ${findings.map(({ claim, where }) => [where, claim].filter(Boolean).join(': ')).join('; ')}`;

// ---------- the body's list for review ----------
// Past the rework limits the likely defects are left for the human's review, and the draft's body must list them. pb
// writes that list itself, as a section of its own at the end of the body, so no draft is written again only to add it
// (live: each such redraft named a new set of likely defects, and the loop never ended). pr-fit.mjs never trims it.

export const DEFECTS_HEADING = '## Likely defects left for review';

// The body without pb's section: from its heading to the next heading of level 1 or 2, or the end.
function withoutSection(body) {
  const lines = String(body).split('\n');
  const at = lines.findIndex((line) => line.trim() === DEFECTS_HEADING);
  if (at === -1) return String(body);
  const next = lines.findIndex((line, i) => i > at && /^#{1,2}\s/.test(line));
  return [...lines.slice(0, at), ...(next === -1 ? [] : lines.slice(next))].join('\n');
}

// The body with each defect ({ gist }) one line of pb's section, the section replaced when it is there already. A defect
// whose gist the drafter's own text names already is not listed again; with none left to list the body is as it was.
export function withDefectsForReview(body, defects) {
  const rest = withoutSection(body);
  const listed = [];
  for (const { gist } of Array.isArray(defects) ? defects : []) {
    const line = text(gist);
    if (line !== '' && !rest.includes(line) && !listed.includes(line)) listed.push(line);
  }
  if (listed.length === 0) return rest === String(body) ? String(body) : `${rest.trimEnd()}\n`;
  return `${rest.trimEnd()}\n\n${DEFECTS_HEADING}\n\n${listed.map((line) => `- ${line}`).join('\n')}\n`;
}

// Whether a heading line is pb's own section, which the trim never cuts.
export const isDefectsHeading = (line) => String(line).trim() === DEFECTS_HEADING;
