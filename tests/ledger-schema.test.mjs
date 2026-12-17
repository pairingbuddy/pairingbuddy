// The ledger validator and contracts/schemas/ledger.schema.json must agree.
//
// tests/fixtures/ledger/validity-table.json holds one valid base ledger plus small cases, each a patch
// over the base. The table is materialized here, then checked by the JS validator (shared-node/ledger.mjs)
// and by the JSON Schema.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

import Ajv2020 from "ajv/dist/2020.js";

import { validateLedger } from "../shared-node/ledger.mjs";
import { REPO_ROOT } from "./helpers/run-hook.mjs";

const FIXTURE = join(REPO_ROOT, "tests", "fixtures", "ledger", "validity-table.json");
const SCHEMA = join(REPO_ROOT, "contracts", "schemas", "ledger.schema.json");

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const clone = (value) => structuredClone(value);

// The container holding the last part of a dotted path, and that last key (an array index when the container is one).
function walk(document, dotted) {
  const parts = dotted.split(".");
  const last = parts.pop();
  let node = document;
  for (const part of parts) node = Array.isArray(node) ? node[Number(part)] : node[part];
  return [node, Array.isArray(node) ? Number(last) : last];
}

function materialize(base, testCase) {
  if ("replace" in testCase) return clone(testCase.replace);
  const ledger = clone(base);
  for (const [path, value] of Object.entries(testCase.set ?? {})) {
    const [node, key] = walk(ledger, path);
    node[key] = value;
  }
  for (const path of testCase.remove ?? []) {
    const [node, key] = walk(ledger, path);
    if (Array.isArray(node)) node.splice(key, 1);
    else delete node[key];
  }
  return ledger;
}

function loadTable() {
  const raw = readJson(FIXTURE);
  const cases = [["valid", true], ["invalid", false]].flatMap(([group, expected]) =>
    raw[group].map((testCase) => ({ name: testCase.name, ledger: materialize(raw.base, testCase), expected })),
  );
  return { base: raw.base, cases };
}

const { base: BASE, cases: CASES } = loadTable();

const schema = readJson(SCHEMA);
// Formats are not checked: the schema's format words are annotations here, as they are for jsonschema by default.
const ajv = new Ajv2020({ strict: false, validateFormats: false });
const schemaValidator = ajv.compile(schema);

// ledger-validation
for (const { name, ledger, expected } of CASES) {
  test(`validator matches schema on fixture table: ${name}`, () => {
    const jsVerdict = validateLedger(ledger).valid;
    const schemaVerdict = schemaValidator(clone(ledger));

    assert.equal(jsVerdict, expected, `${name}: JS validator said ${jsVerdict}, fixture says ${expected}`);
    assert.equal(schemaVerdict, expected, `${name}: JSON Schema said ${schemaVerdict}, fixture says ${expected}`);
  });
}

// ledger-validation
test("every required top level key has a missing field case", () => {
  const names = new Set(CASES.filter((testCase) => !testCase.expected).map((testCase) => testCase.name));

  const missing = schema.required.filter((key) => !names.has(`missing-${key}`));

  assert.deepEqual(missing, [], `fixture lacks a missing-field case for: ${missing}`);
});

// ledger-validation
test("every case but minimal differs from the base", () => {
  const unchanged = CASES.filter((testCase) => isDeepStrictEqual(testCase.ledger, BASE) && testCase.name !== "minimal").map((testCase) => testCase.name);

  assert.deepEqual(unchanged, [], `cases that patch nothing prove nothing: ${unchanged}`);
});

// ledger-validation
test("null stop and needs human are covered by the base", () => {
  assert.equal(BASE.stop, null, "base carries a null stop");
  assert.equal(BASE.needsHuman, null, "base carries a null needsHuman");
});
