// Scenario: drafts overnight (ARCHITECTURE.md, "Plan to PRs unattended"). Under auto each finished unit's pull request opens
// as a draft at once, with no human, so CI runs and the human sees every one on GitHub in the morning. The human's one
// approval at the end ("Mark all ready" in /pb-questions, pb human ready all) marks every draft of the plan ready, parents
// first. A draft the human asked to rework waits for its fix; the rest go on. Outside auto nothing changes.
import "./isolated-tmpdir.mjs";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { installGhShim, FAKE_PR_URL } from "./gh-shim-fixture.mjs";
import { makeRepo, pbWithEnv } from "./cli-repo-fixture.mjs";
import { publishableUnit, publishUnit } from "./publishable-unit-fixture.mjs";
import { CLEAN_BODY, REFUSED } from "./publish-fixture.mjs";
import { doorItems } from "../../shared-node/human-door.mjs";

const draftsFile = (repo) => join(repo.dir, ".pairingbuddy", "run", "drafts.json");
const readDrafts = (repo) => (existsSync(draftsFile(repo)) ? JSON.parse(readFileSync(draftsFile(repo), "utf8")).drafts : []);
const url = (n) => `https://github.com/example/repo/pull/${n}`;
const DRAFTS = [
  { unit: "Parent", url: url(1), branch: "feat/parent" },
  { unit: "Child", url: url(2), branch: "feat/child" },
  { unit: "Grandchild", url: url(3), branch: "feat/grandchild" },
];

function repoWithDrafts(drafts = DRAFTS) {
  const repo = makeRepo({ openTask: false });
  writeFileSync(draftsFile(repo), JSON.stringify({ drafts }));
  return repo;
}

function human(repo, ...args) {
  const gh = installGhShim();
  const result = pbWithEnv(repo, gh.env(), "human", ...args);
  return { gh, result, readied: gh.calls().filter(({ argv }) => argv[0] === "pr" && argv[1] === "ready").map(({ argv }) => argv[2]) };
}

describe("under auto each finished unit opens a draft with no human", () => {
  test("pb publish under auto opens the pull request with --draft and records it as a draft of the plan", () => {
    const unit = publishableUnit({ mode: "auto" });

    const { gh, result } = publishUnit(unit);

    assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
    assert.ok(gh.prCreates()[0].argv.includes("--draft"));
    assert.deepEqual(readDrafts(unit.repo).map(({ url: at, branch }) => ({ url: at, branch })), [{ url: FAKE_PR_URL, branch: unit.branch }]);
  });

  // The leak guard runs before the draft push, as before any push: a hit holds only that unit, and the drafts already out
  // stay as they are, for the one approval at the end.
  test("a leak finding holds only its unit's draft: nothing is pushed or opened for it, and the other drafts stand", () => {
    const unit = publishableUnit({ mode: "auto", body: `${CLEAN_BODY}\nRepro with AKIAIOSFODNN7EXAMPLE as the key.\n` });
    writeFileSync(draftsFile(unit.repo), JSON.stringify({ drafts: [DRAFTS[0]] }));

    const { gh, result } = publishUnit(unit);
    const ready = human(unit.repo, "ready", "all");

    assert.equal(result.code, REFUSED, result.stdout);
    assert.deepEqual(gh.prCreates(), []);
    assert.deepEqual(ready.readied, [url(1)], "the draft already out is marked ready");
  });

  test("outside auto the pull request opens ready, and no draft is recorded", () => {
    const unit = publishableUnit();

    const { gh, result } = publishUnit(unit);

    assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
    assert.equal(gh.prCreates()[0].argv.includes("--draft"), false);
    assert.deepEqual(readDrafts(unit.repo), []);
  });
});

describe("the one approval at the end marks every draft ready, parents first", () => {
  test("pb human ready all runs gh pr ready for each draft in the order they opened, and none is left", () => {
    const repo = repoWithDrafts();

    const { result, readied } = human(repo, "ready", "all");

    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(readied, [url(1), url(2), url(3)]);
    assert.deepEqual(readDrafts(repo), []);
  });

  test("a draft the human asked to rework waits for its fix; the others are marked ready", () => {
    const repo = repoWithDrafts();

    const held = human(repo, "ready", "rework", "Child: keep the old rounding");
    const { result, readied } = human(repo, "ready", "all");

    assert.equal(held.result.code, 0, held.result.stderr);
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(readied, [url(1), url(3)]);
    assert.deepEqual(readDrafts(repo).map(({ unit, rework }) => ({ unit, rework })), [{ unit: "Child", rework: "keep the old rounding" }]);
    assert.match(JSON.parse(result.stdout).waiting[0], /Child/);
  });

  for (const name of ["feat/child", "#2"]) {
    test(`a draft's rework names its unit by any of its names, here ${name}`, () => {
      const repo = repoWithDrafts();

      const held = human(repo, "ready", "rework", `${name}: keep the old rounding`);

      assert.equal(held.result.code, 0, held.result.stderr);
      assert.equal(JSON.parse(held.result.stdout).unit, "Child");
    });
  }

  test("with no unit open, pb status --action names the fix of the draft the human asked to rework", () => {
    const repo = repoWithDrafts();
    human(repo, "ready", "rework", "Child: keep the old rounding");

    const { stdout } = pbWithEnv(repo, {}, "status", "--action");

    assert.match(JSON.parse(stdout).action, /rework the draft https:\/\/github\.com\/example\/repo\/pull\/2 of Child[^]*keep the old rounding[^]*git switch feat\/child[^]*unit fix/);
  });

  test("a gh failure on one draft leaves it a draft and marks the rest", () => {
    const repo = repoWithDrafts();
    const gh = installGhShim();

    const result = pbWithEnv(repo, gh.env({ GH_SHIM_FAIL: `pr ready ${url(2)}` }), "human", "ready", "all");

    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(readDrafts(repo).map(({ unit }) => unit), ["Child"]);
  });

  test("with no draft there is nothing to mark ready", () => {
    const repo = repoWithDrafts([]);

    const { result, readied } = human(repo, "ready", "all");

    assert.notEqual(result.code, 0);
    assert.deepEqual(readied, []);
  });
});

describe("/pb-questions offers the drafts as one item", () => {
  test("the drafts are one item, Mark all ready, whose typed words rework one unit first", () => {
    const [item] = doorItems({ drafts: DRAFTS });

    assert.equal(item.kind, "ready");
    assert.deepEqual(item.choices.map(({ label, argv }) => [label, argv]), [["Mark all ready", ["ready", "all"]]]);
    assert.deepEqual(item.typed, ["ready", "rework"]);
    assert.match(item.summary, /3 draft pull requests/);
  });

  test("with no draft the door offers no such item", () => {
    assert.deepEqual(doorItems({ drafts: [] }), []);
  });
});
