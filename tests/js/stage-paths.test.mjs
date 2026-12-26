// The one way pb stages paths it is about to commit (shared-node/stage-paths.mjs): a path deleted or renamed is a change to
// stage, never an error, whether the deletion is staged already or not.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stagePaths } from "../../shared-node/stage-paths.mjs";

function repoWith(files) {
  const dir = mkdtempSync(join(tmpdir(), "pb-stage-"));
  const git = (args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
  git(["init", "-q"]);
  for (const name of files) writeFileSync(join(dir, name), `${name}\n`);
  git(["add", "."]);
  git(["-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-q", "-m", "seed"]);
  return { dir, git, staged: () => git(["diff", "--cached", "--name-status", "-M"]).trim() };
}

const cases = {
  "a plain modify": { paths: ["a.txt"], change: ({ dir }) => writeFileSync(join(dir, "a.txt"), "changed\n"), staged: "M\ta.txt" },
  "a deletion not yet staged": { paths: ["a.txt"], change: ({ dir }) => rmSync(join(dir, "a.txt")), staged: "D\ta.txt" },
  "a deletion git rm staged already": { paths: ["a.txt"], change: ({ git }) => git(["rm", "-q", "a.txt"]), staged: "D\ta.txt" },
  "a deletion git rm --cached staged, the file kept on disk": { paths: ["a.txt"], change: ({ git }) => git(["rm", "-q", "--cached", "a.txt"]), staged: "D\ta.txt" },
  "a rename, both names listed": { paths: ["a.txt", "b.txt"], change: ({ dir }) => renameSync(join(dir, "a.txt"), join(dir, "b.txt")), staged: "R100\ta.txt\tb.txt" },
};

for (const [name, { paths, change, staged }] of Object.entries(cases)) {
  test(`${name} is staged through the shared helper`, () => {
    const repo = repoWith(["a.txt", "keep.txt"]);
    try {
      change(repo);
      stagePaths(repo.git, [...paths, "keep.txt"]);
      assert.equal(repo.staged(), staged);
    } finally {
      rmSync(repo.dir, { recursive: true, force: true });
    }
  });
}

test("nothing left to stage runs no git add", () => {
  const calls = [];
  stagePaths((args) => (calls.push(args), ""), ["gone.txt"]);
  assert.deepEqual(calls.map((args) => args.find((word) => word === "add" || word === "status")), ["status"]);
});
