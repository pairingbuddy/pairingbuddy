// Safeguards for shared-node/ledger.mjs: the validator's messages for a non-object and a key it does not know, and the
// refusals of acceptLedger for a ledger that is not well-formed or that carries no hand edit.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { baseLedger } from "./ledger-fixture.mjs";
import { LedgerRefused, NoHandEdit, acceptLedger, readLedger, updateLedger, validateLedger, writeLedger } from "../../shared-node/ledger.mjs";

const ledgerPath = () => join(mkdtempSync(join(tmpdir(), "ledger-safeguards-")), "ledger.json");
const ACCEPT_TAIL = ". Only a well-formed ledger can be accepted: fix the file by hand first";

test("non-object-ledger-must-be-an-object", () => {
  assert.deepEqual(validateLedger(42), { valid: false, errors: [{ path: "", message: "must be an object" }] });
});

test("null-ledger-must-be-an-object-without-reading-its-keys", () => {
  assert.deepEqual(validateLedger(null), { valid: false, errors: [{ path: "", message: "must be an object" }] });
});

test("unknown-top-key-is-not-allowed", () => {
  const { valid, errors } = validateLedger({ ...baseLedger(), extra: 1 });

  assert.equal(valid, false);
  assert.deepEqual(errors, [{ path: "extra", message: "is not allowed" }]);
});

test("unknown-nested-key-is-not-allowed", () => {
  const { errors } = validateLedger({ ...baseLedger(), owner: { sessionId: null, lastSeen: null, extra: 1 } });

  assert.deepEqual(errors, [{ path: "owner.extra", message: "is not allowed" }]);
});

// State an earlier pb wrote always reads: written signed, as that pb wrote it, then read and written once more by this pb.
function readAfterEarlierPb(record) {
  const path = ledgerPath();
  writeFileSync(path, JSON.stringify({ ...record, sha: shaOf(record) }));
  const read = readLedger(path);
  return { read, rewritten: updateLedger(path, (ledger) => ledger) };
}
const canonical = (v) => (Array.isArray(v) ? `[${v.map(canonical).join(",")}]`
  : v !== null && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}` : JSON.stringify(v));
const shaOf = ({ sha, ...content }) => createHash("sha256").update(canonical(content)).digest("hex");

const OLD = { retired: 1 };
const withoutOld = (v) => (Array.isArray(v) ? v.map(withoutOld)
  : v !== null && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== "retired").map(([k, x]) => [k, withoutOld(x)])) : v);
const unknownFieldAt = {
  "the top": (l) => ({ ...l, ...OLD }),
  owner: (l) => ({ ...l, owner: { ...l.owner, ...OLD } }),
  plan: (l) => ({ ...l, plan: { ...l.plan, ...OLD } }),
  policy: (l) => ({ ...l, policy: { ...l.policy, ...OLD } }),
  stage: (l) => ({ ...l, stage: { ...l.stage, ...OLD } }),
  stop: (l) => ({ ...l, stop: { reason: "r", seq: 1, code: "c", ...OLD } }),
  needsHuman: (l) => ({ ...l, needsHuman: { gate: "G:x", reason: "", seq: 1, ...OLD } }),
  "a doubt": (l) => ({ ...l, needsHuman: { gate: "G:x", reason: "", seq: 1, doubts: [{ step: "s", ambiguity: "a", ...OLD }] } }),
  "a rollback": (l) => ({ ...l, fixes: { rollbacks: [{ key: "k", kind: "commit", ref: null, sha: null, base: null, ...OLD }] } }),
  "a gate wait": (l) => ({ ...l, gateWaits: [{ gate: "G:x", askedAt: "2026-01-01T00:00:00Z", answeredAt: "2026-01-01T00:00:01Z", ...OLD }] }),
  guidance: (l) => ({ ...l, guidance: { mode: "auto", kept: 0, dropped: 0, ...OLD } }),
  "a stall": (l) => ({ ...l, stalls: [{ action: "a", at: "t", session: "s", ...OLD }] }),
  "a held comment": (l) => ({ ...l, heldComment: { url: "u", text: "t", file: "f", command: "c", ...OLD } }),
  "a send back": (l) => ({ ...l, sentBack: [{ from: "a", to: "b", seq: 1, ...OLD }] }),
  "a red start": (l) => ({ ...l, checkRed: { starts: [{ stage: "s", attempt: 1, head: "h", signature: "", ...OLD }] } }),
};

for (const [where, withOld] of Object.entries(unknownFieldAt)) {
  test(`a field an earlier pb wrote at ${where} reads with every field pb knows, and is gone after the next write`, () => {
    const { read, rewritten } = readAfterEarlierPb(withOld(baseLedger()));

    const { sha, ...known } = withoutOld(withOld(baseLedger()));
    assert.deepEqual(withoutOld(read), { ...known, sha: read.sha }, "every field pb knows is kept, and no note is added");
    assert.deepEqual(withoutOld(rewritten), rewritten, "the field pb does not know is not written again");
  });
}

test("an optional field an earlier pb wrote that this pb cannot read is left out and kept as advice", () => {
  const { read } = readAfterEarlierPb({ ...baseLedger(), guidance: { mode: "old" , kept: 0, dropped: 0 } });

  assert.equal(Object.hasOwn(read, "guidance"), false);
  assert.match(read.advice.at(-1).text, /guidance\.mode must be auto or human/);
});

test("accept-refuses-a-root-that-is-no-object-naming-the-root", () => {
  const path = ledgerPath();
  writeFileSync(path, "42\n");

  assert.throws(() => acceptLedger(path), (error) =>
    error instanceof LedgerRefused && !(error instanceof NoHandEdit) && error.message === `ledger ${path} is invalid: (root) must be an object${ACCEPT_TAIL}`);
});

test("accept-refuses-a-ledger-that-is-not-json", () => {
  const path = ledgerPath();
  writeFileSync(path, "{ not json");

  assert.throws(() => acceptLedger(path), (error) => error instanceof LedgerRefused && error.message === `ledger ${path} is not valid JSON${ACCEPT_TAIL}`);
});

test("accept-refuses-a-hand-edit-that-breaks-the-schema", () => {
  const path = ledgerPath();
  writeFileSync(path, JSON.stringify({ ...baseLedger(), seq: -1 }));

  assert.throws(() => acceptLedger(path), (error) => error instanceof LedgerRefused && error.message === `ledger ${path} is invalid: seq must be a non-negative integer${ACCEPT_TAIL}`);
});

test("accept-refuses-a-ledger-with-no-hand-edit", () => {
  const path = ledgerPath();
  writeLedger(path, baseLedger());

  assert.throws(() => acceptLedger(path), (error) => error instanceof NoHandEdit && error.message === `ledger ${path} has no sha mismatch, so there is nothing to accept`);
});
