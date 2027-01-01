// The stamp of the state pb last made ready, in run/ready.json: HEAD, its tree, and a fingerprint of every lock file,
// package manifest and compose file git tracks. One checkout can run every unit, pb switching it between their branches;
// installed packages and built folders (node_modules, dist/) are left from the branch before. Live: a unit whose branch added a workspace
// dependency failed every full run on "Cannot find package" after pb switched to it, and mends could not fix it. After a pb
// command moves HEAD, and before every full suite, pb compares the stamp with the checkout and reruns the setup when they
// differ (readyMove). setupHead and setupAt say where and when the setup last ran, so a red suite on a resolution error
// reruns it at most once per HEAD, and a stage's inputs see it (stage-inputs.mjs). Node built-ins only.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

export const READY_FILE = "ready.json";
export const readyPathOf = (root) => join(root, ".pairingbuddy", "run", READY_FILE);

// The files whose change means what the setup made may no longer match: lock files, package manifests, compose files.
const DEPENDENCY_FILES = new Set(["compose.yaml", "compose.yml", "docker-compose.yaml", "docker-compose.yml", "package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "yarn.lock", "package-lock.json", "uv.lock", "pyproject.toml", "go.mod", "go.sum", "Cargo.lock", "Gemfile.lock", "poetry.lock"]);

export function readReady(root) {
  try {
    const record = JSON.parse(readFileSync(readyPathOf(root), "utf8"));
    return record !== null && typeof record === "object" && !Array.isArray(record) ? record : null;
  } catch {
    return null;
  }
}

export function writeReady(root, record) {
  const path = readyPathOf(root);
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(record, null, 2)}\n`);
  renameSync(temp, path);
}

const git = (cwd, args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 }).trim();

// The checkout's stamp as it stands, { head, branch, tree, deps } (branch "" when detached), or null when git cannot read
// HEAD (an unborn branch).
export function readyStamp(cwd) {
  try {
    const head = git(cwd, ["rev-parse", "HEAD"]);
    const tree = git(cwd, ["rev-parse", "HEAD^{tree}"]);
    let branch = "";
    try {
      branch = git(cwd, ["symbolic-ref", "-q", "--short", "HEAD"]);
    } catch {
      // Detached.
    }
    const listed = git(cwd, ["ls-files", "-s", "-z"]).split("\0").filter((line) => {
      const path = line.split("\t")[1] ?? "";
      return DEPENDENCY_FILES.has(basename(path)) && !path.split("/").includes("node_modules");
    });
    return { head, branch, tree, deps: createHash("sha256").update(listed.join("\0")).digest("hex") };
  } catch {
    return null;
  }
}

// Whether HEAD only gained commits on top of the stamp's, on the same branch: its HEAD an ancestor of now, with no merge
// between them. Those commits are the work tree pb already ran in, so they need no setup unless they changed a
// dependency. Another branch (pb unit switch) is never that, even when the stamp's commit is an ancestor of its tip.
export function linearSince(cwd, prev, now) {
  if (prev.branch !== now.branch) return false;
  try {
    execFileSync("git", ["merge-base", "--is-ancestor", prev.head, now.head], { cwd, stdio: "ignore" });
    return git(cwd, ["rev-list", "--merges", "--count", `${prev.head}..${now.head}`]) === "0";
  } catch {
    return false;
  }
}

// What a checkout whose stamp is prev, now at now, needs: "setup" (rerun the setup), "stamp" (record the stamp, nothing to
// run) or null (HEAD has not moved; a new branch on the same commit only moves the stamp). Pure. prev null: no state was recorded, so this one stands as the first. linear: HEAD
// only gained commits on top of prev's (linearSince).
export function readyMove({ prev, now, linear }) {
  if (now === null) return null;
  if (prev === null || typeof prev?.head !== "string") return "stamp";
  if (prev.head === now.head) return prev.branch === now.branch ? null : "stamp";
  if (prev.deps !== now.deps) return "setup";
  if (linear || prev.tree === now.tree) return "stamp";
  return "setup";
}
