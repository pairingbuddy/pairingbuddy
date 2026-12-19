// Whether a test file a step changed still parses, before pb commits it. A step once added placeholder tests after the
// closing `});` of a describe block, which left a stray `});`, and pb committed a file that does not parse.
// The runner's own check comes first: a runner of test-config.json may name parse_command, a cheap check pb runs on the
// runner's changed test files (a type check, a compile, a runner's list or collect mode). Without one, pb's own check is
// the one here: brackets close in order and nothing stays open, skipping what is no code (strings, comments, template
// literals and regex literals in JS and TS; strings and comments in Python). It cannot see every parse error, but it
// never needs a tool of the project's, runs the same on every machine, and catches the stray or missing closer that is
// the usual way a step breaks a file. JSX (text between tags may hold any quote) and other languages are left to
// parse_command. A file the check could not judge before the step is not judged after it, so a file pb misreads is never
// refused for what it always held. Pure.

const OPENERS = { "(": ")", "[": "]", "{": "}" };
const CLOSERS = { ")": "(", "]": "[", "}": "{" };

// "js" for JS and TS files, "python" for Python, null for a file pb's own check does not read.
export function parseKindOf(path) {
  if (/\.(?:[cm]?js|[cm]?ts)$/.test(path)) return "js";
  if (/\.py$/.test(path)) return "python";
  return null;
}

// After these, a `/` starts a regex literal; after anything else it divides.
const REGEX_AFTER = new Set(["", "(", ",", "=", ":", "[", "!", "&", "|", "?", "{", "}", ";", "+", "-", "*", "%", "<", ">", "~", "^"]);
const REGEX_KEYWORDS = new Set(["return", "typeof", "case", "do", "else", "in", "of", "new", "delete", "void", "throw", "yield", "await"]);

// The lines that start with code (no string, comment, template or regex), or null when pb cannot read the text so.
export function codeLines(text, kind) {
  const lines = new Set();
  const atStart = (at) => /^[ \t]*$/.test(text.slice(text.lastIndexOf("\n", at - 1) + 1, at));
  return kind !== null && typeof text === "string" && bracketProblem(text, kind, (at, line) => atStart(at) && lines.add(line)) === null ? lines : null;
}

// { line, message } for the first bracket that does not close in order, or null when every bracket does. onCode(index,
// line) is called at each character of code.
export function bracketProblem(text, kind, onCode = () => {}) {
  const stack = [];
  let line = 1;
  let i = 0;
  // The last code that was no space: a character, or a word, which decides whether a `/` starts a regex.
  let last = "";
  const n = text.length;
  const advance = (count = 1) => {
    for (let k = 0; k < count && i < n; k += 1, i += 1) if (text[i] === "\n") line += 1;
  };
  // Skips a quoted string from its opening quote; one line long unless multiline. Stops at its end or the text's.
  const skipString = (quote, multiline) => {
    advance(quote.length);
    while (i < n) {
      if (text[i] === "\\") advance(2);
      else if (text.startsWith(quote, i)) return advance(quote.length);
      else if (text[i] === "\n" && !multiline) return undefined;
      else advance();
    }
    return undefined;
  };
  // A template literal's text, up to its closing backtick, or up to `${`, whose code the main loop reads.
  const skipTemplate = () => {
    while (i < n) {
      if (text[i] === "\\") advance(2);
      else if (text[i] === "`") return advance() ?? "end";
      else if (text.startsWith("${", i)) {
        stack.push({ ch: "{", line, template: true });
        advance(2);
        return "code";
      } else advance();
    }
    return "end";
  };
  // A regex literal from its `/`; false (nothing skipped) when the line ends first, so the `/` was no regex.
  const skipRegex = () => {
    let j = i + 1;
    let inClass = false;
    while (j < n && text[j] !== "\n") {
      if (text[j] === "\\") j += 2;
      else if (inClass) {
        if (text[j] === "]") inClass = false;
        j += 1;
      } else if (text[j] === "[") {
        inClass = true;
        j += 1;
      } else if (text[j] === "/") {
        advance(j + 1 - i);
        while (i < n && /[a-z]/i.test(text[i])) advance();
        return true;
      } else j += 1;
    }
    return false;
  };
  while (i < n) {
    const ch = text[i];
    if (/\s/.test(ch)) {
      advance();
      continue;
    }
    if (kind === "python" && ch === "#") {
      while (i < n && text[i] !== "\n") advance();
      continue;
    }
    if (kind === "js" && text.startsWith("//", i)) {
      while (i < n && text[i] !== "\n") advance();
      continue;
    }
    if (kind === "js" && text.startsWith("/*", i)) {
      const end = text.indexOf("*/", i + 2);
      advance(end === -1 ? n - i : end + 2 - i);
      continue;
    }
    if (kind === "python" && (text.startsWith('"""', i) || text.startsWith("'''", i))) {
      skipString(text.slice(i, i + 3), true);
      last = "a";
      continue;
    }
    if (ch === '"' || ch === "'") {
      skipString(ch, false);
      last = "a";
      continue;
    }
    if (kind === "js" && ch === "`") {
      advance();
      if (skipTemplate() === "code") last = "{";
      else last = "a";
      continue;
    }
    if (kind === "js" && ch === "/" && (REGEX_AFTER.has(last) || REGEX_KEYWORDS.has(last)) && skipRegex()) {
      last = "a";
      continue;
    }
    onCode(i, line);
    if (Object.hasOwn(OPENERS, ch)) {
      stack.push({ ch, line });
      last = ch;
      advance();
      continue;
    }
    if (Object.hasOwn(CLOSERS, ch)) {
      const open = stack.pop();
      if (open === undefined) return { line, message: `\`${ch}\` closes nothing: a stray closer` };
      if (open.ch !== CLOSERS[ch]) return { line, message: `\`${ch}\` closes the \`${open.ch}\` opened at line ${open.line}` };
      advance();
      // The `}` that ends a template literal's `${...}` goes back to the literal's text.
      if (open.template === true) last = skipTemplate() === "code" ? "{" : "a";
      else last = ch;
      continue;
    }
    if (/[\w$]/.test(ch)) {
      let word = "";
      while (i < n && /[\w$]/.test(text[i])) {
        word += text[i];
        advance();
      }
      last = REGEX_KEYWORDS.has(word) ? word : "a";
      continue;
    }
    last = ch;
    advance();
  }
  const open = stack[0];
  return open === undefined ? null : { line: open.line, message: `\`${open.ch}\` opened here is never closed` };
}

// The problem with a test file as the step left it (now), judged only when pb's own check reads its kind and could
// judge it before the step (before: its text at HEAD, or null for a new file). Null when it parses or is not judged.
export function parseProblem({ path, before, now }) {
  const kind = parseKindOf(path);
  if (kind === null || typeof now !== "string") return null;
  if (typeof before === "string" && bracketProblem(before, kind) !== null) return null;
  return bracketProblem(now, kind);
}

// The refusal for files that do not parse ([{ file, line?, message }]), bounded by the caller.
export function parseRefusalText(problems) {
  const each = problems.map(({ file, line, message }) => `${file} does not parse: ${line === undefined ? "" : `line ${line}: `}${message}`);
  return `${each.join("; ")}. Fix ${problems.length === 1 ? "the file" : "each file"} so it parses (a test added outside its block leaves a stray closer), and list it as changed. Nothing was committed`;
}
