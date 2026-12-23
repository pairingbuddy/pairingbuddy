// Scenario: no tracked file outside the changelog names the Solo flag or the old script, and the script is gone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
// Joined so that this file does not name them itself.
const FLAG = ["PAIRINGBUDDY", "SOLO"].join("_");
const SCRIPT = ["solo-buddy", "sh"].join(".");
// The record of past releases, which names what was removed.
const RECORDS = ["CHANGELOG.md"];
const isRecord = (path) => RECORDS.includes(path);

test("no tracked file outside the changelog and docs names the Solo flag or the old script, and the script is gone", () => {
  const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" })
    .split("\0")
    .filter((path) => path && !isRecord(path))
    // A file deleted but not yet staged is still listed.
    .filter((path) => existsSync(join(ROOT, path)) && lstatSync(join(ROOT, path)).isFile());

  const naming = tracked.filter((path) => {
    const text = readFileSync(join(ROOT, path), "utf8");
    return text.includes(FLAG) || text.includes(SCRIPT);
  });

  assert.ok(tracked.includes("README.md"), "the tracked files were listed");
  assert.deepEqual(naming, [], `tracked files still name ${FLAG} or ${SCRIPT}`);
  assert.equal(existsSync(join(ROOT, "scripts", SCRIPT)), false, `scripts/${SCRIPT} still exists`);
});
