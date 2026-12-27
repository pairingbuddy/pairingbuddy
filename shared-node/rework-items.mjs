// A rework's items, each by the route that can do it. Live: a rework listed behaviour fixes beside items that need no
// failing test (renames, doc comments, duplicate tests removed, cases moved into a shared contract), ran as one bug fix,
// and the structural items were sent back to the build three times, which only adds tests, so it never made them. An item
// is structure when it changes how the code or its tests are written and never what they do: the refactor route
// (refactor-code, refactor-tests, which may rename a test) does it, with no failing test first. Every other item is
// behaviour, which the build fixes test first. Deterministic, with no agent: an item is told by its words, past the place
// it names. An item pb cannot tell is behaviour, the route that writes a failing test first. Pure.

// An item's words past the place it names: its trailing (file:line) group, nested groups included.
function withoutPlace(item) {
  const text = String(item ?? "").trim();
  if (!text.endsWith(")")) return text;
  let depth = 0;
  for (let i = text.length - 1; i >= 0; i -= 1) {
    if (text[i] === ")") depth += 1;
    else if (text[i] === "(") depth -= 1;
    if (depth === 0) return text.slice(0, i).trim();
  }
  return text;
}

// A name: a rename, or a name that says something else than the code does.
const NAMING = /\brenam(?:e|es|ed|ing)\b|\bmisnamed\b|\bnamed (?:as|after|for)\b|\bname (?:says|said|reads|claims)\b|\bnames? (?:it|them) (?:as|after)\b/i;
// A comment or a doc: what the code says of itself, never what it does.
const COMMENTS = /\bdoc ?comments?\b|\bdocstrings?\b|\bjsdoc\b|\b(?:code|stale|outdated|wrong|misleading) comments?\b|\bcomments? (?:say|says|said|still|is|are|describes?|mentions?)\b|\b(?:updat|fix|correct|reword|rewrit)\w* (?:the |its |a |each )?comments?\b/i;
const DOCS = /\b(?:readme|runbook|changelog|documentation)\b|\bdocs? (?:say|says|still)\b/i;
// A test's own shape: a test that repeats another, is written twice, or loops over cases; cases moved into a shared contract.
const TEST_WORD = /\b(?:tests?|tested|specs?|cases?)\b/i;
const TEST_SHAPE = /\bduplicat\w*|\brepeats?\b|\brepeated\b|\btwice\b|\bmore than once\b|\bredundant\b|\bloops? over\b/i;
const SHARED = /\bshared contract\b|\bmov\w* .*\binto (?:a|the|one) shared\b/i;
const DEAD = /\bdead code\b|\bunused (?:code|import|export|helper|function|variable)s?\b/i;

// Whether a rework item is structure (the refactor route's), not behaviour (the build's).
export function isStructureItem(item) {
  const words = withoutPlace(item);
  if (words === "") return false;
  return NAMING.test(words) || COMMENTS.test(words) || DOCS.test(words) || SHARED.test(words) || DEAD.test(words) || (TEST_WORD.test(words) && TEST_SHAPE.test(words));
}

// The items by kind, each in its order: { behaviour, structure }.
export function splitReworkItems(items) {
  const listed = (Array.isArray(items) ? items : []).filter((item) => typeof item === "string" && item.trim() !== "");
  return { behaviour: listed.filter((item) => !isStructureItem(item)), structure: listed.filter(isStructureItem) };
}
