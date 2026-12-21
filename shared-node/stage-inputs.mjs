// What feeds a stage, read as fingerprints (shared-node/futile-rerun.mjs INPUT_PARTS): the run's task text, HEAD, the
// working tree's changes, what git ignores (installed packages, builds), pb's build, the config files and the human's guidance. A stage's start records them, and a stop
// is judged against them. A part that does not read is null, which is never judged futile.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { pbBuild } from "./pb-build.mjs";
import { unitGitCwd } from "./unit-git-cwd.mjs";

const CONFIG_FILES = ["test-config.json", "git-config.json", "doc-config.json"];
const GUIDANCE_FILE = "human-guidance.json";

const hash = (text) => createHash("sha256").update(text).digest("hex");

const git = (root, args) => execFileSync("git", args, { cwd: unitGitCwd(root), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 });

function fileText(path) {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

const filesHash = (dir, names) => hash(names.map((name) => `${name}\0${fileText(join(dir, name))}`).join("\0"));

// task: the run's task text (ledger.task). Returns { task, head, tree, build, config, guidance }.
export function readStageInputs(root, task) {
  const state = join(root, ".pairingbuddy");
  let head = null;
  let tree = null;
  let env = null;
  try {
    head = git(root, ["rev-parse", "HEAD"]).trim() || null;
    // pb's own state is read on its own (config, guidance), and the run's records under it move with every step.
    const code = ["--", ".", ":(exclude).pairingbuddy"];
    tree = hash(`${git(root, ["status", "--porcelain=v1", "--untracked-files=all", ...code])}\0${git(root, ["diff", "HEAD", "--binary", ...code])}`);
    // The environment: what git ignores, by name, a whole ignored folder as one (installed packages, a build's output).
    env = hash(git(root, ["status", "--porcelain=v1", "--ignored", ...code]).split("\n").filter((line) => line.startsWith("!! ")).join("\n"));
  } catch {
    [head, tree, env] = [head, null, null];
  }
  return { task: hash(String(task ?? "")), head, tree, env, build: pbBuild(), config: filesHash(state, CONFIG_FILES), guidance: filesHash(state, [GUIDANCE_FILE]) };
}
