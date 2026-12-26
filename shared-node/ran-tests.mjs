// What a run of selected tests really ran, read from its output, so a run that ran none of them is never read as a pass.
// Two seeing problems hid failing tests (live, an older pb): a test declared with a parameterised name (vitest/jest
// `it.each(rows)("handles %s")`, `$name`, `%#`) was selected by its template, the runner matched nothing, exited 0, and
// the run counted as passing; and a test that skips when its environment is missing (`describe.skipIf(!env)`, `it.skip`,
// a pytest skip marker) counted as covering. A skipped test is neither passing nor covering, and a selection that ran
// nothing is "not run", never green. Pure.

// A test-name template's placeholders: printf-style (%s %d %i %f %j %o %O %p %c %#), and $-interpolation ($name, $a.b,
// $0, $#). %% is a literal percent sign.
const PLACEHOLDER = /%%|%[sdifjoOpc#]|\$#|\$\d+|\$[A-Za-z_][\w.]*/g;
const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Whether a test name is a template its runner expands into one name per case.
export const isTemplated = (name) => [...String(name ?? "").matchAll(PLACEHOLDER)].some(([token]) => token !== "%%");

// The name as a regex source: its fixed parts escaped, each placeholder any text. A plain name is only escaped.
export function namePattern(name) {
  const text = String(name ?? "");
  let source = "";
  let at = 0;
  for (const match of text.matchAll(PLACEHOLDER)) {
    source += escaped(text.slice(at, match.index)) + (match[0] === "%%" ? "%" : ".*");
    at = match.index + match[0].length;
  }
  return source + escaped(text.slice(at));
}

// Whether a line of output names the test: the name as written, or, for a template, any case it expands to.
export function namesIn(text, name) {
  const said = String(text ?? "");
  return isTemplated(name) ? new RegExp(namePattern(name)).test(said) : said.includes(String(name));
}

// A name a runner reads literally (pytest's file::name, a bare name word) cannot hold a wildcard: a pytest id with a
// templated parameter part ("test_add[%s]") selects every case by its function name.
export const literalName = (name) => (isTemplated(name) && /^[^[]+\[.*\]$/.test(name) ? name.slice(0, name.indexOf("[")) : name);

// ---------- what the runner says it ran ----------

const WORDS = {
  passed: ["passed", "pass", "passing", "xpassed", "xfailed"],
  failed: ["failed", "fail", "failing", "error", "errors"],
  skipped: ["skipped", "skip", "pending", "todo", "deselected"],
};
const kindOf = (word) => Object.keys(WORDS).find((kind) => WORDS[kind].includes(word.toLowerCase())) ?? null;

function tally(pairs) {
  const counts = { passed: 0, failed: 0, skipped: 0 };
  let known = false;
  for (const [n, word] of pairs) {
    const kind = kindOf(word);
    if (kind === null) continue;
    counts[kind] += Number(n);
    known = true;
  }
  return known ? counts : null;
}

const pairsOf = (text) => [...String(text).matchAll(/(\d+)\s+([A-Za-z]+)/g)].map(([, n, word]) => [n, word]);
const lastMatch = (text, pattern) => [...text.matchAll(pattern)].at(-1) ?? null;

// Each runner's closing summary, read as { passed, failed, skipped }: vitest ("Tests  2 passed | 1 skipped (3)", "Tests
// no tests"), jest ("Tests:  1 skipped, 1 passed, 2 total"), pytest ("1 passed, 2 skipped in 0.1s"), node --test ("ℹ pass
// 0" or TAP "# pass 0"), mocha ("0 passing", "2 pending"), bun ("0 pass", "1 skip"). Null when no summary is there.
const SUMMARIES = [
  (text) => {
    const line = lastMatch(text, /^\s*Tests\s{2,}(.+?)\s*$/gm);
    if (line === null || /^Tests:/.test(line[0].trim())) return null;
    if (/\bno tests\b/i.test(line[1])) return { passed: 0, failed: 0, skipped: 0 };
    return tally(pairsOf(line[1].replace(/\(\d+\)\s*$/, "")));
  },
  (text) => {
    const line = lastMatch(text, /^\s*Tests:\s+(.*\d+ total)\s*$/gm);
    return line === null ? null : tally(pairsOf(line[1]).filter(([, word]) => word !== "total"));
  },
  (text) => {
    const line = lastMatch(text, /^=*\s*((?:\d+ [a-z]+(?:, )?)+) in [\d.]+s\b/gm);
    return line === null ? null : tally(pairsOf(line[1]));
  },
  (text) => {
    const read = (word) => lastMatch(text, new RegExp(`^\\s*(?:ℹ|#) ${word} (\\d+)\\s*$`, "gm"));
    const [pass, fail, skip, todo] = ["pass", "fail", "skipped", "todo"].map(read);
    if (pass === null && fail === null) return null;
    return { passed: Number(pass?.[1] ?? 0), failed: Number(fail?.[1] ?? 0), skipped: Number(skip?.[1] ?? 0) + Number(todo?.[1] ?? 0) };
  },
  (text) => {
    const read = (word) => lastMatch(text, new RegExp(`^\\s*(\\d+) ${word}\\b`, "gm"));
    const [pass, fail, skip] = [read("passing"), read("failing"), read("pending")];
    if (pass === null) return null;
    return { passed: Number(pass[1]), failed: Number(fail?.[1] ?? 0), skipped: Number(skip?.[1] ?? 0) };
  },
  (text) => {
    const read = (word) => lastMatch(text, new RegExp(`^\\s*(\\d+) ${word}\\s*$`, "gm"));
    const [pass, fail, skip] = [read("pass"), read("fail"), read("skip")];
    if (pass === null || (fail === null && skip === null)) return null;
    return { passed: Number(pass[1]), failed: Number(fail?.[1] ?? 0), skipped: Number(skip?.[1] ?? 0) };
  },
];

export function ranCounts(excerpt) {
  const text = String(excerpt ?? "");
  for (const read of SUMMARIES) {
    const counts = read(text);
    if (counts !== null) return counts;
  }
  return null;
}

// A line that reports one test skipped: vitest's "↓ name [skipped]", jest's "○ skipped name", node's "﹣ name # SKIP" and
// TAP's "ok 1 - name # SKIP", pytest's "file::name SKIPPED", go's "--- SKIP: name".
const SKIP_LINES = [
  /^\s*↓\s+(.+?)(?:\s+\[skipped\])?(?:\s+\d+(?:\.\d+)?\s*m?s)?\s*$/,
  /^\s*○\s+(?:skipped\s+)?(.+?)\s*$/,
  /^\s*﹣\s+(.+?)(?:\s+\([\d.]+m?s\))?\s+#\s*SKIP\b.*$/,
  /^\s*ok \d+ - (.+?)\s+#\s*SKIP\b.*$/,
  /^\s*(?:\S+::)?(\S+)\s+SKIPPED\b.*$/,
  /^\s*--- SKIP:\s+(\S+).*$/,
];

// Whether the output reports this test as skipped: a skip line whose test is this one (any case of a template).
export function skippedIn(excerpt, name) {
  const whole = new RegExp(`^(?:.*\\s>\\s)?${namePattern(name)}$`);
  return String(excerpt ?? "").split(/\r?\n/).some((line) => SKIP_LINES.some((pattern) => {
    const hit = pattern.exec(line);
    return hit !== null && whole.test(hit[1].trim());
  }));
}

// Why a run's output shows it ran none of the tests it selected, or null when it ran some or cannot tell: the test named
// as skipped, or a summary where nothing passed or failed.
export function selectionNotRun(excerpt, name) {
  if (skippedIn(excerpt, name)) return `its runner skipped ${name}: a skipped test is neither passing nor covering`;
  const counts = ranCounts(excerpt);
  if (counts === null || counts.passed + counts.failed > 0) return null;
  const skipped = counts.skipped > 0 ? ` (${counts.skipped} skipped)` : "";
  return `its runner ran none of the tests it selected${skipped}, so ${name} did not run: a selector that matches no test, or a test skipped for a missing environment, is neither passing nor covering`;
}

// Whether a run's output shows it ran fewer tests than it selected (want), or null when it cannot tell.
export function ranFewer(excerpt, want) {
  const counts = ranCounts(excerpt);
  return counts === null ? null : counts.passed + counts.failed < want;
}
