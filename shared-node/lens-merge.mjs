// Ranks, caps and settles what the lenses returned. Pure, with no imports, so the bundler can inline it into a workflow
// and the stage report can run the same rules over the recorded returns.

// Words that say a change can lose the human's work or data: a force delete or overwrite, a discarded commit or file, a
// safety guard that fails open.
const HELD = String.raw`(?:\S+\s+){0,5}?(?:work|data|commits?|changes?|edits?|files?|notes?|branch(?:es)?|worktrees?|runs?|records?|history)\b`;
const LOSES_WORK = [
  /\bbranch\s+-D\b/i, /\breset\s+--hard\b/i, /\brm\s+-r?f/i, /\bclean\s+-[a-z]*f/i, /--force\b/i, /\bforce[- ]?(?:delete|push|remove|overwrite)s?\b/i,
  /\bfails?\s+open\b/i,
  new RegExp(String.raw`\b(?:discard|overwrit|lose|loses|lost|wipe|erase|clobber)\w*\s+${HELD}`, 'i'),
  /\b(?:work|data|commits?|changes?|edits?|files?)\s+(?:is|are|get|gets)?\s*(?:lost|gone)\b/i,
  /\b(?:deletes?|removes?)\b[^.]*\b(?:unmerged|unpushed|uncommitted|untracked)\b/i,
  /\b(?:deletes?|removes?)\s+the\s+human'?s\b/i,
];

// True when a finding says the change can lose the human's work or data: the lens said so (loses_work), or its words do.
export function losesWork(finding) {
  if (finding?.loses_work === true || finding?.losesWork === true) return true;
  const text = `${finding?.title ?? ''} ${finding?.claim ?? ''}`;
  return LOSES_WORK.some((words) => words.test(text));
}

// A finding with a rule is blocking; one without is demoted to low severity. A finding that the change can lose the
// human's work or data (guarantee 4 at its sharpest) blocks whatever its rule and severity, as high, so a cap or a
// refuter cut never drops it before the human sees it.
function tagFinding(lensName, finding, n) {
  const id = `${lensName}-${n + 1}`;
  if (losesWork(finding)) return { ...finding, id, blocking: true, severity: 'high', losesWork: true };
  const hasRule = String(finding.rule ?? '').trim() !== '';
  return { ...finding, id, ...(hasRule ? { blocking: true } : { blocking: false, severity: 'low' }) };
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

// The pieces of a part its reader did not list in pieces_read; all of them when the reader returned nothing.
const unreadOf = (part, result) => part.pieces.filter((piece) => !(Array.isArray(result?.pieces_read) && result.pieces_read.includes(piece)));

// The first parts of each reader (names), every piece in one part of each: { reader, name, pieces }.
export const firstPieceParts = (readers, pieces) =>
  readers.flatMap((reader) => lensParts(Array.isArray(pieces) ? pieces : []).map((own, i) => ({ reader, name: lensPartName(reader, i + 1), pieces: own })));

// One retry per first part that left pieces unread, on only those, numbered after the reader's first parts:
// { reader, name, pieces, rerunOf }. resultOf(name) is that part's return, or null when it gave none.
export function retryPieceParts(firstParts, resultOf) {
  const next = new Map();
  for (const { reader } of firstParts) next.set(reader, (next.get(reader) ?? 1) + 1);
  return firstParts.flatMap((part) => {
    const unread = unreadOf(part, resultOf(part.name));
    if (unread.length === 0) return [];
    const n = next.get(part.reader);
    next.set(part.reader, n + 1);
    return [{ reader: part.reader, name: lensPartName(part.reader, n), pieces: unread, rerunOf: part.name }];
  });
}

// The coverage record of a review of a subject in pieces: the one source every surface (the workflow's review, the stage
// report, the pane, the HTML report) shows coverage from, rebuilt from the readers' own pieces_read, never from what a
// reader said in not_checked. parts: every part read, retries last. readers: each reader's pieces still unread after its
// retry. answered: the parts whose not_checked the record replaces (a part that got a retry, and a retry that still left
// pieces unread, which its line names). healed: the first parts whose retry read every piece they skipped. lines: one
// not-covered line per retry that still left pieces unread.
export function pieceCoverage({ readers, pieces, resultOf }) {
  const first = firstPieceParts(readers, pieces);
  const retries = retryPieceParts(first, resultOf);
  const left = retries.map((part) => ({ part, unread: unreadOf(part, resultOf(part.name)) })).filter(({ unread }) => unread.length > 0);
  return {
    parts: [...first, ...retries],
    readers: readers.map((name) => ({ name, unread: left.filter(({ part }) => part.reader === name).flatMap(({ unread }) => unread) })),
    answered: [...retries.map(({ rerunOf }) => rerunOf), ...left.map(({ part }) => part.name)],
    healed: retries.filter((part) => !left.some((one) => one.part === part)).map(({ rerunOf }) => rerunOf),
    lines: left.map(({ part, unread }) => `the ${part.reader} lens did not read ${unread.join(', ')}, even when asked again`),
  };
}

// The stages whose lens round reads the subject in pieces: their workflow passes pb snapshot's pieces to the lens attack,
// which covers every piece (coverPieces). Every other review reads its subject as one, never split, so pb records no
// pieces for it and no surface counts parts of its lenses: a piece pb cut and no reader was given is never "uncovered".
// pr-draft is not one: its lenses check the body (a few hundred words) against the diff and the unit's summary, reading only
// the pieces a claim needs, so each lens is one part whatever the unit's length (live, unit 002: 26 parts, 210 agents).
export const PIECE_STAGES = ['code-safety-net'];
export const readsPieces = (stage) => PIECE_STAGES.includes(stage);

// The pieces a stage's review is split over: all of them in a piece stage, none (one part per lens) in any other.
export const piecesOfReview = (stage, pieces) => (readsPieces(stage) && Array.isArray(pieces) ? pieces : []);

// The pieces of the subject a stage attempt reviewed, as pb snapshot recorded them in the ledger (the last snapshot of
// that attempt); none when it recorded none (one piece or less is recorded too, and reads as one part per reader), and
// none for a stage whose review does not read pieces, whatever an older pb recorded for it.
export function subjectPiecesAt(ledger, { name, attempt }) {
  if (!readsPieces(name)) return [];
  const record = (Array.isArray(ledger?.subjects) ? ledger.subjects : []).findLast((one) => one?.stage === name && one?.attempt === attempt);
  return Array.isArray(record?.pieces) ? record.pieces : [];
}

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
  const { refute, maxFindingsPerLens } = row;
  return { lenses: row.taskTypes === undefined && row.wiresAll !== true ? row.lenses.slice(0, 1) : row.lenses, refute, maxFindingsPerLens };
}

// What makes two findings one: the same place and the same claim, whichever lens or part said them. A place is a file and
// its lines ("cart.py:11", "pr-body.md lines 5-7", ".pairingbuddy/run/pr-body.md:5-7 (Impact)" are told the same way).
// Two places are one when they name the same file and their lines overlap, or when one of them names the file alone and
// the other its lines: a lens that judges the task as a whole (the done conditions) names the file, and a lens that reads
// the code names the line, of the one claim (live: the code lens's fix answered it, and the done conditions' saying of
// it, left as is, became an edge gap the send-back rebuilt). Lines next to each other are two places: two short claims a
// line apart ("Totals ignore quantity", "Totals ignore discounts") share half their words and are two things. Two
// findings that both name the file alone share no place, and a finding that names no file is never merged. Two claims are the same when at least SAME_CLAIM_OVERLAP of their words (the gist: the title,
// else the claim's first sentence) are shared.
export const SAME_CLAIM_OVERLAP = 0.5;
const COMMON_WORDS = new Set(['the', 'and', 'for', 'this', 'that', 'with', 'are', 'was', 'its', 'but', 'from', 'only', 'into', 'than', 'has', 'have', 'not']);
const plainText = (text) => String(text ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const FILE_LIKE = /^[\w@.~+-][\w@.~+/-]*\.\w+$/;
// Where a finding points: { file, from, to }, the lines null when it names the file alone; null when it names no file.
export function placeOfFinding(finding) {
  const where = plainText(finding.where)
    .replace(/\s*\([^()]*\)$/, '')
    .replace(/,?\s+lines?\s+(\d+(?:-\d+)?)$/, ':$1')
    .replace(/^(?:\.\/)?(?:\.pairingbuddy\/run\/)?/, '');
  const match = /^(\S+?)(?::(\d+)(?:-(\d+))?)?$/.exec(where);
  if (match === null || !FILE_LIKE.test(match[1])) return null;
  const from = match[2] === undefined ? null : Number(match[2]);
  return { file: match[1], from, to: match[3] === undefined ? from : Math.max(from, Number(match[3])) };
}
// A follow-up's scope is the files its carried findings name (Gap 15): a finding is in it when it points at one of them,
// or names no file (pb cannot tell, so it is not set aside).
export function inFollowUpScope(finding, files) {
  const place = placeOfFinding(finding);
  return place === null || (Array.isArray(files) ? files : []).some((file) => plainText(file) === place.file);
}
const linesOverlap = (a, b) => a.from <= b.to && b.from <= a.to;
const samePlace = (a, b) => a.file === b.file && ((a.from === null) !== (b.from === null) || (a.from !== null && linesOverlap(a, b)));
const gistOfFinding = ({ title, claim }) => (typeof title === 'string' && title.trim() !== '' ? title : String(claim ?? '').split(/(?<=[.!?])\s/)[0]);
// The words a claim is told by: lower case, past the short and the common ones. The edge gaps read them too.
export const claimWords = (text) => new Set(plainText(text).split(/[^a-z0-9]+/).filter((word) => word.length > 2 && !COMMON_WORDS.has(word)));
const wordsOf = (finding) => claimWords(gistOfFinding(finding));
// Whether two sets of claimWords say one thing.
export function sameClaim(a, b) {
  if (a.size === 0 || b.size === 0) return a.size === b.size;
  const shared = [...a].filter((word) => b.has(word)).length;
  return shared / (a.size + b.size - shared) >= SAME_CLAIM_OVERLAP;
}

// The findings that are one finding, as groups in the order each was first said: the first of a group is the one kept.
export function sameFindingGroups(findings) {
  const groups = [];
  for (const finding of findings) {
    const place = placeOfFinding(finding);
    const words = wordsOf(finding);
    const group = place === null ? undefined : groups.find((one) => one.place !== null && samePlace(one.place, place) && sameClaim(one.words, words));
    if (group === undefined) groups.push({ place, words, members: [finding] });
    else group.members.push(finding);
  }
  return groups.map(({ members }) => members);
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
const lossRank = (finding) => (finding.losesWork === true ? 0 : 1);
const byRank = (a, b) => lossRank(a) - lossRank(b) || kindRank(a) - kindRank(b) || severityRank(a) - severityRank(b);

const hasFindings = (result) => result !== null && result !== undefined && Array.isArray(result.findings);

// A finding whose `where` ends in a parenthesised field list, as in `draft.json (coordination, base)`, names those fields.
// It is out of scope when the lens lists every one of them in ignoreFields: no redraft of the text can clear it.
function namesOnlyIgnoredFields(lens, finding) {
  const named = /\(([^()]*)\)\s*$/.exec(String(finding.where ?? ''))?.[1].split(',').map((field) => field.trim()).filter((field) => field !== '') ?? [];
  return named.length > 0 && named.every((field) => (lens.ignoreFields ?? []).includes(field));
}

// config: { refute, maxFindingsPerLens }, as in wiredLensConfig. Whether the stage refutes at all.
const refutesOf = ({ refute }) => refute !== undefined && refute !== 'none';

// returns: one { lens: { name }, result } per configured lens, in lens order. A null or missing result means that lens is uncovered, and so does one that said it
// could not review (could_not_review), which unreviewed names too: G:task-end reads it as a task not reviewed.
// Each lens's findings are tagged and ranked and cut to config.maxFindingsPerLens (no cap keeps all), then all are ranked
// together, and the fix takes them all: no count of refuters cuts one (the one stall rule). Only a high finding is worth a
// refuter, as it blocks and a wrong one costs a fix: sent goes to a refuter, and standing (every other finding) stands as said.
export function rankLensReturns(returns, config) {
  const refuting = refutesOf(config);
  const perLens = returns.map(({ lens, result }) => {
    // A lens that said it could not see its subject checked nothing: its findings are guesses, and it is no pass.
    const unreviewed = result?.could_not_review === true;
    const covered = hasFindings(result) && !unreviewed && !(lens.needsCorpus === true && Array.isArray(config.corpus) && config.corpus.length === 0);
    const inScope = covered ? result.findings.filter((finding) => !namesOnlyIgnoredFields(lens, finding)) : [];
    const ranked = inScope.map((finding, n) => tagFinding(lens.name, finding, n)).sort(byRank);
    const kept = config.maxFindingsPerLens === undefined ? ranked : ranked.slice(0, config.maxFindingsPerLens);
    return { lens: lens.name, covered, unreviewed, kept, dropped: ranked.length - kept.length };
  });
  // The same finding said by several lenses or parts goes on once, as its highest ranked saying: one refuter, one fix,
  // one line at the gate. duplicates names each saying left out and the one it is a duplicate of.
  const groups = sameFindingGroups(perLens.flatMap(({ kept }) => kept).sort(byRank));
  const ranked = groups.map(([first]) => first);
  const duplicates = groups.flatMap(([first, ...rest]) => rest.map(({ id }) => ({ id, of: first.id })));
  const isHigh = ({ severity }) => !refuting || severity === 'high';
  return {
    refuting,
    uncovered: perLens.filter(({ covered }) => !covered).map(({ lens }) => lens),
    unreviewed: perLens.filter(({ unreviewed }) => unreviewed).map(({ lens }) => lens),
    trimmed: perLens.filter(({ dropped }) => dropped > 0).map(({ lens, dropped }) => ({ lens, dropped })),
    duplicates,
    sent: ranked.filter(isHigh),
    standing: ranked.filter((finding) => !isHigh(finding)),
  };
}

// A refuted finding carries the refuter's reason when it gave one, so the report can say why it was not a real problem.
const withReason = (finding, verdict) => (typeof verdict?.reason === 'string' ? { ...finding, reason: verdict.reason } : finding);

// verdicts: the verdicts acceptVerdict let through, one per finding at most. They count only when the plan refutes. A sent
// finding with a "refuted" verdict moves from survivors to refuted; a sent finding with no verdict is unrefuted, and
// unrefuted findings never block. A standing finding (not high) survives as said.
// stopReason, attempts and lessons are neutral: lensAttack sets stopReason, and later tasks fill the rest.
export function settleLensRound({ refuting, uncovered, unreviewed = [], sent, standing = [] }, verdicts = []) {
  const byId = new Map(refuting ? verdicts.map((verdict) => [verdict.finding_id, verdict]) : []);
  const answered = refuting ? sent.filter(({ id }) => byId.has(id)) : sent;
  const unanswered = refuting ? sent.filter(({ id }) => !byId.has(id)) : [];
  const isRefuted = ({ id }) => byId.get(id)?.verdict === 'refuted';
  return {
    uncovered,
    unreviewed,
    refuted: answered.filter(isRefuted).map((finding) => withReason(finding, byId.get(finding.id))),
    unrefuted: unanswered.map((finding) => ({ ...finding, blocking: false })),
    attempts: 0,
    lessons: [],
    stopReason: null,
    survivors: [...answered.filter((finding) => !isRefuted(finding)), ...standing],
  };
}

// What became of each finding of a settled round, in plain words. A refuted finding was not a real problem; a survivor
// whose lens the kept fix answered was fixed; every other finding was left as is, since the fix is only given survivors.
// keptLenses: the lenses the kept fix answered (all of the fix's, or all but a missed finding's). The gate's open-doubt
// check and the stage's return to the session both read this one rule.
export function findingOutcomes({ survivors = [], refuted = [], unrefuted = [] }, keptLenses = []) {
  // A lens read in parts is still one lens, so a kept fix answers every part of it.
  const kept = new Set([...keptLenses].map(lensOfPart));
  // The title is the gist a lens gives with each new finding; older returns carry none, so it is left out then.
  const outcomeOf = ({ id, title, claim, where }, outcome) => ({ id, ...(typeof title === 'string' ? { title } : {}), claim, where, outcome });
  return [
    ...survivors.map((finding) => outcomeOf(finding, kept.has(lensOfPart(lensOfFinding(finding))) ? 'fixed' : 'left as is')),
    ...refuted.map((finding) => outcomeOf(finding, 'not a real problem')),
    ...unrefuted.map((finding) => outcomeOf(finding, 'left as is')),
  ];
}

// The report's one call: rank, then settle over the verdicts the tap recorded.
export function mergeLensReturns(returns, config, verdicts = []) {
  return settleLensRound(rankLensReturns(returns, config), verdicts);
}
