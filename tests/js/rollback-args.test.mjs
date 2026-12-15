// The words pb rollback and the gate both accept (parseRollbackArgs in shared-node/checkpoint.mjs), with no repo.
// pb-rollback.test.mjs keeps the CLI wiring: bad words exit 2 with the usage and touch nothing.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { parseRollbackArgs } from "../../shared-node/checkpoint.mjs";

const FIX_KEY = "code-tdd.fix.g1.r2.a1";

describe("pb rollback's words (the rule, with no repo)", () => {
  test("--from <key>, with an optional --artifact and then an optional --unjudged before it", () => {
    assert.deepEqual(parseRollbackArgs(["--from", FIX_KEY]), { artifactForm: false, unjudged: false, key: FIX_KEY });
    assert.deepEqual(parseRollbackArgs(["--artifact", "--from", FIX_KEY]), { artifactForm: true, unjudged: false, key: FIX_KEY });
    assert.deepEqual(parseRollbackArgs(["--unjudged", "--from", FIX_KEY]), { artifactForm: false, unjudged: true, key: FIX_KEY });
    assert.deepEqual(parseRollbackArgs(["--artifact", "--unjudged", "--from", FIX_KEY]), { artifactForm: true, unjudged: true, key: FIX_KEY });
  });

  test("bad arguments give no form: a usage error", () => {
    const argLists = [
      [],
      ["--from"],
      ["--from", "not a key"],
      ["--from", FIX_KEY, "extra"],
      ["--artifact"],
      ["--from", FIX_KEY, "--artifact"],
      ["--force", "--from", FIX_KEY],
      ["--to", FIX_KEY],
      ["--unjudged", "--artifact", "--from", FIX_KEY],
    ];
    for (const args of argLists) assert.equal(parseRollbackArgs(args), null, JSON.stringify(args));
  });
});
