// The one way a review reads a subject in pieces. Every review that takes pieces (the lens attack, the build's light
// review) goes through here, so each gets the same split, the same one retry and the same not-covered lines.
// firstPieceParts, retryPieceParts, pieceCoverage and lensPartName come from shared-node/lens-merge.mjs, inlined by the
// stage: the stage report, the pane and the HTML report rebuild the same coverage record from the recorded returns.

const PIECES_RULE = 'The subject is cut into pieces, listed in its pieces field. Read every one of those files whole with Read, and list in pieces_read each piece you read whole. A piece you did not read is read again by another reviewer.';

// The rule a reader of pieces is given, as prompt lines: none when the part has no pieces.
const piecesRule = (part) => (part.pieces.length === 0 ? [] : [PIECES_RULE]);

// The subject a part reads: as given when it has no pieces, else the subject with only that part's pieces.
const subjectOfPart = (subject, part) => (part.pieces.length === 0 ? subject : { ...(typeof subject === 'object' && subject !== null ? subject : { subject }), pieces: part.pieces });

// readers: each { name, ... }, a lens or the light review. callPart(part) spawns one reader for part { base, lens, pieces },
// where lens is the reader under its part's name. Every piece goes to one part of each reader; no pieces is one part per
// reader. A part that left pieces unread is run once more, as the reader's next part, on only those pieces.
// Returns the parts and their results in order, and the coverage record (pieceCoverage): the part names whose own words
// the record answers, the part names a retry made whole, and a not-covered line for each piece nobody read.
async function coverPieces({ readers, pieces, callPart, kind = 'lens' }) {
  const all = Array.isArray(pieces) ? pieces : [];
  const byName = new Map(readers.map((base) => [base.name, base]));
  const asPart = (plain) => ({ base: byName.get(plain.reader), lens: { ...byName.get(plain.reader), name: plain.name }, pieces: plain.pieces, ...(plain.rerunOf === undefined ? {} : { rerunOf: plain.rerunOf }) });
  const results = new Map();
  const resultOf = (name) => results.get(name) ?? null;
  const firstParts = firstPieceParts([...byName.keys()], all).map(asPart);
  (await Promise.all(firstParts.map(callPart))).forEach((result, i) => results.set(firstParts[i].lens.name, result));
  const retries = retryPieceParts(firstParts.map(({ base, lens, pieces: own }) => ({ reader: base.name, name: lens.name, pieces: own })), resultOf).map(asPart);
  retries.forEach((part) => log(`${kind} ${part.rerunOf} left ${part.pieces.length} piece(s) unread: ${part.lens.name} reads them`));
  (await Promise.all(retries.map(callPart))).forEach((result, i) => results.set(retries[i].lens.name, result));
  const coverage = pieceCoverage({ readers: [...byName.keys()], pieces: all, resultOf, kind });
  const parts = [...firstParts, ...retries];
  return {
    parts,
    results: parts.map((part) => resultOf(part.lens.name)),
    answered: new Set(coverage.answered),
    healed: new Set(coverage.healed),
    unreadLines: coverage.lines,
  };
}
