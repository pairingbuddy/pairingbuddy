// A plan's base branch. Git branch work is pb's, never a [HUMAN] task: a plan that builds on a feature branch names it
// with one line, `Base branch: <name>`, and every unit it opens starts there and opens its pull request into it. pb
// creates the branch from the trunk and opens its landing pull request into the trunk once the code is done: each only
// after the human types its line (pb human base <step>), since each pushes to a shared branch. A trunk that moves on asks
// nothing: units open on the base as it is, and the trunk comes in when the base lands. The landing PR is recorded as `Base PR: <url>`. Once the plan is done the base goes back to the
// trunk by itself, since only this plan's units use it. Node built-ins only.

const BASE_LINE = /^Base branch:[ \t]*(\S+)[ \t]*$/m;
const BASE_PR_LINE = /^Base PR:[ \t]*(\S+)[ \t]*$/m;

export const BASE_STEPS = ["create", "land"];

// The plan's base branch and its landing PR, or null when the plan names no base.
export function planBaseOf(text) {
  const branch = BASE_LINE.exec(text)?.[1];
  if (branch === undefined) return null;
  return { branch, pr: BASE_PR_LINE.exec(text)?.[1] ?? null };
}

// The plan text with its landing PR line written under its Base branch line.
export const withBasePr = (text, url) => text.replace(BASE_LINE, (line) => `${line}\nBase PR: ${url}`);

// What the base needs before the plan goes on, or null. While code is left a unit will open on it, so it must be on the
// remote; once the code is done it lands once. codeLeft: unticked, unskipped agent tasks; onRemote: the base is on the
// remote; ahead: the base has commits the trunk lacks; landed: the plan records its landing PR.
export function baseStep({ codeLeft, onRemote, ahead, landed }) {
  if (codeLeft > 0) return !onRemote ? "create" : null;
  return onRemote && ahead && !landed ? "land" : null;
}

// What the step pushes, in plain words.
export function baseStepWords(step, { branch, trunk, remote }) {
  if (step === "create") return `pb creates ${branch} from ${trunk} and pushes it to ${remote}`;
  return `pb opens the pull request from ${branch} into ${trunk}, for the human to review and merge`;
}

// A [HUMAN] task that asks for git branch work: creating, pushing or merging a branch, or setting the PR base.
const BRANCH_WORK = /\b(branch|merge|rebase|push|pull request base|PR base)\b/i;
export const isBranchWork = (title, body) => BRANCH_WORK.test(`${title}\n${body ?? ""}`);
