// Whether a finding a follow-up would carry still stands at the unit's head (shared-node/finding-standing.mjs): the
// symbol or code it names, looked for with git grep. Live (Gap 15): pb queued a follow-up for "Ledger
// schema drops routeBack" after a later round had removed routeBack everywhere.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { findingStanding, gitLooker, namedSymbols, standingSplit } from "../../shared-node/finding-standing.mjs";

const print = (gist, file = null) => ({ file, words: [], class: "messy", gist });

describe("the symbols a finding names", () => {
  test("a camelCase or snake_case name, and code in backticks", () => {
    assert.deepEqual(namedSymbols("Ledger schema drops routeBack the code still writes (contracts/schemas/ledger.schema.json; shared-node/ledger.mjs:193)"), ["routeBack"]);
    assert.deepEqual(namedSymbols("`writeLedger(x)` keeps max_rounds"), ["writeLedger(x)", "max_rounds"]);
  });

  test("plain words and file paths name no symbol", () => {
    assert.deepEqual(namedSymbols("the function is long (src/long_file.mjs:3)"), []);
  });
});

describe("whether a finding still stands", () => {
  test("every symbol it names gone: it no longer stands", () => {
    const standing = findingStanding(print("Ledger schema drops routeBack the code still writes"), { has: () => false });
    assert.equal(standing.stands, "no");
    assert.match(standing.why, /routeBack/);
  });

  test("a symbol it names still there: it stands", () => {
    assert.equal(findingStanding(print("drops routeBack and namedRoute"), { has: (symbol) => symbol === "namedRoute" }).stands, "yes");
  });

  test("no symbol to look for, or git that cannot answer: unclear, with why", () => {
    const none = findingStanding(print("the function is long", "src/a.mjs"), { has: () => null });
    assert.equal(none.stands, "unclear");
    assert.match(none.why, /could not tell/);
    assert.equal(findingStanding(print("drops routeBack"), { has: () => null }).stands, "unclear");
  });

  test("a split keeps what stands and what is unclear, and names what is gone", () => {
    const has = (symbol) => symbol === "keptName";
    const { standing, gone, unclear } = standingSplit([print("uses keptName"), print("drops goneName"), print("the function is long")], { has });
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

  test("a ref git does not know answers nothing", (t) => {
    const dir = repo(t, { "a.txt": "x\n" });
    const look = gitLooker(dir, "no-such-ref");
    assert.equal(look.has("x"), null);
  });
});
