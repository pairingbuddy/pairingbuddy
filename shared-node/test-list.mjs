// The test list the pane, the band and the report count against: the planned list as pb runs it, so the total ("of M") is
// the same in every kind of run. A test list return keeps the ids as they were made; a refactor's split adds ids to the
// run (shared-node/test-renames.mjs) and a cut takes ids off, so the raw list alone missed split tests and claimed no total.
// Pure; no node: imports.
import { applyRenames } from "./test-renames.mjs";

const idsOf = (cut) => (Array.isArray(cut) ? cut.map((entry) => (typeof entry === "string" ? entry : entry?.id)).filter((id) => typeof id === "string") : []);

// listed: the test ids a test list holds, in its order. tests: a ledger's tests block, or a kept code run ({ perTest, renamed,
// cut }). Returns { tests, complete }: the list with every rename applied and the cut tests off, complete when it holds every
// test the run has seen; otherwise the seen tests alone, with no invented total.
export function testListOf(listed, { perTest, renamed, cut } = {}) {
  const off = new Set(idsOf(cut));
  const rows = (Array.isArray(listed) ? listed : []).map((test_id) => ({ test_id }));
  const planned = [...new Set(applyRenames(rows, renamed && typeof renamed === "object" ? renamed : {}).map((row) => row.test_id))].filter((id) => !off.has(id));
  const seen = perTest && typeof perTest === "object" ? Object.keys(perTest) : [];
  if (seen.length === 0) return { tests: planned, complete: true };
  return planned.length > 0 && seen.every((id) => planned.includes(id)) ? { tests: planned, complete: true } : { tests: seen, complete: false };
}
