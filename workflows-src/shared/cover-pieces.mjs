// The one way a review reads a subject in pieces. Every review that takes pieces (the lens attack, the build's light
// review) goes through here, so each gets the same split, the same one retry and the same not-covered lines.
// lensParts and lensPartName come from shared-node/lens-merge.mjs, inlined by the stage.

const PIECES_RULE = 'The subject is cut into pieces, listed in its pieces field. Read every one of those files whole with Read, and list in pieces_read each piece you read whole. A piece you did not read is read again by another reviewer.';

// The rule a reader of pieces is given, as prompt lines: none when the part has no pieces.
const piecesRule = (part) => (part.pieces.length === 0 ? [] : [PIECES_RULE]);

// The subject a part reads: as given when it has no pieces, else the subject with only that part's pieces.
const subjectOfPart = (subject, part) => (part.pieces.length === 0 ? subject : { ...(typeof subject === 'object' && subject !== null ? subject : { subject }), pieces: part.pieces });

// readers: each { name, ... }, a lens or the light review. callPart(part) spawns one reader for part { base, lens, pieces },
// where lens is the reader under its part's name. Every piece goes to one part of each reader; no pieces is one part per
// reader. A part that left pieces unread is run once more, as the reader's next part, on only those pieces.
// Returns the parts and their results in order, the first parts a retry answered, the part names the retry made whole,
// and a not-covered line for each reader that left pieces unread even when asked again.
async function coverPieces({ readers, pieces, callPart, kind = 'lens' }) {
  const all = Array.isArray(pieces) ? pieces : [];
  const firstParts = readers.flatMap((base) => lensParts(all).map((own, i) => ({ base, lens: { ...base, name: lensPartName(base.name, i + 1) }, pieces: own })));
  const firstResults = await Promise.all(firstParts.map(callPart));
  const unreadOf = (part, result) => part.pieces.filter((piece) => !(Array.isArray(result?.pieces_read) && result.pieces_read.includes(piece)));
  const nextNumber = new Map(readers.map((base) => [base, firstParts.filter((part) => part.base === base).length + 1]));
  const retries = firstParts.flatMap((part, i) => {
    const unread = unreadOf(part, firstResults[i]);
    if (unread.length === 0) return [];
    const n = nextNumber.get(part.base);
    nextNumber.set(part.base, n + 1);
    return [{ base: part.base, lens: { ...part.base, name: lensPartName(part.base.name, n) }, pieces: unread, rerunOf: part }];
  });
  retries.forEach((part) => log(`${kind} ${part.rerunOf.lens.name} left ${part.pieces.length} piece(s) unread: ${part.lens.name} reads them`));
  const retryResults = await Promise.all(retries.map(callPart));
  const readWhole = (part, i) => unreadOf(part, retryResults[i]).length === 0 && retryResults[i] !== null && retryResults[i] !== undefined;
  const unreadLines = retries
    .map((part, i) => ({ part, unread: unreadOf(part, retryResults[i]) }))
    .filter(({ unread }) => unread.length > 0)
    .map(({ part, unread }) => `the ${part.base.name} ${kind} did not read ${unread.join(', ')}, even when asked again`);
  return {
    parts: [...firstParts, ...retries],
    results: [...firstResults, ...retryResults],
    answered: new Set(retries.map((part) => part.rerunOf)),
    healed: new Set(retries.filter(readWhole).map((part) => part.rerunOf.lens.name)),
    unreadLines,
  };
}
