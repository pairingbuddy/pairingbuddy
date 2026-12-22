// Where a plan is read from. Plans live in the main checkout (.pairingbuddy/plans/<id>/, which git ignores, so a linked
// worktree has no copy), and a linked worktree reaches the main checkout through git's common dir. One rule for the CLI,
// the hooks and the mod. Pure: no I/O, no node: imports, POSIX paths.

// a, then each part of b in turn: ".." up, "." stays, an absolute b starts over.
function resolvePosix(a, b) {
  const parts = b.startsWith("/") ? [] : a.split("/").filter(Boolean);
  for (const part of b.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return `/${parts.join("/")}`;
}

const parentOf = (path) => resolvePosix(path, "..");
const nameOf = (path) => path.split("/").filter(Boolean).pop() ?? "";

// Whether a .git file's text names <repo>/.git/worktrees/<name>: its folder is a linked worktree's top (a submodule is not).
export const linksWorktree = (dotGit) => /^gitdir: .*[\\/]worktrees[\\/][^\\/]+\s*$/.test(dotGit ?? "");

// The checkout a session is in now: the first linked worktree top at or above its cwd, else its root. A shell cd moves the
// cwd, never the root, so a session moved into a worktree shows only that worktree's run, plan and reports.
// dotGitAt(dir): the text of dir/.git, else null.
export async function sessionCheckout({ cwd, root, dotGitAt }) {
  for (let dir = cwd; dir !== root && dir !== parentOf(dir); dir = parentOf(dir)) if (linksWorktree(await dotGitAt(dir))) return dir;
  return root;
}

// The git dir a linked worktree's .git file (its text, dotGit) points to, absolute; null when there is no such pointer.
export function gitDirFrom({ root, dotGit }) {
  const pointer = /^gitdir:\s*(.+?)\s*$/m.exec(dotGit ?? "");
  return pointer === null ? null : resolvePosix(root, pointer[1]);
}

// The main checkout of the checkout at root. dotGit: the text of root/.git when it is a file (a linked worktree), null when
// it is a directory (root is the main checkout itself). commondir: the text of the commondir file in the git dir that file
// points to. Null when the common dir is a bare repo, which has no checkout.
export function mainCheckoutFrom({ root, dotGit, commondir }) {
  const gitDir = gitDirFrom({ root, dotGit });
  if (gitDir === null) return root;
  const common = typeof commondir === "string" && commondir.trim() !== "" ? resolvePosix(gitDir, commondir.trim()) : gitDir;
  return nameOf(common) === ".git" ? parentOf(common) : null;
}

// The checkout whose copy of a plan is read: the checkout's own when it has one (here), else the main checkout's (there),
// else the checkout's own, so a missing plan is named where the verb ran.
export function pickPlanHome({ root, main, here, there }) {
  if (here || main === null || main === undefined || main === root) return root;
  return there ? main : root;
}
