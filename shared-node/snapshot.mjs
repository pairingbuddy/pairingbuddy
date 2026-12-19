// Pure parts of pb snapshot.
// Every git call reads raw names and plain text: no quoting of non-ASCII names, no external diff driver or textconv, and
// the C locale, so the same commit gives the same bytes on any machine.
export const GIT_ENV = { LC_ALL: "C" };
const GIT_RAW = ["-c", "core.quotepath=off"];
export const subjectDiffArgv = (baseSha) => [...GIT_RAW, "diff", "--no-color", "--no-ext-diff", "--no-textconv", `${baseSha}..HEAD`];
export const subjectStatArgv = (baseSha) => [...GIT_RAW, "diff", "--stat=120", "--no-color", "--no-ext-diff", "--no-textconv", `${baseSha}..HEAD`];
export const SUBJECT_DIFF_FILE = "subject.diff";
export const CHANGED_FILE = "changed.json";
export const CORPUS_FILE = "corpus.json";
export const changedArgv = (baseSha) => [...GIT_RAW, "diff", "--name-status", "-z", "--no-ext-diff", "--no-textconv", "--no-renames", `${baseSha}..HEAD`];

// Code point order, the same on every machine. The default sort compares UTF-16 units, which puts a character outside the BMP before U+E000..U+FFFF.
export const byCodePoint = (a, b) => {
  const [x, y] = [[...a], [...b]];
  for (let i = 0; i < Math.min(x.length, y.length); i += 1) {
    if (x[i] !== y[i]) return x[i].codePointAt(0) - y[i].codePointAt(0);
  }
  return x.length - y.length;
};

const nulFields = (text) => text.split("\0").slice(0, -1);

// git diff --name-status -z --no-renames: STATUS NUL PATH NUL, repeated.
export const parseChanged = (text) => {
  const fields = nulFields(text);
  if (fields.length % 2 !== 0) throw new Error(`git diff --name-status -z gave an odd number of fields (${fields.length})`);
  const entries = [];
  for (let i = 0; i < fields.length; i += 2) entries.push({ path: fields[i + 1], status: fields[i] });
  return entries.sort((a, b) => byCodePoint(a.path, b.path));
};
export const buildCorpus = (candidates, isUsable) =>
  [...new Set(candidates.filter(isUsable))].sort(byCodePoint);

// The files at HEAD. .git, node_modules, .pairingbuddy and files deleted since are not in a tree, so nothing excludes them here.
export const trackedFilesArgv = () => ["ls-tree", "-r", "-z", "--name-only", "HEAD"];
export const parseTracked = nulFields;

export const NEAREST_PER_PATH = 5;
export const NEAREST_TOTAL_CAP = 200;
const dirOf = (p) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");

// The closest files to each changed path (its own directory, then each parent), up to 5 per path, then the closest
// first across all changed paths, up to 200 files in all.
export const nearestFiles = (tracked, changedPaths) => {
  const changed = new Set(changedPaths);
  const candidates = [];
  for (const path of changedPaths) {
    const near = [];
    let distance = 0;
    for (let dir = dirOf(path); ; dir = dirOf(dir), distance += 1) {
      near.push(...tracked.filter((t) => dirOf(t) === dir && !changed.has(t)).sort(byCodePoint).map((file) => ({ file, distance })));
      if (dir === "") break;
    }
    candidates.push(...near.slice(0, NEAREST_PER_PATH));
  }
  const closestFirst = candidates.sort((a, b) => a.distance - b.distance).map(({ file }) => file);
  return [...new Set(closestFirst)].slice(0, NEAREST_TOTAL_CAP);
};
export const repoRelative = (realRoot, realPath) =>
  realPath.startsWith(`${realRoot}/`) ? realPath.slice(realRoot.length + 1) : null;

// The tracked files the task text names, by repo-relative path or by bare file name, sorted, up to 200.
// A word is a run of letters, digits and _ . - /; a leading ./ and trailing dots (sentence ends) are dropped.
const baseOf = (p) => p.slice(p.lastIndexOf("/") + 1);
export const namedFiles = (tracked, taskText) => {
  const words = String(taskText ?? "").match(/[\p{L}\p{N}_.\-/]+/gu) ?? [];
  const names = new Set(words.map((w) => w.replace(/^(\.\/)+/, "").replace(/\.+$/, "")).filter(Boolean));
  const named = tracked.filter((t) => names.has(t) || names.has(baseOf(t)));
  return [...new Set(named)].sort(byCodePoint).slice(0, NEAREST_TOTAL_CAP);
};

// Where a review's subject starts. A task run in a unit reviews its own changes: from where the unit's last ended task left
// HEAD, or the unit's base for its first task. Only publish and refresh runs (the PR) and a snapshot outside a run review the
// whole unit, so a rework on a long branch is never reviewed as the whole branch. What a base merge brought in is no part
// of the task either: the newest base merge HEAD holds past that start, taken in before any commit of the run, starts the
// subject instead (holds(sha, of): whether of holds sha; without it no merge is looked at). A merge taken in after the
// run's own commits leaves the start where it was, so none of them goes unreviewed.
export const reviewBaseOf = ({ unit, ledger, holds = null }) => {
  if (ledger === null || ledger === undefined || ledger.kind === "publish" || ledger.kind === "refresh") return unit.baseSha;
  const last = Array.isArray(unit.tasks) ? unit.tasks.at(-1) : undefined;
  const start = typeof last?.headSha === "string" && last.headSha !== "" ? last.headSha : unit.baseSha;
  if (holds === null) return start;
  const own = Array.isArray(ledger.commits) ? ledger.commits : [];
  const merges = [...(unit.baseMerges ?? []), ...(unit.mergeConflicts ?? [])].map((merge) => merge?.sha).filter((sha) => typeof sha === "string" && sha !== "");
  const past = merges.filter((sha) => sha !== start && holds(sha, "HEAD") && !holds(sha, start) && !own.some((commit) => holds(commit, sha)));
  return past.find((sha) => past.every((other) => holds(other, sha))) ?? start;
};

// The round before a later attempt of a review stage, whose HEAD (ledger subjects, as each snapshot records it) starts this
// round's subject: it reviews only what changed since, and checks that round's findings and gaps (live: each safety-net
// round re-reviewed the whole task, found 3 to 4 new gaps, and never converged). null for the first round, another stage,
// or a HEAD that HEAD no longer holds (a rollback past it): the round reviews the whole task.
export const earlierRoundOf = ({ ledger, stage, holds }) => {
  const { name, attempt } = ledger?.stage ?? {};
  if (name !== stage) return null;
  const rounds = (Array.isArray(ledger.subjects) ? ledger.subjects : []).filter((one) => one.stage === name && one.attempt < attempt && typeof one.head === "string");
  const earlier = rounds.sort((a, b) => a.attempt - b.attempt).at(-1);
  return earlier !== undefined && holds(earlier.head, "HEAD") ? earlier : null;
};

// Where a TDD cycle's light review starts: the parent of the cycle's RED commit, else of its GREEN commit (no RED commit
// when red_commits is off), so it reads only what that cycle wrote. null when pb has no commit of the cycle.
export const cycleBaseOf = (record) => {
  const sha = [record?.red?.sha, record?.green?.sha].find((one) => typeof one === "string" && one !== "");
  return sha === undefined ? null : `${sha}^`;
};

// A piece of the subject is what one reviewer can read whole in one Read: at most these lines and bytes.
export const PIECE_MAX_LINES = 1000;
export const PIECE_MAX_BYTES = 60000;
export const SUBJECT_PIECES_DIR = "subject";
export const piecePath = (n) => `${SUBJECT_PIECES_DIR}/piece-${String(n).padStart(2, "0")}.diff`;

const nameOfChunk = (chunk) => chunk.slice(0, chunk.indexOf("\n")).replace(/^diff --git a\/.* b\//, "");
// UTF-8 bytes, counted by hand: this file is inlined into workflows, where Node's Buffer is not there.
const bytes = (text) => {
  let n = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    n += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
  }
  return n;
};

// The diff as pieces { text, files }, in git's order: whole files packed together while they fit, a file too big for one piece
// cut at line ends over several. Joined, the pieces are the diff byte for byte, so no reviewer ever gets a cut-short subject.
export const subjectPieces = (diff) => {
  const pieces = [];
  let open = { lines: [], size: 0, files: [] };
  const close = () => {
    if (open.lines.length > 0) pieces.push({ text: open.lines.join(""), files: open.files });
    open = { lines: [], size: 0, files: [] };
  };
  const chunks = diff.split(/^(?=diff --git )/m).filter((chunk) => chunk !== "");
  for (const chunk of chunks) {
    const name = chunk.startsWith("diff --git ") ? nameOfChunk(chunk) : "(preamble)";
    const lines = chunk.match(/[^\n]*\n|[^\n]+$/g) ?? [];
    const size = bytes(chunk);
    if (open.lines.length > 0 && (open.lines.length + lines.length > PIECE_MAX_LINES || open.size + size > PIECE_MAX_BYTES)) close();
    for (const line of lines) {
      if (open.lines.length > 0 && (open.lines.length + 1 > PIECE_MAX_LINES || open.size + bytes(line) > PIECE_MAX_BYTES)) close();
      if (!open.files.includes(name)) open.files.push(name);
      open.lines.push(line);
      open.size += bytes(line);
    }
  }
  close();
  return pieces;
};

// subject.diff for a subject in more than one piece: what to read, where, and the diffstat to see the whole at a glance.
export const subjectIndex = (pieces, paths, stat, range) => [
  `This change is in ${pieces.length} pieces (git diff ${range}). Read each piece whole; each fits one read. Together they are the whole diff.`,
  "",
  ...pieces.map(({ files }, i) => `${paths[i]}: ${files.join(", ")}`),
  "",
  stat.replace(/\n$/, ""),
  "",
].join("\n");
