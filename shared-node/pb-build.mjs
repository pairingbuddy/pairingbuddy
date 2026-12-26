// Which pb is running: the commit its own plugin folder is checked out at, else a hash of pb's own files in that folder,
// else null. Only the code this process loaded names it: never a version string two builds share, the project's HEAD,
// pb's state or anything rebuilt per unit. A parked unit records the build it stopped on, so pb can tell when pb itself
// changed since (auto-route.mjs retryOnNewBuild) and take the unit up once more on its own before the human is asked.
// PB_BUILD overrides it, for tests.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const PLUGIN_DIR = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");

let known;

export function pbBuild(pluginDir = PLUGIN_DIR) {
  if (typeof process.env.PB_BUILD === "string" && process.env.PB_BUILD !== "") return process.env.PB_BUILD;
  if (known !== undefined && pluginDir === PLUGIN_DIR) return known;
  const build = commitOf(pluginDir) ?? filesOf(pluginDir);
  if (pluginDir === PLUGIN_DIR) known = build;
  return build;
}

// The plugin folder's own commit: a folder inside some other checkout is no build of pb's.
function commitOf(dir) {
  try {
    const [top, head] = execFileSync("git", ["rev-parse", "--show-toplevel", "HEAD"], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim().split("\n");
    return realpathSync(top) === realpathSync(dir) && head ? head : null;
  } catch {
    return null;
  }
}

// pb's own code in the plugin folder: what it runs, loads and hands its agents. pb's state, a project's files and
// dependencies are none of it.
export const CODE = [".claude-plugin", "agents", "cli", "commands", "contracts", "hooks", "mod", "shared-node", "skills", "workflows"];
const SKIP = new Set(["node_modules", ".pairingbuddy", ".git"]);

function filesOf(dir) {
  const hash = createHash("sha256");
  let seen = 0;
  const walk = (rel) => {
    let names;
    try {
      names = readdirSync(join(dir, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of names.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      if (SKIP.has(entry.name)) continue;
      const path = `${rel}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile()) {
        hash.update(`${path}\0`).update(readFileSync(join(dir, path))).update("\0");
        seen += 1;
      }
    }
  };
  for (const top of CODE) walk(top);
  return seen === 0 ? null : `files-${hash.digest("hex").slice(0, 40)}`;
}

// Run on its own (node shared-node/pb-build.mjs), it prints the build, so the mod names it by this one rule too.
if (process.argv[1] !== undefined && realpathOr(process.argv[1]) === realpathOr(fileURLToPath(import.meta.url))) process.stdout.write(`${pbBuild() ?? ""}\n`);

function realpathOr(path) {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}
