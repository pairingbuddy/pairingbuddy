// What pb takes down when it stops a test or suite process it started (at its limit, on Ctrl-C, or when what it left
// behind holds the pipes open): the run's own group, every descendant, every process still in the run's group, and the
// groups any of them lead. A test runner's child that set up a group of its own (node's detached, a job launcher) is
// no longer in the run's group, so a group kill alone left it running (2026-12-16). Node built-ins only.
import { spawnSync } from "node:child_process";

const PS_TIMEOUT_MS = 2000;
const PS_ROW = /^\s*(\d+)\s+(\d+)\s+(\d+)\s*$/;

// `ps -A -o pid=,ppid=,pgid=` as rows; a line that does not read is left out.
export const parsePs = (text) =>
  String(text)
    .split("\n")
    .map((line) => PS_ROW.exec(line))
    .filter((match) => match !== null)
    .map(([, pid, ppid, pgid]) => ({ pid: Number(pid), ppid: Number(ppid), pgid: Number(pgid) }));

// Every process of the run's tree: the run, its descendants, the members of any group one of them leads (the run's own
// group among them), closed under both, so a child left behind by a parent that exited is still found by its group.
export function treeOf(root, rows) {
  const tree = new Set([root]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const { pid, ppid, pgid } of rows) {
      if (tree.has(pid)) continue;
      if (tree.has(ppid) || tree.has(pgid)) {
        tree.add(pid);
        grew = true;
      }
    }
  }
  return tree;
}

function psRows() {
  // ps reads no file, so any folder does; it is named, as every child pb starts names its cwd.
  const out = spawnSync("ps", ["-A", "-o", "pid=,ppid=,pgid="], { cwd: "/", encoding: "utf8", timeout: PS_TIMEOUT_MS, stdio: ["ignore", "pipe", "ignore"] });
  if (out.status !== 0) throw new Error("ps did not list the processes");
  return parsePs(out.stdout);
}

// A process or group that is gone (ESRCH), or a group macOS will not signal since its leader is gone (EPERM), has
// nothing left to stop.
function killQuietly(kill, target) {
  try {
    kill(target, "SIGKILL");
  } catch (e) {
    if (e.code !== "ESRCH" && e.code !== "EPERM") throw e;
  }
}

// Stops the run started as pid, a group leader, with everything it started. The run's group goes first, so nothing in it
// starts more while the tree is read; with no process listing, the group kill is what is left.
export function stopTree(pid, { rows = psRows, kill = process.kill.bind(process) } = {}) {
  let listed = [];
  try {
    listed = rows();
  } catch {
    listed = [];
  }
  killQuietly(kill, -pid);
  if (listed.length === 0) return;
  const tree = treeOf(pid, listed);
  const groups = new Set();
  for (const { pid: member, pgid } of listed) {
    if (!tree.has(member)) continue;
    killQuietly(kill, member);
    if (pgid !== pid && tree.has(pgid)) groups.add(pgid);
  }
  for (const group of groups) killQuietly(kill, -group);
}
