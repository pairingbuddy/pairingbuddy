// pb never asks the human to approve, keep or reverse something without showing, in plain words, what it is and why. One
// function (shared-node/approval-summary.mjs) builds that summary from the stored record, and every place that shows the
// human a change pb made or a step to approve shows it: pb config propose, the publish gate's end review, the report,
// /pb-questions (mod tests) and pb human config show. Live, 2026-12-22: "apply the runner change:
// !pb human config apply 1" with nothing on screen saying what the change was.
import "./isolated-tmpdir.mjs";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { approvalSummary } from "../../shared-node/approval-summary.mjs";
import { pbConfigChanges } from "../../shared-node/human-queue.mjs";
import { forYou } from "../../shared-node/needs-you.mjs";
import { renderReport } from "../../shared-node/report.mjs";
import { makeRepo, pb } from "./cli-repo-fixture.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

// A synthetic runner change, as pb config propose stores it once applied.
const runner = { name: "web", command: "npm run test:web", test_directory: "web/tests", file_pattern: "*.test.ts", files_form: "paths" };
const proposal = {
  kind: "proposal",
  n: 1,
  file: "test-config.json",
  key: "runners.frontend",
  old: null,
  new: runner,
  reason: "the frontend tests need their own runner",
  status: "applied",
  by: "pb",
  at: "2026-12-22T09:00:00.000Z",
  lines: { reverse: "!.pairingbuddy/bin/pb human config reverse 1" },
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

describe("a config change pb made shows its summary everywhere the end review shows it", () => {
  test("the queue's reader carries it", () => {
    assert.deepEqual(pbConfigChanges({ questions: [proposal] }), [{ n: 1, summary: SUMMARY, reverse: proposal.lines.reverse }]);
  });

  test("FOR YOU asks nothing for it mid-run: pb applied it", () => {
    assert.equal(forYou({ questions: [proposal] }).need, 0);
  });

  test("the report shows it with the line that reverses it", () => {
    const html = renderReport({ unit: { questions: [proposal] }, spawns: [] });
    assert.ok(html.includes("test-config.json › runners.frontend: nothing → npm run test:web"), html);
  });

  test("pb human config show prints it, and writes nothing", () => {
    const repo = makeRepo({ configGlobs: [] });
    const store = join(repo.dir, ".pairingbuddy", "run", "proposals.json");
    writeFileSync(store, JSON.stringify({ proposals: [proposal] }));

    const shown = pb(repo, "human", "config", "show");
    const one = pb(repo, "human", "config", "show", "1");

    assert.equal(shown.code, 0, shown.stderr);
    assert.deepEqual(JSON.parse(shown.stdout).changes, [{ n: 1, summary: SUMMARY, reverse: proposal.lines.reverse }]);
    assert.equal(JSON.parse(one.stdout).changes.length, 1);
    assert.deepEqual(JSON.parse(readFileSync(store, "utf8")), { proposals: [proposal] }, "show only reads");
  });

  test("pb config propose hands the session the summary of what pb applied", () => {
    const repo = makeRepo({ configGlobs: [] });
    const { stdout } = pb(repo, "config", "propose", "git-config.json", "pr.title_template", "KEY-1 {summary}", "--reason", "the ticket key first");
    const { summary, next } = JSON.parse(stdout);
    assert.equal(summary, "git-config.json › pr.title_template: {type}: {summary} → KEY-1 {summary}. Why: the ticket key first");
    assert.ok(next.includes(summary), next);
  });
});

// Every source that builds an approval line builds its summary in the same statement: a reverse line rides with the
// summary field, and a base or cut-test line with approvalSummary.
describe("no approval line without its summary", () => {
  const sources = ["cli", "shared-node", "mod", "hooks", "workflows-src"].flatMap((dir) =>
    readdirSync(join(ROOT, dir), { recursive: true })
      .filter((name) => /\.(mjs|ts|tsx)$/.test(name) && !/\.test\./.test(name) && !name.startsWith("testing/"))
      .map((name) => join(dir, name)),
  );
  const LINE = /humanCommand\([^)]*`(?:config (?:keep|reverse)|base|cut-test)\b|\$\{(?:escape\()?(?:reverse|[\w.?]*lines\??\.reverse)\)?\}/;
  const statements = (text) => text.split(/;\n|\n\n/);

  test("each such statement holds the summary", () => {
    const bare = sources.flatMap((file) => statements(readFileSync(join(ROOT, file), "utf8")).filter((s) => LINE.test(s) && !/approvalSummary\(|\bsummary\b/.test(s)).map((s) => `${file}: ${s.trim().slice(0, 160)}`));
    assert.deepEqual(bare, []);
  });

  test("the check finds the lines it guards", () => {
    const found = sources.filter((file) => statements(readFileSync(join(ROOT, file), "utf8")).some((s) => LINE.test(s)));
    for (const file of ["cli/pb.mjs", "shared-node/report.mjs"]) assert.ok(found.includes(file), file);
  });
});
