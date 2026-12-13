// Whether a stage's workflow is still alive. The ledger marks a stage active when it starts and done or stopped when its
// workflow says so; a workflow that ends any other way (a thrown error, an agent or API failure, a lost stop-runner) leaves
// the stage active for good, and every reader takes it for running. Its transcript folder is the heartbeat: every agent it
// runs writes there, and a runner waiting on a long pb job comes back at least every 9 minutes. A folder with no write for
// STAGE_SILENT_MS means nothing of the workflow is running any more. Never throws: unknown is alive.
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

// Three times the longest a live workflow goes without a write (a runner's 9-minute wait on a job), plus margin.
export const STAGE_SILENT_MS = 30 * 60 * 1000;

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

// True when the active stage has a recorded workflow whose transcript has been silent past STAGE_SILENT_MS. A stage with
// no recorded run, no transcript folder, or a stop is not judged here.
export function stageSilent(ledger, now = Date.now()) {
  const stage = ledger?.stage;
  if (stage?.status !== "active" || ledger.stop !== null || typeof stage.runId !== "string" || stage.runId === "" || typeof stage.transcriptDir !== "string") return false;
  const newest = newestWrite(stage.transcriptDir);
  return newest !== null && now - newest > STAGE_SILENT_MS;
}
