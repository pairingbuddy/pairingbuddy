// Whether a finding a follow-up would carry still stands at the unit's head (shared-node/finding-standing.mjs): the
// symbols its reviewer declared it is about (a lens finding's `symbols`, kept on its print), looked for with git grep. pb
// never guesses symbols from a finding's words. Live (Gap 15): pb queued a follow-up for "Ledger schema drops routeBack"
// after a later round had removed routeBack everywhere.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { findingStanding, gitLooker, standingSplit } from "../../shared-node/finding-standing.mjs";
import { findingPrint } from "../../shared-node/rework-limits.mjs";

const print = (gist, symbols, file = null) => ({ file, words: [], class: "messy", gist, ...(symbols === undefined ? {} : { symbols }) });

describe("the symbols a finding is about are declared", () => {
  test("a finding's print keeps the symbols its reviewer declared, and none when it declared none", () => {
    assert.deepEqual(findingPrint({ title: "drops routeBack", claim: "x", where: "a.mjs", severity: "medium", symbols: ["routeBack", " ", 3] }).symbols, ["routeBack"]);
    assert.equal(findingPrint({ title: "Ledger schema drops routeBack the code still writes", claim: "x", where: "a.mjs", severity: "medium" }).symbols, undefined, "never guessed from its words");
  });
});

describe("whether a finding still stands", () => {
  test("every symbol it declares gone: it no longer stands", () => {
    const standing = findingStanding(print("Ledger schema drops routeBack the code still writes", ["routeBack"]), { has: () => false });
    assert.equal(standing.stands, "no");
    assert.match(standing.why, /routeBack/);
  });

  test("a symbol it declares still there: it stands", () => {
    assert.equal(findingStanding(print("drops two names", ["routeBack", "namedRoute"]), { has: (symbol) => symbol === "namedRoute" }).stands, "yes");
  });

  test("no symbol declared, or git that cannot answer: unclear, with why, so it is still queued", () => {
    const none = findingStanding(print("drops routeBack", undefined, "src/a.mjs"), { has: () => false });
    assert.equal(none.stands, "unclear");
    assert.match(none.why, /could not tell/);
    assert.equal(findingStanding(print("drops routeBack", ["routeBack"]), { has: () => null }).stands, "unclear");
  });

  test("a split keeps what stands and what is unclear, and names what is gone", () => {
    const has = (symbol) => symbol === "keptName";
    const { standing, gone, unclear } = standingSplit([print("uses keptName", ["keptName"]), print("drops goneName", ["goneName"]), print("the function is long")], { has });
    assert.deepEqual(standing.map(({ gist }) => gist), ["uses keptName", "the function is long"]);
    assert.deepEqual(gone.map(({ print: { gist } }) => gist), ["drops goneName"]);
    assert.deepEqual(unclear.map(({ print: { gist } }) => gist), ["the function is long"]);
  });
});

describe("looking in git at a ref", () => {
  function repo(t, files) {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "pb-standing-")));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const git = (...args) => spawnSync("git", args, { cwd: dir, encoding: "utf8" });
    git("init", "-q", "-b", "main");
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
    git("add", ".");
    git("-c", "user.email=t@example.com", "-c", "user.name=T", "-c", "commit.gpgsign=false", "commit", "-q", "-m", "init");
    return dir;
  }

  test("finds a symbol at the ref, and says when it is gone", (t) => {
    const dir = repo(t, { "src/a.mjs": "export const namedRoute = 1;\n" });
    const look = gitLooker(dir, "HEAD");
    assert.equal(look.has("namedRoute"), true);
    assert.equal(look.has("routeBack"), false);
  });

  // Live: a follow-up carried three findings on a test file the unit had deleted in a later commit, each "could not tell".
  test("a finding on a file a later commit deleted no longer stands; one on a file still there with no symbol stays unclear", (t) => {
    const dir = repo(t, { "orders.py": "def total():\n    pass\n", "tests/test_orders.py": "def test_total():\n    pass\n" });
    spawnSync("git", ["rm", "-q", "tests/test_orders.py"], { cwd: dir });
    spawnSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=T", "-c", "commit.gpgsign=false", "commit", "-q", "-m", "drop"], { cwd: dir });
    const { standing, gone, unclear } = standingSplit([print("the test repeats its setup", undefined, "tests/test_orders.py"), print("total is long", undefined, "orders.py")], gitLooker(dir, "HEAD"));
    assert.deepEqual(gone.map(({ print: { gist }, why }) => [gist, why]), [["the test repeats its setup", "tests/test_orders.py is gone"]]);
    assert.deepEqual(standing.map(({ gist }) => gist), ["total is long"]);
    assert.match(unclear[0].why, /names no symbol/);
  });

  test("a ref git does not know answers nothing", (t) => {
    const dir = repo(t, { "a.txt": "x\n" });
    const look = gitLooker(dir, "no-such-ref");
    assert.equal(look.has("x"), null);
    assert.equal(look.holds("a.txt"), null);
  });
});
