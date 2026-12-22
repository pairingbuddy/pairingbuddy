// pb status --action never tells the session to run a finishing verb that pb has just refused on the same state (T11w,
// 2026-12-11: status and the stop hook said "run pb publish" for 18 hours while publish refused each time). After such a
// refusal, status names the refusal and its route instead, the stop hook lets the turn end, and the views say WAITING
// with the real reason. Once the state moves (the ledger, HEAD or the tree), status names the verb again.
import "./isolated-tmpdir.mjs";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

import { readRun } from "../../shared-node/next-action.mjs";
import { HUMAN_LINE, withHumanWait } from "../../shared-node/human-wait.mjs";
import { alertKind, WAITING } from "../../shared-node/glance.mjs";
import { ROOT } from "./cli-repo-fixture.mjs";
import { publishableUnit, publishUnit, statusAction } from "./publishable-unit-fixture.mjs";


// Each finishing verb status can name, with a state where that verb refuses and nothing the refusal changes. task end is
// in pb-task-end.test.mjs (its own repo fixture); run open --kind publish is named only when its own checks pass
// (unitReadyToPublish), so it never refuses on the state status read.
const FAMILY = {
  publish: {
    verb: /publish\b/,
    make: () => {
      const unit = publishableUnit();
      execFileSync("git", ["switch", "-q", "-c", "elsewhere"], { cwd: unit.repo.dir });
      return unit;
    },
    refuse: (unit) => publishUnit(unit).result,
    clear: (unit) => execFileSync("git", ["switch", "-q", unit.branch], { cwd: unit.repo.dir }),
    repo: (unit) => unit.repo,
  },
};

describe("a refused finishing verb is not named again on the same state", { concurrency: 4 }, () => {
  for (const [name, { verb, make, refuse, clear, repo: repoOf }] of Object.entries(FAMILY)) {
    test(`${name}: status names the refusal, not the verb, until the state moves`, () => {
      const made = make();
      const repo = repoOf(made);
      assert.match(statusAction(repo), verb, `before the refusal status names ${name}`);

      const refused = refuse(made);
      assert.notEqual(refused.code, 0, `${name} refuses: ${refused.stdout}`);

      const action = statusAction(repo);
      assert.doesNotMatch(action, new RegExp(`Run (?:node )?\\S*pb(?:\\.mjs)? ${name}`), `status does not send the session back to a refusal: ${action}`);
      assert.match(action, /refused/, "status says the verb was refused");
      assert.match(action, /checked-out branch is elsewhere/, `status carries the refusal's own reason and route: ${action}`);
      assert.equal(readRun(ROOT, repo.dir).humanHolds, true, "the stop hook lets the turn end");

      clear(made);
      assert.match(statusAction(repo), verb, "once the state moves, status names the verb again");
      assert.equal(existsSync(join(repo.dir, ".pairingbuddy", "run", "human-wait.json")), false, "and the kept refusal is gone, so the views stop saying WAITING");
      assert.equal(readRun(ROOT, repo.dir).humanHolds, false);
    });
  }
});

describe("the views read a refusal on the same state as WAITING with its reason", () => {
  const refusal = { verb: "publish", message: "the tree has uncommitted files: x.txt. Commit them in a task, or remove them, then run pb publish again", lines: [], seq: 9, at: "2026-12-11T07:00:00.000Z" };

  test("same ledger seq: waiting, with the refusal as the reason", () => {
    const read = withHumanWait({ seq: 9, stop: null, needsHuman: null }, { refusal });

    assert.equal(read.needsHuman.gate, HUMAN_LINE);
    assert.equal(read.needsHuman.why, "pb publish refused and would refuse again");
    assert.equal(read.needsHuman.detail, refusal.message);
    assert.equal(alertKind(read), WAITING);
  });

  test("the ledger moved on: no wait", () => {
    const read = withHumanWait({ seq: 10, stop: null, needsHuman: null }, { refusal });

    assert.equal(read.needsHuman, null);
  });
});
