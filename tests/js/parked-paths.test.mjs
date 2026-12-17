// A parked unit's files move to .pairingbuddy/parked/<id>/.pairingbuddy/run/, so every path its question or answer text
// shows must name that copy, not the root's run/ (live, 2026-12-16: T12c1's publish ask said "Full description:
// <repo>/.pairingbuddy/run/pr-body.md", a file that did not exist; T9a's and T9b's said the same). The stored text keeps
// the run/ paths, so a unit taken up again reads them as they stand. One rule maps them: parkedPaths.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { KNOWN_FILE } from "../../shared-node/config-known.mjs";
import { gateQuestion } from "../../shared-node/gates.mjs";
import { parkedPaths, staysInRun } from "../../shared-node/parked-paths.mjs";
import { parkedWait } from "../../shared-node/parked-view.mjs";

const ID = "009-t12c1";
const PARKED_RUN = `/repo/.pairingbuddy/parked/${ID}/.pairingbuddy/run`;

describe("parkedPaths maps a run/ path to the parked unit's copy", () => {
  for (const name of ["pr-body.md", "question.md", "fix.diff", "pr-lint.json", "task/ledger.json", "task/artifacts/review.r1.json"]) {
    test(name, () => {
      assert.equal(parkedPaths(`See /repo/.pairingbuddy/run/${name}.`, ID), `See ${PARKED_RUN}/${name}.`);
    });
  }

  test("a path relative to the repo", () => {
    assert.equal(parkedPaths("where: .pairingbuddy/run/pr-body.md", ID), `where: .pairingbuddy/parked/${ID}/.pairingbuddy/run/pr-body.md`);
  });

  test("the unit's task.json, which goes with it", () => {
    assert.equal(parkedPaths("/repo/.pairingbuddy/task.json", ID), `/repo/.pairingbuddy/parked/${ID}/.pairingbuddy/task.json`);
  });

  test("every path in the text, and in every string of an object", () => {
    const text = "Full description: /repo/.pairingbuddy/run/pr-body.md\n+ 2 more: /repo/.pairingbuddy/run/question.md";
    assert.deepEqual(parkedPaths({ question: { question: text, options: [{ label: "publish" }] }, n: 1, none: null }, ID), {
      question: { question: `Full description: ${PARKED_RUN}/pr-body.md\n+ 2 more: ${PARKED_RUN}/question.md`, options: [{ label: "publish" }] },
      n: 1,
      none: null,
    });
  });
});

describe("parkedPaths leaves a path that does not move with the unit as it is", () => {
  for (const name of ["home-repo.json", "config-proposals.json", KNOWN_FILE, "jobs/j1.json", "stop-notice-r1.json"]) {
    test(`run/${name} stays in the root's run/`, () => {
      assert.equal(parkedPaths(`/repo/.pairingbuddy/run/${name}.`, ID), `/repo/.pairingbuddy/run/${name}.`);
    });
  }

  for (const path of ["/repo/.pairingbuddy/reports/r1/report.html", "/repo/.pairingbuddy/test-config.json", "run/pr-body.md changed"]) {
    test(path, () => assert.equal(parkedPaths(path, ID), path));
  }

  test("a path already under the parked unit is not mapped twice", () => {
    assert.equal(parkedPaths(`${PARKED_RUN}/pr-body.md`, ID), `${PARKED_RUN}/pr-body.md`);
    assert.equal(parkedPaths(parkedPaths("/repo/.pairingbuddy/task.json", ID), ID), `/repo/.pairingbuddy/parked/${ID}/.pairingbuddy/task.json`);
  });
});

test("the files the run keeps when a unit parks are the ones staysInRun names, the config record included", () => {
  assert.equal(staysInRun(KNOWN_FILE), true);
  assert.equal(staysInRun("pr-body.md"), false);
});

describe("a parked unit's ask names the parked copy of every file it points at", () => {
  const POLICY = "the gate policy is default, not auto";

  test("the publish ask's Full description", () => {
    const question = gateQuestion("G:publish", { reason: POLICY, facts: { title: "T12c1", body: "## Summary\n\nGuardian and solo progress.\n", bodyAt: "/repo/.pairingbuddy/run/pr-body.md" }, fullAt: "/repo/.pairingbuddy/run/question.md" });

    const { ask } = parkedWait({ id: ID, unit: "T12c1", kind: "publish" }, { needsHuman: { gate: "G:publish", question } });

    assert.match(ask, new RegExp(`Full description: ${PARKED_RUN}/pr-body\\.md`));
    assert.doesNotMatch(ask, /\/repo\/\.pairingbuddy\/run\//);
  });

  test("a decision's reason and question", () => {
    const needsHuman = { gate: "G:task-end", reason: "a fix is proposed in /repo/.pairingbuddy/run/fix.diff", question: { question: "Keep it? Full question: /repo/.pairingbuddy/run/question.md", options: [{ label: "approve" }] } };

    const { ask } = parkedWait({ id: ID, unit: "T12c1", kind: "decision" }, { needsHuman });

    assert.match(ask, new RegExp(`${PARKED_RUN}/fix\\.diff`));
    assert.match(ask, new RegExp(`${PARKED_RUN}/question\\.md`));
    assert.doesNotMatch(ask, /\/repo\/\.pairingbuddy\/run\//);
  });

  test("a stop's reason, and the failure pb set a unit aside for", () => {
    const stopped = parkedWait({ id: ID, unit: "T12c1", kind: "decision" }, { stop: { reason: "the step broke: see /repo/.pairingbuddy/run/task/step.log" } });
    const aside = parkedWait({ id: ID, unit: "T12c1", kind: "decision", held: true, failure: "the runner left /repo/.pairingbuddy/run/task/crash.json" }, {});

    assert.match(stopped.ask, new RegExp(`${PARKED_RUN}/task/step\\.log`));
    assert.match(aside.ask, new RegExp(`${PARKED_RUN}/task/crash\\.json`));
  });
});
