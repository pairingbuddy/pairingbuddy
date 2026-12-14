// The mod runner (cli/mod-test-one.mjs over `claude plugin test`) for real, in pb's forms. About 80 s, so it is in the
// slow tier: it runs on the full suite a task ends on, not at each step. See real-runners-self-check.test.mjs.
import "./slow-tier.mjs";
import { test } from "node:test";

import { ROWS, hasClaude, runsInPbForms } from "./real-runners-fixture.mjs";

test("mod: one test alone and its own file run in pb's forms, and pass", async (t) => {
  if (!hasClaude()) {
    t.diagnostic("claude is not on PATH: the mod runner is not checked here");
    return;
  }
  await runsInPbForms(ROWS.find(({ runner_id: id }) => id === "mod"));
});
