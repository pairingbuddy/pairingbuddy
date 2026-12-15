// Five tests registered through the part filter: a run with PB_TEST_PART=<i>/<n> keeps every n-th one.
import assert from "node:assert/strict";

import { test } from "../../js/test-parts.mjs";

for (const n of [1, 2, 3, 4, 5]) {
  test(`part fixture test ${n}`, () => {
    assert.equal(n, n);
  });
}
