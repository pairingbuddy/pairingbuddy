// Runs the PR draft lint against the files of the open unit and writes run/pr-lint.json. Shared by `pb pr lint` and by
// the G:publish approval, which re-runs it so the binding speaks for the body the human approved. Node built-ins only.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { readGitConfig } from "./gitconf.mjs";
import { readLedger } from "./ledger.mjs";
import { OUTPUT_MAX_BUFFER } from "./output-buffer.mjs";
import { fitBody } from "./pr-fit.mjs";
import { withDeclaredBase } from "./next-unit.mjs";
import { lintDraft } from "./pr-lint.mjs";
import { labelFailures, parseRepoLabels } from "./pr-labels.mjs";
import { returnsAt } from "./stage-run.mjs";
import { standingOrder } from "./standing-scenarios.mjs";
import { unitGitCwd } from "./unit-git-cwd.mjs";

export class PrLintRunRefused extends Error {}

const runDirOf = (root) => join(root, ".pairingbuddy", "run");
export const prBodyPath = (root) => join(runDirOf(root), "pr-body.md");
export const refreshPathOf = (root) => join(runDirOf(root), "refresh.json");
export const refreshBodyPathOf = (root) => join(runDirOf(root), "refresh-body.md");
export const prLintPath = (root) => join(runDirOf(root), "pr-lint.json");
export const sha256 = (text) => createHash("sha256").update(text).digest("hex");

const unitPathOf = (root) => join(runDirOf(root), "unit.json");

export function readUnit(root) {
  const path = unitPathOf(root);
  if (!existsSync(path)) throw new PrLintRunRefused(`no unit is open (${path} is missing)`);
  try {
    return withDeclaredBase(root, JSON.parse(readFileSync(path, "utf8")));
  } catch (e) {
    throw new PrLintRunRefused(`${path} is unreadable: ${e.message}`);
  }
}

// The record a PR draft is linted against: the open unit, else the refresh record of a refresh run.
export const isRefreshSubject = (root) => !existsSync(unitPathOf(root)) && existsSync(refreshPathOf(root));

export function readPrSubject(root) {
  if (!isRefreshSubject(root)) return readUnit(root);
  const refresh = refreshPathOf(root);
  try {
    return JSON.parse(readFileSync(refresh, "utf8"));
  } catch (e) {
    throw new PrLintRunRefused(`${refresh} is unreadable: ${e.message}`);
  }
}

// The newest standing key of a stage attempt: the highest-round artifact whose role is in roles (the pr-draft roles,
// draft-pull-request or fix, by default), or null when there is none. exceptKey leaves one key out, for the draft being
// rolled back. A redraft that `pb rollback --artifact` set aside (after a bad course-checker verdict or a failed lint) is no
// longer in the artifacts dir, so it is never seen here.
export function newestDraftKey(artifactsDir, stage, exceptKey = null, roles = ["draft-pull-request", "fix"]) {
  // returnsAt sorts by key string, so r10 comes before r2: the one rule of what stands (a kept fix over the draft, then
  // the numeric round) picks it.
  const drafts = existsSync(artifactsDir) ? returnsAt(artifactsDir, stage) : [];
  return drafts.filter((key) => key.pbKey !== exceptKey && roles.includes(key.role)).sort(standingOrder)[0] ?? null;
}

// The newest standing draft for this attempt of pr-draft.
export function readDraftArtifact(root, stage) {
  const dir = join(root, ".pairingbuddy", "run", "task", "artifacts");
  const firstKey = `pr-draft.draft-pull-request.-.r1.a${stage.attempt}`;
  const newest = newestDraftKey(dir, { name: "pr-draft", attempt: stage.attempt });
  if (!newest) throw new PrLintRunRefused(`no draft artifact ${firstKey} under run/task/artifacts, so there is nothing to lint`);
  return JSON.parse(readFileSync(join(dir, `${newest.pbKey}.json`), "utf8"));
}

function diffLinesSince(root, baseSha) {
  let out;
  try {
    out = execFileSync("git", ["diff", "--numstat", `${baseSha}...HEAD`], { cwd: unitGitCwd(root), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: OUTPUT_MAX_BUFFER }).trim();
  } catch (e) {
    throw new PrLintRunRefused(`git diff --numstat ${baseSha}...HEAD failed: ${String(e.stderr ?? "").trim() || e.message}`);
  }
  return out.split("\n").filter(Boolean).reduce((sum, row) => sum + row.split("\t").slice(0, 2).reduce((n, count) => n + (Number(count) || 0), 0), 0);
}

// The repo's label names through gh, or null when gh cannot list them (then no label is called missing).
export function listRepoLabels(root) {
  try {
    return parseRepoLabels(execFileSync("gh", ["label", "list", "--json", "name", "--limit", "500"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: OUTPUT_MAX_BUFFER }));
  } catch {
    return null;
  }
}

const isTooLong = ({ rule }) => rule === "word-count" || rule === "size-budget";
const wordsIn = (body) => body.split(/\s+/).filter(Boolean).length;

// The first draft of an attempt gets one redraft to shorten itself; a redraft still too long is trimmed by pb.
function isRedraft(root) {
  const ledgerPath = join(runDirOf(root), "task", "ledger.json");
  if (!existsSync(ledgerPath)) return false;
  const { stage } = readLedger(ledgerPath);
  if (stage?.name !== "pr-draft") return false;
  return newestDraftKey(join(runDirOf(root), "task", "artifacts"), stage)?.role === "fix";
}

function writeBody(root, body) {
  const temp = `${prBodyPath(root)}.${process.pid}.tmp`;
  writeFileSync(temp, body);
  renameSync(temp, prBodyPath(root));
}

// labels are the draft's: a label the repo does not have fails the lint, since gh would refuse the PR after the push.
export function runPrLint(root, title, labels = []) {
  const unit = readPrSubject(root);
  if (!existsSync(prBodyPath(root))) throw new PrLintRunRefused("run/pr-body.md is missing, so there is no draft to lint");
  const drafted0 = readFileSync(prBodyPath(root), "utf8");
  const { pr } = readGitConfig(root);
  const diffLines = diffLinesSince(root, unit.baseSha);
  const lintOf = (body) => lintDraft({ title, body, diffLines, titleTemplate: pr.title_template, config: pr.lint, branch: unit.branch ?? null });
  const body = isRedraft(root) ? fitBody(drafted0, (text) => !lintOf(text).failures.some(isTooLong)) : drafted0;
  const trimmed = body === drafted0 ? null : { from: wordsIn(drafted0), to: wordsIn(body) };
  if (trimmed) writeBody(root, body);
  const drafted = lintOf(body);
  const failures = [...drafted.failures, ...(labels.length === 0 ? [] : labelFailures(labels, listRepoLabels(root)))];
  // draftHash names the draft a trimmed body came from, so a rollback still finds this lint was about that redraft.
  const result = { ok: failures.length === 0, failures, bodyHash: sha256(body), ...(trimmed ? { trimmed, draftHash: sha256(drafted0) } : {}) };
  const temp = `${prLintPath(root)}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(result, null, 2)}\n`);
  renameSync(temp, prLintPath(root));
  return result;
}
