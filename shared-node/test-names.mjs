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
