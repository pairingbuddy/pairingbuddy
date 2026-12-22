// pb never asks the human to approve or refuse something without showing, in plain words, what it is and why. One
// function (shared-node/approval-summary.mjs) builds that summary from the stored record, and every place that hands the
// human an approval line shows it with the line: pb status --action, the publish gate's ask, the report, the pane's FOR
// YOU row, /pb-questions (mod tests) and pb human config show. Live, 2026-12-22: "apply the runner change:
// !pb human config apply 1" with nothing on screen saying what the change was.
import "./isolated-tmpdir.mjs";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { approvalSummary } from "../../shared-node/approval-summary.mjs";
import { pendingProposals } from "../../shared-node/human-queue.mjs";
import { forYou } from "../../shared-node/needs-you.mjs";
import { renderReport } from "../../shared-node/report.mjs";
import { makeRepo, pb } from "./cli-repo-fixture.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

// A synthetic runner proposal, as pb config propose stores it.
const runner = { name: "web", command: "npm run test:web", test_directory: "web/tests", file_pattern: "*.test.ts", files_form: "paths" };
const proposal = {
  kind: "proposal",
  n: 1,
  file: "test-config.json",
  key: "runners.frontend",
  old: null,
  new: runner,
  reason: "the frontend tests need their own runner",
  status: "pending",
  at: "2026-12-22T09:00:00.000Z",
  lines: { apply: "!.pairingbuddy/bin/pb human config apply 1", refuse: "!.pairingbuddy/bin/pb human config refuse 1" },
};
const SUMMARY = "test-config.json › runners.frontend: nothing → npm run test:web, in web/tests, files *.test.ts. Why: the frontend tests need their own runner";

describe("the one summary of what an approval does", () => {
  test("a config proposal reads as file › key: old → new, in short form, with its reason", () => {
    assert.equal(approvalSummary(proposal), SUMMARY);
  });

  test("a plain value and a list read as themselves", () => {
    assert.equal(approvalSummary({ file: "git-config.json", key: "pr.title_template", old: "{type}: {summary}", new: "KEY-1 {summary}", reason: "the ticket key first" }), "git-config.json › pr.title_template: {type}: {summary} → KEY-1 {summary}. Why: the ticket key first");
    assert.equal(approvalSummary({ file: "test-config.json", key: "lint_commands", old: [], new: ["npm run lint", "npm run typecheck"], reason: "run the checks" }), "test-config.json › lint_commands: none → npm run lint, npm run typecheck. Why: run the checks");
  });

  test("a base step says what pb pushes and why", () => {
    const state = { branch: "feat/cart", trunk: "main", remote: "origin" };
    assert.equal(approvalSummary({ step: "create", ...state }), "The plan builds on feat/cart, which origin does not have yet: pb creates feat/cart from main and pushes it to origin");
    assert.equal(approvalSummary({ step: "land", ...state }), "Every code task of the plan is done: pb opens the pull request from feat/cart into main, for the human to review and merge");
  });
});

describe("a pending proposal shows its summary everywhere it asks", () => {
  test("the queue's reader carries it", () => {
    assert.deepEqual(pendingProposals({ questions: [proposal] }), [{ n: 1, summary: SUMMARY, apply: proposal.lines.apply, refuse: proposal.lines.refuse }]);
  });

  test("the FOR YOU count asks for it, with its summary", () => {
    const shown = forYou({ questions: [proposal] });
    assert.equal(shown.need, 1);
    assert.deepEqual(shown.approvals, [SUMMARY]);
  });

  test("the report's NEEDS YOU shows it with both lines", () => {
    const html = renderReport({ ledger: { configWaits: pendingProposals({ questions: [proposal] }) }, spawns: [] });
    assert.ok(html.includes("test-config.json › runners.frontend: nothing → npm run test:web"), html);
  });

  test("pb status --action and pb human config show print it, and show writes nothing", () => {
    const repo = makeRepo({ configGlobs: [] });
    const queue = join(repo.dir, ".pairingbuddy", "run", "plan-questions.json");
    writeFileSync(queue, JSON.stringify({ questions: [proposal] }));

    const action = pb(repo, "status", "--action");
    const shown = pb(repo, "human", "config", "show");
    const one = pb(repo, "human", "config", "show", "1");

    assert.ok(action.stdout.includes(SUMMARY), action.stdout);
    assert.equal(shown.code, 0, shown.stderr);
    assert.deepEqual(JSON.parse(shown.stdout).pending, [{ n: 1, summary: SUMMARY, apply: proposal.lines.apply, refuse: proposal.lines.refuse }]);
    assert.equal(JSON.parse(one.stdout).pending.length, 1);
    assert.deepEqual(JSON.parse(readFileSync(queue, "utf8")), { questions: [proposal] }, "show only reads");
  });

  test("pb config propose hands the session the summary to show with both lines", () => {
    const repo = makeRepo({ configGlobs: [] });
    const { stdout } = pb(repo, "config", "propose", "git-config.json", "pr.title_template", "KEY-1 {summary}", "--reason", "the ticket key first");
    const { summary, next } = JSON.parse(stdout);
    assert.equal(summary, "git-config.json › pr.title_template: {type}: {summary} → KEY-1 {summary}. Why: the ticket key first");
    assert.ok(next.includes(summary), next);
  });
});

// Every source that builds an approval line builds its summary in the same statement: an apply or refuse line rides with
// the summary field, and a base or cut-test line with approvalSummary.
describe("no approval line without its summary", () => {
  const sources = ["cli", "shared-node", "mod", "hooks", "workflows-src"].flatMap((dir) =>
    readdirSync(join(ROOT, dir), { recursive: true })
      .filter((name) => /\.(mjs|ts|tsx)$/.test(name) && !/\.test\./.test(name) && !name.startsWith("testing/"))
      .map((name) => join(dir, name)),
  );
  const LINE = /humanCommand\([^)]*`(?:config (?:apply|refuse)|base|cut-test)\b|\$\{(?:escape\()?(?:apply|refuse|[\w.?]*lines\??\.(?:apply|refuse))\)?\}/;
  const statements = (text) => text.split(/;\n|\n\n/);

  test("each such statement holds the summary", () => {
    const bare = sources.flatMap((file) => statements(readFileSync(join(ROOT, file), "utf8")).filter((s) => LINE.test(s) && !/approvalSummary\(|\bsummary\b/.test(s)).map((s) => `${file}: ${s.trim().slice(0, 160)}`));
    assert.deepEqual(bare, []);
  });

  test("the check finds the lines it guards", () => {
    const found = sources.filter((file) => statements(readFileSync(join(ROOT, file), "utf8")).some((s) => LINE.test(s)));
    for (const file of ["cli/pb.mjs", "shared-node/next-action.mjs", "shared-node/gates.mjs", "shared-node/report.mjs"]) assert.ok(found.includes(file), file);
  });
});
