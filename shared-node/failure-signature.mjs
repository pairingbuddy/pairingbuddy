// What a failed test run says once the parts that change from run to run are taken out: times, durations, temp paths,
// hex ids, line and column numbers, and stack frames, which move whenever the code under test does. Two runs with the
// same signature failed the same way, whatever else changed between them.
const TIMESTAMP = /\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?/g;
const CLOCK = /\b\d{1,2}:\d{2}:\d{2}(?:\.\d+)?\b/g;
const DURATION = /\b\d+(?:\.\d+)?\s?(?:ms|s|sec|seconds|m|min)\b/g;
const TEMP_PATH = /(?:\/private)?\/(?:tmp|var\/folders)\/[^\s:'"`)]*/g;
const HEX_ID = /\b[0-9a-f]{7,64}\b/g;
const STACK_FRAME = /^[ \t]*at [^\n]*(?:\n|$)/gm;
const PY_LINE = /, line \d+/g;
const LINE_COLUMN = /:\d+(?::\d+)?\b/g;

export function normalizedOutput(text) {
  return String(text ?? "")
    .replace(STACK_FRAME, "")
    .replace(TIMESTAMP, "<time>")
    .replace(TEMP_PATH, "<tmp>")
    .replace(CLOCK, "<time>")
    .replace(DURATION, "<duration>")
    .replace(HEX_ID, "<id>")
    .replace(PY_LINE, ", line <n>")
    .replace(LINE_COLUMN, ":<n>")
    .replace(/[ \t]+/g, " ")
    .trim();
}

// A diagnostic: an output line that names a place in a file (path.ext:line[:col], or path.ext(line[,col]) as tsc writes
// it), the one shape type checkers, linters and compilers share. Kept without its line and column, which move with any
// edit above it, so the same error reads the same before and after a change. Null for any other line (a summary, a stack
// frame, a line longer than any diagnostic, which is never scanned).
const PLACE = /(?<![^\s(:'"`])([^\s():'"`]+\.[A-Za-z]\w*)(?:\(\d+(?:,\d+)?\)|:\d+(?::\d+)?)/;
const DIAGNOSTIC_MAX = 1000;
export function diagnosticOf(line) {
  const text = String(line ?? "").trim();
  if (text.length > DIAGNOSTIC_MAX || /^at\s/.test(text) || !PLACE.test(text)) return null;
  return normalizedOutput(text.replace(new RegExp(PLACE.source, "g"), "$1"));
}

// A run record as the ledger keeps it: { exitCodes, timedOut, excerpt }. A timeout has no output worth comparing.
export function failureSignature({ exitCodes = [], timedOut = false, excerpt = "" }) {
  return `${timedOut ? "timeout" : exitCodes.join(",")}|${normalizedOutput(excerpt)}`;
}

