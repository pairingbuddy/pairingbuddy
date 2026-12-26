// A plan's base branch. Git branch work is pb's, never a [HUMAN] task: a plan that builds on a feature branch names it
// with one line, `Base branch: <name>`, and every unit it opens starts there and opens its pull request into it. pb
// creates the branch from the trunk, merges the trunk into it while code is left, and opens its landing pull request into
// the trunk once the code is done: each only after the human types its line (pb human base <step>), since each pushes
// to a shared branch. The landing PR is recorded as `Base PR: <url>`. Once the plan is done the base goes back to the
// trunk by itself, since only this plan's units use it. Node built-ins only.

const BASE_LINE = /^Base branch:[ \t]*(\S+)[ \t]*$/m;
const BASE_PR_LINE = /^Base PR:[ \t]*(\S+)[ \t]*$/m;

// The plan's base branch and its landing PR, or null when the plan names no base.
export function planBaseOf(text) {
  const branch = BASE_LINE.exec(text)?.[1];
  if (branch === undefined) return null;
  return { branch, pr: BASE_PR_LINE.exec(text)?.[1] ?? null };
}

// The plan text with its landing PR line written under its Base branch line.
export const withBasePr = (text, url) => text.replace(BASE_LINE, (line) => `${line}\nBase PR: ${url}`);

// What the base needs before the plan goes on, or null. While code is left a unit will open on it, so it must be on the
// remote and hold the trunk; once the code is done it lands once. codeLeft: unticked, unskipped agent tasks; onRemote:
// the base is on the remote; behind: the trunk has commits the base lacks; ahead: the base has commits the trunk lacks;
// landed: the plan records its landing PR; unitsLeft: the units not done yet (human-step.mjs unitsBeforePromotion), parked
// ones too: landing promotes the whole plan, so it is never asked while any unit is unfinished.
// Between units nothing waits on the human (principle 5): a base that is not on the remote yet is created by pb itself
// (it holds only the trunk's own commits), and a trunk that moved on never holds the plan: the human may still have pb
// merge it in (pb human base update), and the landing pull request shows anything left. behind is kept for that verb.
export function baseStep({ codeLeft, onRemote, ahead, landed, unitsLeft = 0 }) {
  if (codeLeft > 0) return !onRemote ? "create" : null;
  return onRemote && ahead && !landed && !(unitsLeft > 0) ? "land" : null;
}

// What the step pushes, in plain words.
export function baseStepWords(step, { branch, trunk, remote }) {
  if (step === "create") return `pb creates ${branch} from ${trunk} and pushes it to ${remote}`;
  if (step === "update") return `pb merges ${trunk} into ${branch} and pushes it to ${remote}`;
  return `pb opens the pull request from ${branch} into ${trunk}, for the human to review and merge`;
}

// A [HUMAN] task that asks for git branch work: creating, pushing or merging a branch, or setting the PR base.
const BRANCH_WORK = /\b(branch|merge|rebase|push|pull request base|PR base)\b/i;
export const isBranchWork = (title, body) => BRANCH_WORK.test(`${title}\n${body ?? ""}`);
