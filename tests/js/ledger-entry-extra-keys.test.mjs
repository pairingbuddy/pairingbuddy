import { test } from "node:test";
import assert from "node:assert/strict";

import { validateLedger } from "../../shared-node/ledger.mjs";
import { baseLedger } from "./ledger-fixture.mjs";

test("validateLedger refuses an extra key in a finalChecks entry", () => {
  const entry = { id: "smoke", result: "pass", note: "", at: "2026-01-01T00:00:00Z" };
  const known = validateLedger({ ...baseLedger(), finalChecks: [entry] });

  const result = validateLedger({ ...baseLedger(), finalChecks: [{ ...entry, extra: "x" }] });

  assert.deepEqual(known.errors, [], "the entry without the extra key has no errors");
  assert.equal(result.valid, false, "a finalChecks entry with a key the schema does not allow is invalid");
  assert.ok(
    result.errors.some((e) => e.path.startsWith("finalChecks")),
    `an error names finalChecks, got ${JSON.stringify(result.errors)}`,
  );
});

test("validateLedger refuses an extra key in a leftovers entry", () => {
  const entry = { stage: "code-tdd", attempt: 1, ref: "refs/pb/rollback/1", paths: ["a.txt"], seq: 1 };
  const known = validateLedger({ ...baseLedger(), leftovers: [entry] });

  const result = validateLedger({ ...baseLedger(), leftovers: [{ ...entry, extra: "x" }] });

  assert.deepEqual(known.errors, [], "the entry without the extra key has no errors");
  assert.equal(result.valid, false, "a leftovers entry with a key the schema does not allow is invalid");
  assert.ok(
    result.errors.some((e) => e.path.startsWith("leftovers")),
    `an error names leftovers, got ${JSON.stringify(result.errors)}`,
  );
});

test("validateLedger refuses an extra key in an advice or subjects entry and in the tree object", () => {
  assert.fail("not implemented");
});
