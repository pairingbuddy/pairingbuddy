// Tests a step renamed (a review fix or a refactoring step that declares it in `renamed`: cli/pb.mjs testRenamesOf), or
// an earlier pb's per-test refactor renamed or split, as the ledger or a kept run records them (tests.renamed, by test id:
// [{ test_function, test_file? }]). pb selects each test of the task by its recorded name, so each read of the tests
// artifact applies them. Pure; no I/O.

// A split keeps the first new name under the test's own id; each other one gets the id with -2, -3 and so on.
const MAX_ID = 64;
export const splitId = (id, n) => (n === 0 ? id : `${id.slice(0, MAX_ID - String(n + 1).length - 1)}-${n + 1}`);

// The rows of the tests artifact with every rename applied: a renamed row keeps its id, a split row becomes one row per
// new name. renamed maps a test id to its new names.
// A row whose id is a split's own extra id (a list written back from pb's view of the list, which shows the split) is that
// split's row already, so it is not read a second time.
export function applyRenames(rows, renamed = {}) {
  const splitIds = new Set(Object.entries(renamed).flatMap(([id, to]) => (Array.isArray(to) ? to.slice(1).map((_, n) => splitId(id, n + 1)) : [])));
  return rows.filter((row) => !splitIds.has(row.test_id)).flatMap((row) => {
    const to = renamed[row.test_id];
    if (!Array.isArray(to) || to.length === 0) return [row];
    return to.map(({ test_function, test_file }, n) => ({ ...row, test_id: splitId(row.test_id, n), test_function, test_file: test_file ?? row.test_file }));
  });
}
