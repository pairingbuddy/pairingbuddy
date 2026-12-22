// The wiring of the done-conditions rule (done-conditions.mjs) at the build's own finish, against the real CLI: a build
// whose task states a condition pb can check in code, and finds unmet, is not done. Its finish hands the condition, with
// what pb found, to a mend, as a red suite is handed, so the build makes it true before any review or task end.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "./pb-in-process.mjs";
import { join } from "node:path";

import { CLI, git, gitEnv, makeRepo, removeTempDirs } from "./real-cli-repo.mjs";
import { updateLedger } from "../../shared-node/ledger.mjs";

after(removeTempDirs);

const finish = (repo) => JSON.parse(execFileSync(process.execPath, [CLI, "stage", "finish"], { cwd: repo.dir, encoding: "utf8", env: gitEnv() }));

test("a build whose task's done condition is unmet does not finish: the finish hands it to a mend, with the files left", () => {
  const repo = makeRepo({ ids: [] });
  repo.write("left.py", "x = 1\n");
  git(repo.dir, "add", ".");
  git(repo.dir, "commit", "-q", "-m", "a python file the task must remove");
  updateLedger(join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json"), (ledger) => ({ ...ledger, task: "Port to node\n\n**Acceptance criteria:**\n- No `.py` file remains." }));

  const printed = finish(repo);

  assert.equal(printed.finished, false, JSON.stringify(printed));
  assert.deepEqual(printed.mend.conditions.map(({ condition, met }) => [condition, met]), [["No `.py` file remains.", false]]);
  assert.match(printed.mend.evidence, /left\.py/);
  assert.deepEqual(repo.ledger().tests.doneMends, [1], "the mend is one try of its series, which stops once it stalls");
});
