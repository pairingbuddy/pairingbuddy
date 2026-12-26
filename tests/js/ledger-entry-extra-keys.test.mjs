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

test("validateLedger accepts a leftovers entry that names the given-up keys, as an earlier pb wrote it", () => {
  const entry = { from: ["code-tdd.green.a1"], ref: "refs/pb/rollback/1", paths: ["a.txt"], seq: 1 };

  const result = validateLedger({ ...baseLedger(), leftovers: [entry] });

  assert.deepEqual(result.errors, [], "from is not reported as a key the schema does not allow");
});

test("validateLedger refuses an extra key in an advice or subjects entry and in the tree object", () => {
  const advice = { stage: "code-tdd", attempt: 1, step: "finish", item: null, text: "t", seq: 1 };
  const subjects = { stage: "code-tdd", attempt: 1, pieces: ["a.txt"], head: "abc1234" };
  const tree = { at: {}, written: ["a.txt"] };
  const known = validateLedger({ ...baseLedger(), advice: [advice], subjects: [subjects], tree });

  const inAdvice = validateLedger({ ...baseLedger(), advice: [{ ...advice, extra: "x" }] });
  const inSubjects = validateLedger({ ...baseLedger(), subjects: [{ ...subjects, extra: "x" }] });
  const inTree = validateLedger({ ...baseLedger(), tree: { ...tree, extra: "x" } });

  assert.deepEqual(known.errors, [], "the entries without the extra key have no errors");
  assert.deepEqual(
    [inAdvice, inSubjects, inTree].map((result) => result.errors.map((e) => e.path)),
    [["advice.0.extra"], ["subjects.0.extra"], ["tree.extra"]],
    "each key the schema does not allow is the one error, named by its path",
  );
});

test("validateLedger refuses an extra key in a checkRed mends entry", () => {
  const mend = { stage: "code-tdd", attempt: 1, action: "revert", commit: "abc1234", revert: "def5678" };
  const known = validateLedger({ ...baseLedger(), checkRed: { mends: [mend] } });

  const result = validateLedger({ ...baseLedger(), checkRed: { mends: [{ ...mend, extra: "x" }] } });

  assert.deepEqual(known.errors, [], "the entry without the extra key has no errors");
  assert.deepEqual(
    result.errors.map((e) => e.path),
    ["checkRed.mends.0.extra"],
    "the key the schema does not allow is the one error, named by its path",
  );
});

test("validateLedger refuses an extra key in needsHuman shown, question and options, stopWaits, idleWaits and fixes rollbacks removed", () => {
  const at = "2026-01-01T00:00:00Z";
  const option = { label: "Yes", description: "Go on" };
  const question = { question: "Publish?", header: "Publish", options: [option], multiSelect: false };
  const shown = { headSha: "abc1234", base: "main", target: "main" };
  const needsHuman = { gate: "G:publish", reason: "r", seq: 1, shown, question };
  const stopWait = { askedAt: at };
  const idleWait = { askedAt: at, answeredAt: at };
  const removed = { ref: "refs/pb/rollback/2", paths: ["a.txt.bak"] };
  const rollback = { key: "k", kind: "commit", ref: "refs/pb/rollback/1", sha: "abc1234", base: "def5678", removed };
  const extra = { extra: "x" };
  const validate = (fields) => validateLedger({ ...baseLedger(), ...fields });
  const known = validate({ needsHuman, stopWaits: [stopWait], idleWaits: [idleWait], fixes: { rollbacks: [rollback] } });

  const results = [
    validate({ needsHuman: { ...needsHuman, shown: { ...shown, ...extra } } }),
    validate({ needsHuman: { ...needsHuman, question: { ...question, ...extra } } }),
    validate({ needsHuman: { ...needsHuman, question: { ...question, options: [{ ...option, ...extra }] } } }),
    validate({ stopWaits: [{ ...stopWait, ...extra }] }),
    validate({ idleWaits: [{ ...idleWait, ...extra }] }),
    validate({ fixes: { rollbacks: [{ ...rollback, removed: { ...removed, ...extra } }] } }),
  ];

  assert.deepEqual(known.errors, [], "the objects without the extra key have no errors");
  assert.deepEqual(
    results.map((result) => result.errors.map((e) => e.path)),
    [
      ["needsHuman.shown.extra"],
      ["needsHuman.question.extra"],
      ["needsHuman.question.options.0.extra"],
      ["stopWaits.0.extra"],
      ["idleWaits.0.extra"],
      ["fixes.rollbacks.0.removed.extra"],
    ],
    "each key the schema does not allow is the one error, named by its path",
  );
});
