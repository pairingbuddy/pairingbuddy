// Once the session's pb build is not the build on disk (the plugin checkout moved under a running session), pb starts
// nothing new until the session restarts: a stage started on the old build can run work the new one would skip, and
// under auto each stage that ended woke the session to start the next, so it never went quiet enough to restart.
// The hooks ask this at every start they see: a pb stage workflow, a pb agent the main context launches, a stage's args
// read (hooks/runner-return.mjs), and the main context's pb calls that open or take up work. Each is refused with one
// line (build-drift.mjs restartFirstWords), and the drift marker is left so pb status --action names the restart as the
// only step. Read-only pb calls (status, stage report, plan list, a dry run) still run, and so does every call made inside
// a stage already running (a subagent's): that stage finishes. Hooks import this, so it uses only built-ins.
import { buildDrift, restartFirstWords } from "./build-drift.mjs";
import { PLUGIN_DIR, pbBuild } from "./pb-build.mjs";
import { noteBuildDrift, sessionBuildOf } from "./session-build.mjs";
import { matchVerb } from "./verbs.mjs";

const PREFIX = "pairingbuddy:";

// The pb verbs that open, take up or move on work: each would start something the old build runs.
export const STARTING_VERBS = ["run open", "run retask", "unit open", "unit fix", "unit switch", "unit rework", "unit rebase", "unit merge", "plan next", "spike setup", "publish", "pr refresh"];

// Strips the quoting a shell removes before it reads words, as the gate does (gate-rules.mjs SHELL_QUOTING).
const SHELL_QUOTING = /\\\n|\$(?=['"])|['"\\]/g;
// pb, pb.mjs or the project's shim (.pairingbuddy/bin/pb), as a word of its own followed by its verb.
const PB_AT = /(?<![\w.-])pb(?:\.mjs)?(?=\s)/g;

// The words of each pb call in the command, up to the shell operator that ends it.
function pbCalls(command) {
  const text = command.replace(SHELL_QUOTING, "");
  return [...text.matchAll(PB_AT)].map((match) => text.slice(match.index + match[0].length).split(/[;&|\n()`]/, 1)[0].trim().split(/\s+/).filter(Boolean));
}

const startsByWords = (words) => {
  const verb = matchVerb(words);
  return STARTING_VERBS.includes(verb) && !(verb === "plan next" && words.includes("--dry-run"));
};

const isPbWorkflow = (input, pluginDir) => (typeof input?.name === "string" && input.name.startsWith(PREFIX)) || (typeof input?.scriptPath === "string" && input.scriptPath.startsWith(`${pluginDir}/workflows/`));

// Whether the call starts pb work. Only the main context's calls count: a subagent's runs inside a stage already started.
export function startsWork(payload, pluginDir = PLUGIN_DIR) {
  if (payload === null || typeof payload !== "object" || payload.agent_id !== undefined || payload.agent_type !== undefined) return false;
  const input = payload.tool_input;
  if (payload.tool_name === "Workflow") return isPbWorkflow(input, pluginDir);
  if (payload.tool_name === "Agent") return typeof input?.subagent_type === "string" && input.subagent_type.startsWith(PREFIX);
  if (payload.tool_name === "Bash") return typeof input?.command === "string" && pbCalls(input.command).some(startsByWords);
  return false;
}

// { from, to } when the build the session loaded is known and is not the build on disk, else null. running is asked only
// when the session's build is known, so a session pb never recorded costs no git call.
export function sessionDrift(sessionId, running = () => pbBuild()) {
  const loaded = sessionBuildOf(sessionId);
  return loaded === null ? null : buildDrift({ loaded, running: running() });
}

// The words that refuse a start on a drift, after leaving the marker at root (when known), else null.
export function refuseOnDrift({ sessionId, root = null, running = () => pbBuild() }) {
  const drift = sessionDrift(sessionId, running);
  if (drift === null) return null;
  if (root !== null) {
    try {
      noteBuildDrift(root, sessionId, () => drift.to);
    } catch {
      // The refusal stands without the marker; the next pb call in the run leaves it.
    }
  }
  return restartFirstWords(drift);
}

// The gate's question: the refusal for a call that starts pb work on a drift, else null.
export function restartFirstDenial({ payload, root = null, running = () => pbBuild(), pluginDir = PLUGIN_DIR }) {
  if (!startsWork(payload, pluginDir)) return null;
  return refuseOnDrift({ sessionId: payload.session_id, root, running });
}
