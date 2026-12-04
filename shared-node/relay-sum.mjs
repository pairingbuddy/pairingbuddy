// Every JSON document pb prints carries a sum of its own content, first, so a stage can tell a document the runner relayed
// whole from one it shortened or rewrote. The runner is a model: on the live safety net of 2026-12-04 it relayed a
// `pb snapshot` without the fields after its path list (suiteRed among them), and the stage went on as if the suite were
// green. The sum is over the document as JSON.stringify writes it, so whitespace and escaping the runner changes do not
// count, and a dropped, added or changed field does. It comes first because a model that cuts a document short cuts its end.
// Workflow bundles inline this file, so it imports nothing.
export const SUM_FIELD = 'pbSum';

// FNV-1a, 32 bits, over the UTF-16 code units: enough to tell a changed document from the one pb printed, not a guard
// against anyone forging one.
function fnv1a(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

// The sum of a document without its own sum field.
export function relaySum(doc) {
  const { [SUM_FIELD]: _sum, ...rest } = doc;
  return fnv1a(JSON.stringify(rest));
}

// The document as pb prints it: its sum first, then its own fields in their order. Anything but an object prints as is.
export const withRelaySum = (doc) => (doc !== null && typeof doc === 'object' && !Array.isArray(doc) ? { [SUM_FIELD]: relaySum(doc), ...doc } : doc);

// Whether a relayed document is the one pb printed: true for a document that carries a matching sum, false for one whose
// sum does not match (the runner changed it), and null for one with no sum (not printed by this pb: a stand-in's, or
// another command's).
export function relayIntact(doc) {
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc) || !Object.hasOwn(doc, SUM_FIELD)) return null;
  return doc[SUM_FIELD] === relaySum(doc);
}
