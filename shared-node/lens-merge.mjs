// Ranks, caps and settles what the lenses returned. Pure, with no imports, so the bundler can inline it into a workflow
// and the stage report can run the same rules over the recorded returns.

// A finding with a rule is blocking; one without is demoted to low severity.
function tagFinding(lensName, finding, n) {
  const hasRule = String(finding.rule ?? '').trim() !== '';
  return { ...finding, id: `${lensName}-${n + 1}`, ...(hasRule ? { blocking: true } : { blocking: false, severity: 'low' }) };
}

// A lens reads at most this many subject pieces in one call; a subject in more is split over parts of the lens.
export const PIECES_PER_LENS = 4;

// The pieces each part of a lens reads, in order, every piece in exactly one part. No pieces: one part, reading the subject as given.
export function lensParts(pieces, perLens = PIECES_PER_LENS) {
  if (pieces.length === 0) return [[]];
  const parts = [];
  for (let at = 0; at < pieces.length; at += perLens) parts.push(pieces.slice(at, at + perLens));
  return parts;
}

// Part n (from 2) of a lens is named <lens>-part<n>, so its key, label and finding ids stay its own; the lens it is a part of
// is the name without that suffix, which picks its fixer and its plain name.
export const lensPartName = (name, n) => (n === 1 ? name : `${name}-part${n}`);
export const lensOfPart = (name) => String(name).replace(/-part\d+$/, '');

// The lens a finding came from: tagFinding's id rule (`<lens>-<n>`) read backwards. Keep the two together.
export function lensOfFinding(finding) {
  return finding.id.replace(/-\d+$/, '');
}

// A stage's lens config from its row in lenses.json: the one shape lensAttack is given and the report reads, so both
// apply the same lenses, refute setting and caps. stage is the stage name, which a row names bare or with the code- prefix. A row with taskTypes (the
// safety-net rows, one per task type) is picked by taskType and wires all its lenses; so does a row with wiresAll true
// (pr-draft, which has no task types). Any other row wires one lens, the first. The stages whose rows have no lens call yet get no lenses.
export function wiredLensConfig(lensMap, stage, taskType) {
  const rows = lensMap.rows.filter((candidate) => candidate.stage === stage || `code-${candidate.stage}` === stage);
  const row = rows.find((candidate) => candidate.taskTypes?.includes(taskType)) ?? rows.find((candidate) => candidate.taskTypes === undefined);
  if (row === undefined) return { lenses: [] };
  const { refute, maxRefuters, maxFindingsPerLens } = row;
  return { lenses: row.taskTypes === undefined && row.wiresAll !== true ? row.lenses.slice(0, 1) : row.lenses, refute, maxRefuters, maxFindingsPerLens };
}

// A verdict counts only for the finding it was sent for: the refuter returns the finding_id it believes it attacked, and a
// verdict naming another id is dropped, so that finding stays unrefuted. sentId is the id the workflow sent, which the
// refuter's key and label carry too. Returns the verdict, or null.
export function acceptVerdict(sentId, verdict) {
  return verdict !== null && verdict !== undefined && verdict.finding_id === sentId ? verdict : null;
}

const KIND_ORDER = ['fix-here', 'risk', 'drift'];
const SEVERITY_ORDER = ['high', 'medium', 'low'];
// A missing or unknown value sorts last. Array.prototype.sort is stable, so ties keep lens then finding order.
const rankIn = (field, order) => (finding) => {
  const at = order.indexOf(finding[field]);
  return at === -1 ? order.length : at;
};
const kindRank = rankIn('kind', KIND_ORDER);
const severityRank = rankIn('severity', SEVERITY_ORDER);
const byRank = (a, b) => kindRank(a) - kindRank(b) || severityRank(a) - severityRank(b);

const hasFindings = (result) => result !== null && result !== undefined && Array.isArray(result.findings);

// A finding whose `where` ends in a parenthesised field list, as in `draft.json (coordination, base)`, names those fields.
// It is out of scope when the lens lists every one of them in ignoreFields: no redraft of the text can clear it.
function namesOnlyIgnoredFields(lens, finding) {
  const named = /\(([^()]*)\)\s*$/.exec(String(finding.where ?? ''))?.[1].split(',').map((field) => field.trim()).filter((field) => field !== '') ?? [];
  return named.length > 0 && named.every((field) => (lens.ignoreFields ?? []).includes(field));
}

// config: { refute, maxRefuters, maxFindingsPerLens }, as in wiredLensConfig. How many top-ranked findings get a refuter;
// null when the stage does not refute.
function refuterCountOf({ refute, maxRefuters }) {
  return refute === undefined || refute === 'none' ? null : maxRefuters;
}

// returns: one { lens: { name }, result } per configured lens, in lens order. A null or missing result means that lens is uncovered.
// Each lens's findings are tagged and ranked and cut to config.maxFindingsPerLens (no cap keeps all), then all are ranked
// together. The plan splits that list: sent is what goes to a refuter (the top maxRefuters, or everything when the stage
// does not refute), pastCut is the rest, which nobody attacks.
export function rankLensReturns(returns, config) {
  const refuterCount = refuterCountOf(config);
  const perLens = returns.map(({ lens, result }) => {
    const covered = hasFindings(result) && !(lens.needsCorpus === true && Array.isArray(config.corpus) && config.corpus.length === 0);
    const inScope = covered ? result.findings.filter((finding) => !namesOnlyIgnoredFields(lens, finding)) : [];
    const ranked = inScope.map((finding, n) => tagFinding(lens.name, finding, n)).sort(byRank);
    const kept = config.maxFindingsPerLens === undefined ? ranked : ranked.slice(0, config.maxFindingsPerLens);
    return { lens: lens.name, covered, kept, dropped: ranked.length - kept.length };
  });
  const ranked = perLens.flatMap(({ kept }) => kept).sort(byRank);
  const cut = refuterCount === null ? ranked.length : refuterCount;
  return {
    refuting: refuterCount !== null,
    uncovered: perLens.filter(({ covered }) => !covered).map(({ lens }) => lens),
    trimmed: perLens.filter(({ dropped }) => dropped > 0).map(({ lens, dropped }) => ({ lens, dropped })),
    sent: ranked.slice(0, cut),
    pastCut: ranked.slice(cut),
  };
}

// A refuted finding carries the refuter's reason when it gave one, so the report can say why it was not a real problem.
const withReason = (finding, verdict) => (typeof verdict?.reason === 'string' ? { ...finding, reason: verdict.reason } : finding);

// verdicts: the verdicts acceptVerdict let through, one per finding at most. They count only when the plan refutes. A sent
// finding with a "refuted" verdict moves from survivors to refuted; a sent finding with no verdict is unrefuted, like every
// finding past the cut, and unrefuted findings never block.
// stopReason, attempts and lessons are neutral: lensAttack sets stopReason, and later tasks fill the rest.
export function settleLensRound({ refuting, uncovered, sent, pastCut }, verdicts = []) {
  const byId = new Map(refuting ? verdicts.map((verdict) => [verdict.finding_id, verdict]) : []);
  const answered = refuting ? sent.filter(({ id }) => byId.has(id)) : sent;
  const unanswered = refuting ? sent.filter(({ id }) => !byId.has(id)) : [];
  const isRefuted = ({ id }) => byId.get(id)?.verdict === 'refuted';
  return {
    uncovered,
    refuted: answered.filter(isRefuted).map((finding) => withReason(finding, byId.get(finding.id))),
    unrefuted: [...unanswered, ...pastCut].map((finding) => ({ ...finding, blocking: false })),
    attempts: 0,
    lessons: [],
    stopReason: null,
    survivors: answered.filter((finding) => !isRefuted(finding)),
  };
}

// What became of each finding of a settled round, in plain words. A refuted finding was not a real problem; a survivor
// whose lens a kept fix answered was fixed (a fix group is one lens's survivors); every other finding was left as is,
// since the fix loop is only given survivors. keptLenses: the lenses whose fix group a kept fix answered. The gate's
// open-doubt check and the stage's return to the session both read this one rule.
export function findingOutcomes({ survivors = [], refuted = [], unrefuted = [] }, keptLenses = []) {
  const kept = new Set(keptLenses);
  // The title is the gist a lens gives with each new finding; older returns carry none, so it is left out then.
  const outcomeOf = ({ id, title, claim, where }, outcome) => ({ id, ...(typeof title === 'string' ? { title } : {}), claim, where, outcome });
  return [
    ...survivors.map((finding) => outcomeOf(finding, kept.has(lensOfFinding(finding)) ? 'fixed' : 'left as is')),
    ...refuted.map((finding) => outcomeOf(finding, 'not a real problem')),
    ...unrefuted.map((finding) => outcomeOf(finding, 'left as is')),
  ];
}

// The report's one call: rank, then settle over the verdicts the tap recorded.
export function mergeLensReturns(returns, config, verdicts = []) {
  return settleLensRound(rankLensReturns(returns, config), verdicts);
}
