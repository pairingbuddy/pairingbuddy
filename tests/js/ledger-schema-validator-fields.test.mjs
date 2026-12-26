import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateLedger } from "../../shared-node/ledger.mjs";

const schema = JSON.parse(readFileSync(new URL("../../contracts/schemas/ledger.schema.json", import.meta.url), "utf8"));

// Every field name the validator looks for on a ledger: it asks an empty one about each.
function fieldsLookedFor() {
  const names = new Set();
  validateLedger(new Proxy({}, {
    getOwnPropertyDescriptor(target, name) {
      names.add(name);
      return undefined;
    },
  }));
  return names;
}

const isAccepted = (name) => !validateLedger({ [name]: null }).errors.some((error) => error.path === name && error.message === "is not allowed");

test("ledger schema and validator accept the same top-level fields", () => {
  const declared = Object.keys(schema.properties);

  const lookedFor = fieldsLookedFor();

  const accepted = [...new Set([...declared, ...lookedFor])].filter(isAccepted);

  // A validator that stops asking this way would leave its own extra fields unseen.
  assert.deepEqual(declared.filter((name) => !lookedFor.has(name)), []);
  assert.deepEqual(accepted.sort(), declared.sort());
});
