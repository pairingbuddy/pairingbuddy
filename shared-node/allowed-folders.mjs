// The folders outside a run's home repo that the human lets a session write to, such as a notes folder that is a git repo.
// The list is the user's, not a project's: it sits in the user's config folder, which the gate keeps every agent out of,
// and only pb human allow-folder changes it. Node built-ins only.
import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, sep } from "node:path";

export const allowListDir = () => {
  const config = process.env.XDG_CONFIG_HOME;
  return join(config !== undefined && isAbsolute(config) ? config : join(homedir(), ".config"), "pairingbuddy");
};
export const allowListPath = () => join(allowListDir(), "allowed-folders.json");

// The folders as stored: real, absolute paths. A list that is missing or does not read allows nothing.
export function allowedFolders() {
  try {
    const { folders } = JSON.parse(readFileSync(allowListPath(), "utf8"));
    return folders.filter((folder) => typeof folder === "string" && isAbsolute(folder));
  } catch {
    return [];
  }
}

export const isInside = (path, dir) => path === dir || path.startsWith(dir.endsWith(sep) ? dir : `${dir}${sep}`);

function save(folders) {
  const path = allowListPath();
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify({ folders }, null, 2)}\n`);
  renameSync(temp, path);
}

// folder is an existing directory. Returns the real path stored.
export function addAllowedFolder(folder) {
  const real = realpathSync.native(folder);
  const folders = allowedFolders();
  if (!folders.includes(real)) save([...folders, real]);
  return real;
}

// Returns whether the list held it. A folder that is gone is removed under the path as given.
export function removeAllowedFolder(folder) {
  let real = folder;
  try {
    real = realpathSync.native(folder);
  } catch {
    // Gone from disk: the stored path is matched as written.
  }
  const folders = allowedFolders();
  const kept = folders.filter((stored) => stored !== real);
  if (kept.length !== folders.length) save(kept);
  return kept.length !== folders.length;
}
