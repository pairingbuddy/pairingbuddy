// The owning session's process, as this host tells it (the rules are pure, in shared-node/stranded.mjs): the hook records it
// in the owner record, and pb human adopt asks whether it still runs. ps is read with LC_ALL=C, so the start time it prints
// is the same text for the hook that wrote it and for whoever reads it. Never throws: anything ps cannot tell is null.
import { spawnSync } from "node:child_process";
import { hostname } from "node:os";

import { sessionProcessOf } from "./stranded.mjs";

// How many ancestors the hook looks through for the session's process: a shell or two may stand between.
const ANCESTORS = 4;

const ps = (pid, fields) => {
  // ps reads no file, so any folder serves as its cwd; the root always exists.
  const ran = spawnSync("ps", ["-o", fields, "-p", String(pid)], { cwd: "/", encoding: "utf8", env: { ...process.env, LC_ALL: "C" }, stdio: ["ignore", "pipe", "ignore"], timeout: 5_000 });
  return ran.status === 0 ? ran.stdout.trim() : null;
};

// lstart is five words (day, month, date, time, year); collapsing the runs of spaces keeps one text for one start.
const startText = (words) => words.join(" ");

// The pid's start time as ps prints it, or null when no process has that pid.
export function processStart(pid) {
  const out = ps(pid, "lstart=");
  return out === null || out === "" ? null : startText(out.split(/\s+/));
}

// One ancestor ({ pid, start, comm, ppid }), or null when ps cannot tell.
function processInfo(pid) {
  const out = ps(pid, "ppid=,lstart=,comm=");
  if (out === null) return null;
  const words = out.split(/\s+/);
  if (words.length < 7) return null;
  return { pid, ppid: Number(words[0]), start: startText(words.slice(1, 6)), comm: words.slice(6).join(" ") };
}

// The hook's ancestors, its parent first, up to the first that is not a shell.
function ancestors(from) {
  const chain = [];
  let pid = from;
  while (chain.length < ANCESTORS && Number.isInteger(pid) && pid > 1) {
    const info = processInfo(pid);
    if (info === null) break;
    chain.push(info);
    if (sessionProcessOf([info], "host") !== null) break;
    pid = info.ppid;
  }
  return chain;
}

// The session's process for the owner record ({ v, pid, start, host }), or null when it cannot be told.
export function sessionProcess() {
  try {
    return sessionProcessOf(ancestors(process.ppid), hostname());
  } catch {
    return null;
  }
}

// What this host says of the owner's recorded process ({ host, start }), for ownerProcessAlive; undefined when the record
// has no pid to ask about.
export function ownerProbe(owner) {
  const pid = owner?.process?.pid;
  if (!Number.isInteger(pid) || pid <= 0) return undefined;
  try {
    return { host: hostname(), start: processStart(pid) };
  } catch {
    return undefined;
  }
}
