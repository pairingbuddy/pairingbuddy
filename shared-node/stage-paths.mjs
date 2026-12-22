// The one way pb stages paths it is about to commit (a merge's resolution, a checkpoint, a mend, a generator's outputs): a
// path deleted or renamed is a change to stage, never an error. git add -A stages a deletion git has not staged yet. Only a
// path with a change git has not staged goes to git add: a deletion staged already (git rm, or git rm --cached that keeps
// the file on disk) is left as it is, since adding it again would fail on a path that is gone or track the file anew, and a
// path with no change at all would fail too. git(args) runs git where the paths are relative to and returns its stdout,
// throwing in the caller's own way on a failure. Paths are literal: `*` or `:/` in a name cannot widen what is staged.
export function stagePaths(git, paths) {
  if (paths.length === 0) return;
  const entries = git(["--literal-pathspecs", "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all", "--", ...paths]).split("\0").filter(Boolean);
  const stagedDeletions = new Set(entries.filter((entry) => entry.startsWith("D ")).map((entry) => entry.slice(3)));
  const changed = entries.map((entry) => entry.slice(3)).filter((path) => !stagedDeletions.has(path));
  const live = paths.filter((path) => changed.some((entry) => entry === path || entry.startsWith(`${path}/`)));
  if (live.length > 0) git(["--literal-pathspecs", "add", "-A", "--", ...live]);
}
