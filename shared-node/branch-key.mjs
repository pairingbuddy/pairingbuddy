// The issue key of the branch a commit or a pull request lands on: ABC-34 for ABC-34-totals or feature/ABC-34-totals. A
// model reads a key off the worktree folder, the task or the repo's history, and on a branch stacked for another ticket that
// key is wrong, so pb takes the key from the branch and the branch wins. Pure; no I/O.

// A key leading a branch name, or a part of it after a slash, followed by a dash, an underscore, a slash or nothing.
const BRANCH_KEY = /(?:^|\/)([A-Z][A-Z0-9]+-\d+)(?=$|[-_/])/;

// An issue key leading a text, as in "ABC-12: …" or "ABC-12 …".
export const LEADING_KEY = /^([A-Z][A-Z0-9]+-\d+):?\s+/;

// The branch's issue key, or null when its name carries none.
export function branchIssueKey(branch) {
  return typeof branch === "string" ? (BRANCH_KEY.exec(branch)?.[1] ?? null) : null;
}
