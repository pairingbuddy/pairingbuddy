// A finishing verb pb refused, and the state it refused on. pb status --action names a finishing verb as the session's
// next step (publish, pr refresh, task end); once that verb refused, naming it again on the same state only repeats the
// refusal (T11w, 2026-12-11: eighteen hours of "run pb publish"). So the refusal is kept in run/human-wait.json with a
// fingerprint of the state, and status names the refusal instead while the state is the same. Node built-ins only.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { unitGitCwd } from "./unit-git-cwd.mjs";

export const FINISH_VERBS = ["publish", "pr refresh", "task end"];

// Every verb pb status --action names as the session's step whose refusal is kept the same way: the finishing verbs and the
// verbs that move a unit on (live, T11w 2026-12-26: status named pb unit status while it refused, over and over). A guard
// for all of them, whatever route named the verb: status never names one again on the state it refused on.
export const ROUTED_VERBS = [...FINISH_VERBS, "unit status", "run open"];

// The command a kept refusal is of, as status would name it: a finishing verb by its name alone, any other with its words.
export const refusedCommand = (refusal) => [refusal.verb, ...(FINISH_VERBS.includes(refusal.verb) || !Array.isArray(refusal.args) ? [] : refusal.args)].join(" ");

const readOr = (path) => {
  try {
    return existsSync(path) ? readFileSync(path, "utf8") : "";
  } catch {
    return "";
  }
};

const gitOr = (root, args) => {
  try {
    return execFileSync("git", args, { cwd: unitGitCwd(root), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return "";
  }
};

// What a finishing verb's checks read: the run's ledger, the unit record, HEAD, the branch checked out and the tree. Equal fingerprints mean the
// verb would refuse the same way again.
export function refusalState(root) {
  const run = join(root, ".pairingbuddy", "run");
  const ledger = readOr(join(run, "task", "ledger.json"));
  let seq = null;
  try {
    seq = JSON.parse(ledger).seq ?? null;
  } catch {
    // no ledger
  }
  const parts = [String(seq), readOr(join(run, "unit.json")), gitOr(root, ["rev-parse", "HEAD"]), gitOr(root, ["symbolic-ref", "-q", "HEAD"]), gitOr(root, ["status", "--porcelain", "--untracked-files=all"])];
  return createHash("sha256").update(parts.join("\0")).digest("hex");
}

// The kept refusal when it is of `verb` (any routed verb when omitted) and the state has not moved since; else undefined.
export function standingRefusal(root, refusal, verb) {
  if (!refusal || !ROUTED_VERBS.includes(refusal.verb) || (verb !== undefined && refusal.verb !== verb)) return undefined;
  if (Array.isArray(refusal.lines) && refusal.lines.length > 0) return undefined;
  return refusal.state === refusalState(root) ? refusal : undefined;
}

// Whether an action names the kept refusal's command as the session's step ("Run <pb> unit status", "with <pb> run open
// --kind code"). commandOf: how a pb command is written for the session (verbs.mjs pbCommand).
export function namesRefused(action, refusal, commandOf) {
  if (typeof action !== "string" || !refusal) return false;
  const command = commandOf(refusedCommand(refusal));
  return [`Run ${command}`, `run ${command}`, `with ${command}`].some((lead) => {
    const at = action.indexOf(lead);
    return at !== -1 && !/[\w-]/.test(action.charAt(at + lead.length));
  });
}

// What status says in place of the refused verb: its reason and route, and that a rerun as things stand only repeats it.
export const refusedAction = (refusal) =>
  `pb ${refusedCommand(refusal)} refused on the state the run is in now, and would refuse the same way again: ${String(refusal.message ?? "").trim()} Do not run pb ${refusedCommand(refusal)} again as things stand. If the way through it names is a step you can take, take it, then run pb status --action again; otherwise tell the human in plain words what pb refused and why, and go no further.`;

// The same with no human in the session: the way around it. The open unit is set aside with the refusal recorded for the
// human (pb status --action --skip, route-skip.mjs), touching no commit or branch, and the next unit goes on.
export const refusedRouteAround = (refusal, skip) =>
  `pb ${refusedCommand(refusal)} refused on the state the unit is in now, and would refuse the same way again: ${String(refusal.message ?? "").trim()} Do not run it again as things stand, and do not work around pb by hand: run ${skip} '${`pb ${refusedCommand(refusal)} refused on this state`.replace(/'/g, "")}'. pb sets the open unit aside with that refusal recorded for the human to answer from /pb-questions, touches no commit or branch, and names the next step: do that one.`;
