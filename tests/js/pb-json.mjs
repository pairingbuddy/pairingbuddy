// What pb printed, as a test compares it: the document without its relay sum (shared-node/relay-sum.mjs). A sum that does
// not match the document fails the test, so every test that reads pb's output also checks the sum pb printed with it.
// Output with no sum (a hook's, or anything not pb's JSON) is returned as parsed.
import assert from "node:assert/strict";

import { SUM_FIELD, relayIntact } from "../../shared-node/relay-sum.mjs";

export function pbJson(text) {
  const doc = JSON.parse(text);
  if (relayIntact(doc) === null) return doc;
  assert.equal(relayIntact(doc), true, `pb printed a sum that does not match its document: ${text.slice(0, 200)}`);
  const { [SUM_FIELD]: _sum, ...rest } = doc;
  return rest;
}
