// What pb takes down when it stops a test or suite process it started (at its limit, on Ctrl-C, when what it left
// behind holds the pipes open, or when the run ends): the run's own group, every descendant, every process still in the
// run's group, the groups any of them lead, and every process that carries the run's token. A test runner's child that
// set up a group of its own (node's detached, a job launcher) is no longer in the run's group, so a group kill alone left
// it running; once its parent exits before the stop, no parent link is left either, and only the token pb put in the
// environment of everything the run started still names it (2026-12-16). Node built-ins only.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

// The variable every process of a run carries: the tokens of the runs it is in, comma-separated, the outermost first.
export const RUN_TOKEN_ENV = "PB_RUN_TOKEN";

const PS_TIMEOUT_MS = 2000;
// macOS lists every process's environment (ps -E), a few hundred KB.
const PS_MAX_BUFFER = 64 * 1024 * 1024;
const PS_ROW = /^\s*(\d+)\s+(\d+)\s+(\d+)(?:\s+(.*))?$/;
const TOKENS_IN_PS = new RegExp(`(?:^|\\s)${RUN_TOKEN_ENV}=(\\S+)`);

const tokenList = (value) => value.split(",").filter((token) => token !== "");

// `ps -o pid=,ppid=,pgid=[,command=]` as rows; with the environment shown after the command (macOS ps -E), a row also
// holds its run tokens. A line that does not read is left out.
export const parsePs = (text) =>
  String(text)
    .split("\n")
    .map((line) => PS_ROW.exec(line))
    .filter((match) => match !== null)
    .map(([, pid, ppid, pgid, rest = ""]) => {
      const tokens = TOKENS_IN_PS.exec(rest);
      return { pid: Number(pid), ppid: Number(ppid), pgid: Number(pgid), ...(tokens === null ? {} : { tokens: tokenList(tokens[1]) }) };
    });

// The run tokens in a Linux /proc/<pid>/environ: NUL-separated NAME=value entries.
export function tokensOfEnviron(text) {
  const entry = String(text).split("\0").find((pair) => pair.startsWith(`${RUN_TOKEN_ENV}=`));
  return entry === undefined ? [] : tokenList(entry.slice(RUN_TOKEN_ENV.length + 1));
}

// The value a run's processes carry: the tokens of the runs it was started in, and its own.
export const runTokenEnv = (env, token) => [...tokenList(env?.[RUN_TOKEN_ENV] ?? ""), token].join(",");

// Every process of the run's tree: the run, its descendants, the processes that carry its token, the members of any
// group one of them leads (the run's own group among them), closed under all three, so a child left behind by a parent
// that exited is still found by its group or its token.
export function treeOf(root, rows, token) {
  const tree = new Set([root]);
  const carries = (row) => token !== undefined && (row.tokens ?? []).includes(token);
  let grew = true;
  while (grew) {
    grew = false;
    for (const row of rows) {
      if (tree.has(row.pid)) continue;
      if (tree.has(row.ppid) || tree.has(row.pgid) || carries(row)) {
        tree.add(row.pid);
        grew = true;
      }
    }
  }
  return tree;
}

const ps = (args) => {
  // ps reads no file, so any folder does; it is named, as every child pb starts names its cwd.
  const out = spawnSync("ps", args, { cwd: "/", encoding: "utf8", timeout: PS_TIMEOUT_MS, maxBuffer: PS_MAX_BUFFER, stdio: ["ignore", "pipe", "ignore"] });
  if (out.status !== 0) throw new Error("ps did not list the processes");
  return parsePs(out.stdout);
};

function environTokens(pid) {
  try {
    return tokensOfEnviron(readFileSync(`/proc/${pid}/environ`, "latin1"));
  } catch {
    return [];
  }
}

// Every process with its run tokens. macOS shows only the environment of processes it lets ps read (not those of its
// own system binaries); Linux keeps it in /proc. Without the token, the listing of the tree alone.
function psRows(token) {
  if (token === undefined) return ps(["-A", "-o", "pid=,ppid=,pgid="]);
  if (process.platform === "darwin") return ps(["-A", "-ww", "-E", "-o", "pid=,ppid=,pgid=,command="]);
  return ps(["-A", "-o", "pid=,ppid=,pgid="]).map((row) => {
    const tokens = environTokens(row.pid);
    return tokens.length === 0 ? row : { ...row, tokens };
  });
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

// Stops the run started as pid, a group leader, with everything it started; token: the run's token, when it has one.
// The run's group goes first, so nothing in it starts more while the tree is read; with no process listing, the group
// kill is what is left. pb itself is never stopped, whatever it carries (a pb started inside a run).
export function stopTree(pid, { token, rows = psRows, kill = process.kill.bind(process) } = {}) {
  let listed = [];
  try {
    listed = rows(token);
  } catch {
    listed = [];
  }
  killQuietly(kill, -pid);
  if (listed.length === 0) return;
  const tree = treeOf(pid, listed, token);
  const groups = new Set();
  for (const { pid: member, pgid } of listed) {
    if (!tree.has(member) || member === process.pid) continue;
    killQuietly(kill, member);
    if (pgid !== pid && tree.has(pgid) && pgid !== process.pid) groups.add(pgid);
  }
  for (const group of groups) killQuietly(kill, -group);
}
