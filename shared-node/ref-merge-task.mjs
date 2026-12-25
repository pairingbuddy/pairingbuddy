// A plan task whose whole job is to bring a ref into the unit's branch ("Task 7: Bring main into the <unit> branch") is
// pb's own: pb runs it with pb unit merge <ref>, never a stage in which an agent types git merge (a stage's start or stop
// would put the half-done merge away). The rule is deterministic: the title says merge, bring or take (in) <ref> into the
// branch. The body is read only when the title says so but names no ref ("Bring the branch up to date"). Pure.

const VERB = /\b(?:merge|bring|take)\b/i;
// <verb> [in] [the latest] <ref> [in]to [the|this] [up to four words] branch
const PATTERN = /\b(?:merge|bring|take)\s+(?:in\s+)?(?:the\s+latest\s+)?`?([A-Za-z0-9][\w./-]*?)`?\s+(?:in\s+)?(?:in)?to\s+(?:the\s+|this\s+)?(?:[^\s]+\s+){0,4}?branch\b/i;
const NOT_REFS = new Set(["the", "this", "that", "it", "them", "its", "in", "changes", "change", "work", "code", "fix", "fixes", "up"]);

const refIn = (text) => {
  const ref = PATTERN.exec(String(text ?? ""))?.[1];
  return ref === undefined || NOT_REFS.has(ref.toLowerCase()) ? null : ref;
};

// The ref a task brings into the branch, or null when it is no merge task.
export function mergeRefOfTask({ title, body } = {}) {
  const fromTitle = refIn(title);
  if (fromTitle !== null) return fromTitle;
  if (!VERB.test(String(title ?? "")) || !/\bbranch\b/i.test(String(title ?? ""))) return null;
  return refIn(body);
}
