// Whether a stage's workflow is still alive. The ledger marks a stage active when it starts and done or stopped when its
// workflow says so; a workflow that ends any other way (a thrown error, an agent or API failure, a lost stop-runner) leaves
// the stage active for good, and every reader takes it for running. Its transcript folder is the heartbeat: every agent it
// runs writes there, and a runner waiting on a long pb job comes back at least every 9 minutes. A folder with no write for
// STAGE_SILENT_MS means nothing of the workflow is running any more. Never throws: unknown is alive.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { stageGhostAt, stageSilentAt } from "./auto-route.mjs";
import { sessionStartOf } from "./pause.mjs";
import { limitIn } from "./watch.mjs";

const mtimeOf = (path) => {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return null;
  }
};

// The newest write in the folder (its own mtime and its files'), or null when it does not read.
function newestWrite(dir) {
  const own = mtimeOf(dir);
  if (own === null) return null;
  let newest = own;
  try {
    for (const name of readdirSync(dir)) newest = Math.max(newest, mtimeOf(join(dir, name)) ?? 0);
  } catch {
    return newest;
  }
  return newest;
}

// The one failure pattern judges it (shared-node/auto-route.mjs stageSilentAt); this reads the folder's newest write.
export const stageSilent = (ledger, now = Date.now()) => typeof ledger?.stage?.transcriptDir === "string" && stageSilentAt(ledger, newestWrite(ledger.stage.transcriptDir), now);

// A stage left running by a Claude Code process that is gone: its session started again since the stage started (the
// SessionStart hook records each start). Judged at once, with no 30 minutes to wait.
export const stageGhost = (ledger, root) => typeof root === "string" && stageGhostAt(ledger, sessionStartOf(root, ledger?.owner?.sessionId));

const parsed = (line) => {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
};

// The usage or rate limit an agent transcript ended on: its last reply is the harness's error, in plain words.
function limitAtEnd(path) {
  const last = parsed(readFileSync(path, "utf8").trimEnd().split("\n").reverse().find((line) => parsed(line)?.type === "assistant"));
  if (last?.isApiErrorMessage !== true) return null;
  const content = last.message?.content;
  const text = typeof content === "string" ? content : (Array.isArray(content) ? content : []).map((part) => part?.text ?? "").join(" ");
  return limitIn(text, Date.parse(last.timestamp ?? "") || Date.now());
}

// The usage or rate limit an agent call of the stage's attempt ended on (shared-node/watch.mjs limitIn), as { resetAt },
// else null. A stage that failed on one failed through nobody's fault. Never throws: unknown is no limit.
export function stageLimit(ledger) {
  const dir = ledger?.stage?.transcriptDir;
  try {
    const files = typeof dir === "string" ? readdirSync(dir).filter((name) => /^agent-.+\.jsonl$/.test(name)) : [];
    return files.map((file) => limitAtEnd(join(dir, file))).find((limit) => limit !== null) ?? null;
  } catch {
    return null;
  }
}

// Dead either way: gone with its process, or silent past the liveness limit while its process lives on.
export const stageDead = (ledger, root, now = Date.now()) => stageGhost(ledger, root) || stageSilent(ledger, now);
