import "./isolated-tmpdir.mjs";
// Scenario: pb's files that outlive a unit, or that another unit reads, live in the project's store: the main checkout's
// .pairingbuddy/, which every linked worktree shares (shared-node/project-store.mjs). A unit runs in a worktree of its own
// and its follow-up in another, and a worktree is removed once its unit is done, so a file kept under the unit's own root
// went with it: the rework ledger lost the rounds its follow-up goes on counting from, and the drafts, the config
// proposals and the answers kept as guidance were lost the same way. Each test writes from one unit's worktree, removes
// that worktree, and reads from another unit's. Real temp repos with real linked worktrees; synthetic records.
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { readDrafts, recordDraft } from "../../shared-node/drafts.mjs";
import { appendGuidance, guidanceIn } from "../../shared-node/gates.mjs";
import { PROJECT_RUN_FILES, projectRootOf } from "../../shared-node/project-store.mjs";
import { chainOf, readReworkLedger, recordReworkRound } from "../../shared-node/rework-ledger.mjs";
import { humanRecordOf, proposalsPathOf, readProposals } from "../../shared-node/unit-files.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

// A main checkout with one commit, and a way to add and remove a linked worktree per unit, each on a branch of its own.
function project() {
  const main = realpathSync(mkdtempSync(join(tmpdir(), "project-store-")));
  tempDirs.push(main);
  git(main, "init", "-q", "-b", "main");
  git(main, "config", "user.email", "pb@example.test");
  git(main, "config", "user.name", "pb");
  git(main, "config", "commit.gpgsign", "false");
  writeFileSync(join(main, ".gitignore"), ".pairingbuddy/\nworktrees/\n");
  git(main, "add", ".gitignore");
  git(main, "commit", "-q", "-m", "start");
  const unitTree = (name) => {
    const dir = join(main, "worktrees", name);
    git(main, "worktree", "add", "-q", "-b", name, dir);
    mkdirSync(join(dir, ".pairingbuddy", "run"), { recursive: true });
    return dir;
  };
  const remove = (dir) => git(main, "worktree", "remove", "--force", dir);
  return { main, unitTree, remove };
}

const round = (task, kind = "build") => ({ task, kind, agents: kind === "build" ? 40 : 2, findings: [], sent: [] });

describe("the project's store", () => {
  test("is the main checkout from a linked worktree, and the root itself from the main checkout or no checkout", () => {
    const { main, unitTree } = project();
    assert.equal(projectRootOf(unitTree("unit-a")), main);
    assert.equal(projectRootOf(main), main);
    const plain = realpathSync(mkdtempSync(join(tmpdir(), "project-store-plain-")));
    tempDirs.push(plain);
    assert.equal(projectRootOf(plain), plain);
  });
});

describe("the rework ledger outlives the unit's worktree", () => {
  test("a follow-up unit in another worktree reads the rounds its unit counted, after that worktree is gone", () => {
    const { main, unitTree, remove } = project();
    const first = unitTree("unit-a");
    recordReworkRound(first, { unit: "Unit A", branch: "unit-a" }, { round: round("Task 1") });
    recordReworkRound(first, { unit: "Unit A", branch: "unit-a" }, { round: round("Task 1 rework", "rework") });
    remove(first);
    const later = unitTree("unit-b");
    assert.deepEqual(chainOf(readReworkLedger(later), "Unit A").entries.map(({ task }) => task), ["Task 1", "Task 1 rework"]);
    assert.equal(existsSync(join(main, ".pairingbuddy", "run", "rework-ledger.json")), true);
  });

  test("an older pb's ledger under the unit's own root is merged into the store on first read, then removed", () => {
    const { main, unitTree } = project();
    const tree = unitTree("unit-a");
    mkdirSync(join(main, ".pairingbuddy", "run"), { recursive: true });
    writeFileSync(join(main, ".pairingbuddy", "run", "rework-ledger.json"), JSON.stringify({ units: { "Unit B": { entries: [round("Task 9")] }, "Unit A": { entries: [round("Task 1")] } } }));
    writeFileSync(join(tree, ".pairingbuddy", "run", "rework-ledger.json"), JSON.stringify({ units: { "Unit A": { entries: [round("Task 1"), round("Task 2", "rework")], followUp: "Unit A follow-up" }, "Unit A follow-up": { of: "Unit A" } } }));
    const units = readReworkLedger(tree);
    assert.deepEqual(chainOf(units, "Unit A").entries.map(({ task }) => task), ["Task 1", "Task 2"]);
    assert.equal(chainOf(units, "Unit A follow-up").origin, "Unit A");
    assert.equal(chainOf(units, "Unit A").followUp, "Unit A follow-up");
    assert.deepEqual(chainOf(units, "Unit B").entries.map(({ task }) => task), ["Task 9"]);
    assert.equal(existsSync(join(tree, ".pairingbuddy", "run", "rework-ledger.json")), false);
  });
});

describe("the drafts outlive the unit's worktree", () => {
  test("the drafts opened from two units' worktrees are one list, read from a third after both are gone", () => {
    const { unitTree, remove } = project();
    const [a, b] = [unitTree("unit-a"), unitTree("unit-b")];
    recordDraft(a, { unit: "Unit A", url: "https://example.test/pr/1", branch: "unit-a" });
    recordDraft(b, { unit: "Unit B", url: "https://example.test/pr/2", branch: "unit-b" });
    remove(a);
    remove(b);
    assert.deepEqual(readDrafts(unitTree("unit-c")).map(({ unit }) => unit), ["Unit A", "Unit B"]);
  });

  test("an older pb's drafts under the unit's own root join the store's on first read, none twice", () => {
    const { main, unitTree } = project();
    const tree = unitTree("unit-a");
    mkdirSync(join(main, ".pairingbuddy", "run"), { recursive: true });
    writeFileSync(join(main, ".pairingbuddy", "run", "drafts.json"), JSON.stringify({ drafts: [{ unit: "Unit 0", url: "https://example.test/pr/0", branch: "u0" }] }));
    writeFileSync(join(tree, ".pairingbuddy", "run", "drafts.json"), JSON.stringify({ drafts: [{ unit: "Unit 0", url: "https://example.test/pr/0", branch: "u0" }, { unit: "Unit A", url: "https://example.test/pr/1", branch: "unit-a" }] }));
    assert.deepEqual(readDrafts(tree).map(({ url }) => url), ["https://example.test/pr/0", "https://example.test/pr/1"]);
    assert.equal(existsSync(join(tree, ".pairingbuddy", "run", "drafts.json")), false);
  });
});

describe("the config proposals outlive the unit's worktree", () => {
  test("a proposal kept from one unit's worktree is read from another after it is gone", () => {
    const { main, unitTree, remove } = project();
    const first = unitTree("unit-a");
    const proposal = { kind: "proposal", n: 1, file: "test-config.json", key: "runners.unit.timeout", old: null, new: 60, reason: "slow", status: "applied", by: "pb", unit: "Unit A" };
    writeFileSync(proposalsPathOf(first), `${JSON.stringify({ proposals: [proposal] })}\n`);
    assert.equal(proposalsPathOf(first), join(main, ".pairingbuddy", "run", "proposals.json"));
    remove(first);
    assert.deepEqual(readProposals(unitTree("unit-b")).map(({ n, unit }) => [n, unit]), [[1, "Unit A"]]);
  });

  test("an older pb's proposals under the unit's own root join the store's, a taken number moved past the last one", () => {
    const { main, unitTree } = project();
    const tree = unitTree("unit-a");
    const one = (n, key) => ({ kind: "proposal", n, file: "test-config.json", key, old: null, new: 1, reason: "r", status: "applied", by: "pb", lines: { reverse: `pb human config reverse ${n}` } });
    mkdirSync(join(main, ".pairingbuddy", "run"), { recursive: true });
    writeFileSync(join(main, ".pairingbuddy", "run", "proposals.json"), JSON.stringify({ proposals: [one(1, "a"), one(2, "b")] }));
    writeFileSync(join(tree, ".pairingbuddy", "run", "proposals.json"), JSON.stringify({ proposals: [one(1, "a"), one(2, "c")] }));
    const merged = readProposals(tree);
    assert.deepEqual(merged.map(({ n, key }) => [n, key]), [[1, "a"], [2, "b"], [3, "c"]]);
    assert.equal(merged[2].lines.reverse, "pb human config reverse 3");
    assert.equal(existsSync(join(tree, ".pairingbuddy", "run", "proposals.json")), false);
  });
});

describe("the answers kept as guidance outlive the unit's worktree", () => {
  test("an answer kept as guidance in one unit's worktree is on the human's record in a later unit's", () => {
    const { main, unitTree, remove } = project();
    const first = unitTree("unit-a");
    appendGuidance(first, [{ agent: "all", timestamp: "2026-01-01T00:00:00Z", context: "answer", feedback: "Question: Which store?\nAnswer: The shared one." }]);
    remove(first);
    const later = unitTree("unit-b");
    assert.deepEqual(humanRecordOf(later, {}).map(({ said, answer }) => [said, answer]), [["Which store?", "The shared one."]]);
    assert.equal(guidanceIn(main).length, 1);
  });

  test("a worktree with guidance of its own keeps reading and writing its own", () => {
    const { main, unitTree } = project();
    const tree = unitTree("unit-a");
    writeFileSync(join(tree, ".pairingbuddy", "human-guidance.json"), JSON.stringify({ guidance: [] }));
    appendGuidance(tree, [{ agent: "all", timestamp: "2026-01-01T00:00:00Z", context: "c", feedback: "own" }]);
    assert.equal(guidanceIn(tree).length, 1);
    assert.equal(existsSync(join(main, ".pairingbuddy", "human-guidance.json")), false);
  });
});

// Guard: a file that outlives a unit is named in PROJECT_RUN_FILES, and no code joins a unit's root with its name: each
// is reached through the project's store (projectFileOf), so a new reader cannot put one back under the unit's root.
describe("every file that outlives a unit goes through the project's store", () => {
  const sources = ["shared-node", "cli", "hooks", "workflows-src"].flatMap((dir) => listSources(join(REPO, dir)));
  for (const name of PROJECT_RUN_FILES) {
    test(`${name} is never joined under a root's run/ outside the store`, () => {
      const literal = new RegExp(`["'\`]run["'\`]\\s*,\\s*["'\`]${name.replace(".", "\\.")}["'\`]|run/${name.replace(".", "\\.")}["'\`]`);
      const offenders = sources.filter((file) => !file.endsWith("project-store.mjs") && literal.test(readFileSync(file, "utf8")));
      assert.deepEqual(offenders, []);
    });
  }

  test("the owners resolve their file through the store", () => {
    for (const owner of ["drafts.mjs", "rework-ledger.mjs", "unit-files.mjs"]) {
      const text = readFileSync(join(REPO, "shared-node", owner), "utf8");
      assert.match(text, /projectFileOf\(/, owner);
      assert.doesNotMatch(text, /join\(root, "\.pairingbuddy", "run", (DRAFTS_FILE|REWORK_LEDGER_FILE|PROPOSALS_FILE)\)/, owner);
    }
  });
});

function listSources(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : listSources(path);
    return /\.(mjs|js|ts)$/.test(entry.name) && !/\.test\./.test(entry.name) ? [path] : [];
  });
}
