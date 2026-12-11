import "./isolated-tmpdir.mjs";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { divergeRemote, installPrePushHook, ledgerFile, publishableUnit, publishUnit } from "./publishable-unit-fixture.mjs";

// The stop family at publish: pb publish runs for real on an approved unit, against a local bare remote, with a gh
// stand-in first on PATH, so nothing reaches GitHub. One or two things go wrong first; the session then does what the
// refusal says (pb's own next action), and publishes again. The invariant: the unit is published, or pb stops only for
// a decision that is the human's (an approval it voided, a cap it reached), said in plain words, and a refusal never
// hands the human a command the session could run.
const REPO_LABELS = JSON.stringify(["area:cli", "docs"]);
const HUMAN_WORDS = /ask the human|the human (?:types|runs)|tell the human/i;

const EVENTS = {
  // gh fails to open the PR once.
  ghFailsOnce: { env: (n) => (n === 1 ? { GH_SHIM_FAIL: "pr create" } : {}) },
  // The repo's pre-push hook refuses once.
  prePushRefusesOnce: { setup: (unit) => installPrePushHook(unit.repo, "once=$(git rev-parse --git-common-dir)/pushed-once; [ -f \"$once\" ] && exit 0; touch \"$once\"; echo 'lint failed' >&2; exit 1") },
  // The draft asks for a label the repo lacks.
  missingLabel: { unit: { labels: ["area:api-docs"] } },
  // A commit after the last task ended, so no full suite ran on HEAD.
  commitAfterTask: { unit: { unrecordedCommit: true } },
  // The unit branch's remote copy moved on.
  remoteDiverged: { setup: (unit) => divergeRemote(unit.repo, unit.branch) },
  // A file left uncommitted.
  dirtyTree: { unit: { dirty: true } },
};

const readLedger = (repo) => JSON.parse(readFileSync(ledgerFile(repo), "utf8"));

async function runCase(names) {
  const unitOptions = Object.assign({}, ...names.map((name) => EVENTS[name].unit ?? {}));
  const unit = publishableUnit({ ...unitOptions });
  for (const name of names) EVENTS[name].setup?.(unit);
  let result;
  for (let n = 1; n <= 3; n += 1) {
    const extra = Object.assign({ GH_SHIM_LABELS: REPO_LABELS }, ...names.map((name) => EVENTS[name].env?.(n) ?? {}));
    ({ result } = publishUnit(unit, extra));
    if (result.code === 0) return;
    const stop = readLedger(unit.repo).stop;
    if (stop !== null) {
      // Someone else pushed to the unit branch: whose commits stand is the human's call.
      assert.match(stop.why ?? "", /has commits this unit does not/, `${names.join(" + ")}: a stop pb could have recovered from: ${JSON.stringify(stop)}`);
      return;
    }
    assert.doesNotMatch(result.stderr, HUMAN_WORDS, `${names.join(" + ")}: try ${n} hands the human what the session could do: ${result.stderr}`);
    // A refusal that names the session's own next step ends the case: the session does that step, not a blind retry.
    if (/then run pb publish again|pb status --action|sent back|goes back/i.test(result.stderr)) return;
  }
  assert.fail(`${names.join(" + ")}: still not published after three tries: ${result.stderr}`);
}

const FULL = process.env.PB_MATRIX === "full";
const names = Object.keys(EVENTS);
const pairs = names.flatMap((a, i) => names.slice(i + 1).map((b) => [a, b]));
const CASES = [...names.map((n) => [n]), ...(FULL ? pairs : pairs.filter((_, i) => i % 3 === 0))];

describe("the stop family at publish: what goes wrong before a publish never needs the human for the session's work", { concurrency: 8 }, () => {
  for (const events of CASES) test(events.join(" + "), () => runCase(events));
});

