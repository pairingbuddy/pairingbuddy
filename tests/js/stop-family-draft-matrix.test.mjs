import "./isolated-tmpdir.mjs";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { blockOf, runScript } from "./harness.mjs";
import { ROOT, agents } from "./real-cli-repo.mjs";
import { env } from "./cli-repo-fixture.mjs";
import { installGhShim } from "./gh-shim-fixture.mjs";
import { BAD_TITLE, CLEAN_BODY, CLEAN_TITLE, HYPE_BODY, publishTaskType, repoWithDrafts } from "./publish-fixture.mjs";
import { readLedger } from "../../shared-node/ledger.mjs";

// The stop family in the PR draft: the built pr-draft stage runs against the real CLI (pr lint, rollback --artifact,
// snapshot, stage finish) in a repo with an open unit and a local bare remote, with a gh stand-in first on PATH, so
// nothing reaches GitHub. The queue scripts the drafter's tries (the first draft, then each redraft), then it writes a
// clean one. The invariant: the stage finishes, or stops only for what the human must clear, in plain words.
const STAGE_SCRIPT = join(ROOT, "workflows", "pr-draft.js");
const REPO_LABELS = ["area:cli", "docs"];
const CLAIM = { rule: "unsupported claim", severity: "medium", kind: "fix-here", title: "A claim the diff does not show", claim: "The body claims a speed-up nothing measures.", where: "pr-body.md" };

const draft = (over = {}) => ({ ambiguity: "", title: CLEAN_TITLE, body: CLEAN_BODY, labels: [], base: "main", coordination: null, drafter_notes: "", ...over });

// The drafter's outcomes, for the first draft and each redraft alike.
const DRAFTS = {
  badTitle: () => draft({ title: BAD_TITLE }),
  hype: () => draft({ body: HYPE_BODY }),
  emptyBody: () => draft({ body: "" }),
  missingLabel: () => draft({ labels: ["area:api-docs"] }),
  none: () => null,
};

// Stops only the human can clear. A drafter that never returns anything usable on every try of a step is one: none here.
const allowedStop = () => false;

function draftRepo() {
  const { repo } = repoWithDrafts({ titles: {}, body: CLEAN_BODY, ledger: { kind: "publish", taskType: "publish", stage: { name: "pr-draft", status: "active", runId: "r1", attempt: 1, startedAt: null } } });
  const artifacts = join(repo.dir, ".pairingbuddy", "run", "task", "artifacts");
  mkdirSync(artifacts, { recursive: true });
  return {
    dir: repo.dir,
    artifact: (key, content) => writeFileSync(join(artifacts, `${key}.json`), JSON.stringify({ pb_key: key, ...content })),
    ledger: () => readLedger(join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json")),
  };
}

async function runCase({ queue, lensFinds = false }) {
  const repo = draftRepo();
  const gh = installGhShim();
  const runEnv = env(gh.env({ GH_SHIM_LABELS: JSON.stringify(REPO_LABELS), PAIRINGBUDDY_GATE_POLICY: undefined }));
  const left = [...queue];
  let firstLens = null;
  const act = (role, key, prompt) => {
    if (role === "draft-pull-request") return left.length > 0 ? DRAFTS[left.shift()]() : draft();
    if (role === "lens") {
      const lens = JSON.parse(blockOf(prompt, "lens"));
      firstLens ??= lens;
      return { ambiguity: null, not_checked: null, findings: lensFinds && lens === firstLens && !key.includes(".r2.") ? [CLAIM] : [] };
    }
    if (role === "refuter") return { finding_id: /^Finding id: (.+)$/m.exec(prompt)[1], verdict: "survives", reason: "it is there", ambiguity: null, not_checked: null };
    if (role === "course-checker") return { finding_id: JSON.parse(blockOf(prompt, "findings"))[0].id, verdict: "better", mistake: "none", what_went_wrong: "" };
    throw new Error(`unexpected agent ${role}`);
  };
  const { result } = await runScript(STAGE_SCRIPT, { args: { attempt: 1, pluginRoot: ROOT, task: { description: "Add an export button" } }, agent: agents(repo, act, runEnv) });
  const ledger = repo.ledger();
  const label = `${queue.join(" → ") || "-"}${lensFinds ? " (a lens finds a claim)" : ""}`;
  if (ledger.stop !== null) {
    assert.ok(allowedStop(queue, ledger.stop), `${label}: a stop pb could have recovered from: ${JSON.stringify(ledger.stop)}`);
    return;
  }
  assert.equal(result.stopReason ?? null, null, `${label}: the stage stopped with no stop in the ledger`);
  assert.equal(ledger.stage.status, "done", `${label}: the stage did not finish: ${JSON.stringify(result.runner?.result ?? result.lint?.result ?? result)}`);
  assert.deepEqual(gh.prCreates(), [], "a draft opens nothing on GitHub");
}

const OUTCOMES = Object.keys(DRAFTS);
const FULL = process.env.PB_MATRIX === "full";
const pairs = OUTCOMES.flatMap((a) => OUTCOMES.map((b) => [a, b]));
const CASES = [
  { queue: [] },
  { queue: [], lensFinds: true },
  ...OUTCOMES.map((o) => ({ queue: [o] })),
  ...(FULL ? pairs : pairs.filter((_, i) => i % 6 === 0)).map((queue) => ({ queue })),
  ...OUTCOMES.map((o) => ({ queue: [null, o].filter(Boolean), lensFinds: true })),
];

describe("the stop family in the PR draft: a drafter that stumbles still lets the draft stage finish", { concurrency: 8 }, () => {
  for (const spec of CASES) test(`${spec.queue.join(" → ") || "clean"}${spec.lensFinds ? ", a lens finds a claim" : ""} → done`, () => runCase(spec));
});
