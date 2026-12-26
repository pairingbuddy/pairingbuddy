// The compose project a pb worktree's setup runs under. A developer's own dev stack runs under compose's default project
// name, the checkout folder's, or one their shell or .env sets: a pb worktree that ran `docker compose up` under the same
// name would recreate the developer's containers (live: a final check that starts the local stack was not run for it).
// So pb runs setup_commands and full_setup_commands in a linked worktree with COMPOSE_PROJECT_NAME set to a name of that
// worktree's own, unless test-config.json's setup_env sets one; the developer's own checkout keeps what it had.
// A host port another stack holds is named as such (portClashWords), with setup_env as the way to shift it.
// Node built-ins only.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";

// The top of the linked worktree the folder is in, or null in a main checkout or outside git.
function linkedWorktreeTop(dir) {
  for (let at = dir; ; at = dirname(at)) {
    const dotGit = join(at, ".git");
    if (existsSync(dotGit)) {
      if (statSync(dotGit).isDirectory()) return null;
      return /^gitdir: .*[\\/]worktrees[\\/][^\\/]+\s*$/.test(readFileSync(dotGit, "utf8")) ? at : null;
    }
    if (dirname(at) === at) return null;
  }
}

const realOf = (dir) => {
  try {
    return realpathSync(dir);
  } catch {
    return dir;
  }
};

// pb-<the worktree folder's name>-<8 hex of its path>: valid for compose (lowercase letters, digits, dashes and
// underscores, first a letter), the same on every call, and different for two worktrees of the same name. Null in the
// developer's own checkout.
export function composeProjectName(dir) {
  const top = linkedWorktreeTop(realOf(dir));
  if (top === null) return null;
  const slug = basename(top).toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^[-_]+|[-_]+$/g, "").slice(0, 40);
  const hash = createHash("sha256").update(top).digest("hex").slice(0, 8);
  return ["pb", slug, hash].filter((part) => part !== "").join("-");
}

// The environment setup commands run under: the caller's, with the worktree's compose project name in place of any the
// shell had, then the config's setup_env, which wins.
export function setupEnv(dir, config, env) {
  const name = composeProjectName(dir);
  return { ...env, ...(name === null ? {} : { COMPOSE_PROJECT_NAME: name }), ...(config?.setup_env ?? {}) };
}

const CLASH = /port is already allocated|address already in use|ports are not available/i;
const CLASH_PORT = /(?:Bind for|listen tcp|exposing port TCP)\s+\S*?:(\d+)/i;

// What a failed setup command's output says about a host port another process holds, as words for its error, or null.
export function portClashWords(output, env) {
  if (!CLASH.test(output)) return null;
  const port = CLASH_PORT.exec(output)?.[1];
  const project = env.COMPOSE_PROJECT_NAME === undefined ? "" : `: pb ran it as compose project ${env.COMPOSE_PROJECT_NAME}, so it left any other stack's containers alone`;
  return `${port === undefined ? "a host port" : `host port ${port}`} is already in use, most likely by another stack such as the developer's own${project}. Give this worktree's stack other host ports through setup_env in .pairingbuddy/test-config.json (a port variable the compose file reads, set there), or stop what holds the port`;
}
