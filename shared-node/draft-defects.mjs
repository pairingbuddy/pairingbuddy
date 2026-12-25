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

const gistOf = ({ title, where }) => `${title} (${where})`;
const counted = (n) => (n === 1 ? 'a likely defect' : `${n} likely defects`);

// The question the defects are set aside as, on the unit: what G:publish shows and the rework task's title is made from.
export const defectsAmbiguity = (findings) => `The pull request drafter found ${counted(findings.length)} in the code: ${findings.map(gistOf).join('; ')}. Should they be reworked?`;

// The answer that reworks them: each defect with where it is and why, so the rework task carries all of it.
export const defectReworkAnswer = (findings) => `Rework: fix ${findings.length === 1 ? 'this defect' : 'these defects'} the pull request drafter found, each with a test: ${findings.map(({ claim, where }) => `${where}: ${claim}`).join('; ')}`;
