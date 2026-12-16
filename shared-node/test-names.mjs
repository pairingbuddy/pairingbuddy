// A test's name as the runners select it: exactly as its file declares it, letter case included. Every place pb takes a
// test's name from an agent (the tests artifact, a rename, a claim that a test already covers a case) checks it here, so a
// name that only differs in case is refused with the file's spelling instead of selecting nothing later.

const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// pytest's class path names the test by its last part.
const lastName = (testFunction) => String(testFunction).split("::").at(-1);
const wordPattern = (name, flags = "") => new RegExp(`(?<![\\w$])${escaped(name)}(?![\\w$])`, flags);

// Whether the file's text declares the test under exactly this name.
export function isDefinedIn(text, testFunction) {
  return wordPattern(lastName(testFunction)).test(text);
}

// The file's own spelling of a name it holds only in another letter case, or null: null too when the name is there as
// written, or not there at all.
export function caseOnlySpelling(text, testFunction) {
  const name = lastName(testFunction);
  if (wordPattern(name).test(text)) return null;
  return text.match(wordPattern(name, "i"))?.[0] ?? null;
}

// The refusal's words for a name the file spells in another case.
export const caseMismatchText = ({ test_id: id, test_function: name, test_file: file }, spelled) =>
  `test ${id} names ${name}, but ${file} declares it as ${spelled}: the runner selects a test by its exact name, letter case included, so this row would select nothing. Use ${spelled} as its test_function`;

// A test's header: a JS test call (test, it, with a modifier like .only) naming it in quotes, or a Python def. Only a
// header declares a test: a mention in a comment, or a longer name that starts with it, does not.
const headerPatterns = (name) => {
  const quoted = escaped(name);
  return [new RegExp(`^\\s*(?:test|it)(?:\\.\\w+)?\\s*\\(\\s*(["'\`])${quoted}\\1`), new RegExp(`^\\s*(?:async\\s+)?def\\s+${quoted}\\s*\\(`)];
};
const ANY_HEADER = /^\s*(?:(?:test|it|describe)(?:\.\w+)?\s*\(\s*["'`]|(?:async\s+)?def\s+test\w*\s*\(|class\s+Test\w*)/;
const indentOf = (line) => line.length - line.trimStart().length;

// A JS test header whose name is a template literal (a test made per row of a table, `allows ${label} silently`) declares
// every name its fixed parts allow, with something in each slot. A row's label alone is no test.
const TEMPLATE_HEADER = /^\s*(?:test|it)(?:\.\w+)?\s*\(\s*`((?:[^`\\]|\\.)*)`/;
const templateDeclares = (line, name) => {
  const template = TEMPLATE_HEADER.exec(line)?.[1];
  if (template === undefined || !template.includes("${")) return false;
  return new RegExp(`^${template.split(/\$\{[^}]*\}/).map(escaped).join(".+")}$`).test(name);
};

// Whether this line is the header of the test with this name.
const headerOf = (name) => {
  const patterns = headerPatterns(name);
  return (line) => patterns.some((pattern) => pattern.test(line)) || templateDeclares(line, name);
};

// Whether the file's text declares this test by its header.
export function declaresTest(text, testFunction) {
  return String(text).split("\n").some(headerOf(lastName(testFunction)));
}

// The test's own lines: its header and every line up to the next test header at its indent or less (blank lines before
// that header left out), or null when the text declares no such test.
export function testBlockOf(text, testFunction) {
  const lines = String(text).split("\n");
  const start = lines.findIndex(headerOf(lastName(testFunction)));
  if (start === -1) return null;
  const indent = indentOf(lines[start]);
  let end = start + 1;
  while (end < lines.length && !(ANY_HEADER.test(lines[end]) && indentOf(lines[end]) <= indent)) end += 1;
  while (end > start + 1 && lines[end - 1].trim() === "") end -= 1;
  return `${lines.slice(start, end).join("\n")}\n`;
}
